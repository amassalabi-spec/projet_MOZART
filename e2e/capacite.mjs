// Les données de recette restent dans les bases de ce projet isolé.
import assert from "node:assert/strict";
import { AssignerProtocol, compose, groupId, kafka, newClient, topic, waitFor } from "./integration.mjs";

const admin = kafka.admin();
function scale(n) {
  compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "150", "--scale", "traitement=" + n, "traitement");
}
async function assignments(n) {
  return waitFor("affectation des partitions", async () => {
    const { groups: [group] } = await admin.describeGroups([groupId]);
    if (group?.state !== "Stable" || group.members.length !== n) return;
    const partitions = group.members.map(member =>
      AssignerProtocol.MemberAssignment.decode(member.memberAssignment).assignment[topic] ?? []);
    assert.deepEqual(partitions.flat().sort(), [0, 1, 2, 3, 4, 5]);
    assert.ok(partitions.every(p => p.length > 0));
    return partitions.map(p => p.length);
  });
}

async function submit(client, count) {
  const ids = new Set();
  for (let i = 0; i < count; i += 5) {
    const batch = await Promise.all(Array.from({ length: Math.min(count - i, 5) }, client.submit));
    for (const { data } of batch) ids.add(data.requestId);
  }
  assert.equal(ids.size, count);
  return ids;
}

async function completed(client, ids) {
  await waitFor("résultats distincts", async () => {
    const list = await client.read("/requetes");
    assert.equal(list.length, ids.size);
    assert.ok(list.every(r => ids.has(r.requestId) && r.outputs.length === 1));
    assert.ok(list.every(r => !["partial", "failed"].includes(r.status)));
    if (list.some(r => r.status !== "completed")) return false;
    const results = new Set(list.map(r => r.outputs[0].resultId));
    assert.equal(results.size, ids.size);
    assert.ok([...results].every(Boolean));
    return true;
  }, 300000, 2500);
}

await admin.connect();
try {
  for (const n of [1, 2, 6]) {
    if (n > 1) scale(n);
    const partitions = await assignments(n);
    const client = await newClient();
    const ids = await submit(client, 30);
    await completed(client, ids);
    console.log(n + " worker(s), partitions [" + partitions + "], 30 demandes et 30 résultats distincts");
  }
  compose("stop", "traitement");
  const client = await newClient();
  const ids = await submit(client, 500);
  const pending = await client.read("/requetes");
  assert.equal(pending.length, 500);
  assert.ok(pending.every(r => r.status === "pending"));
  const { data, elapsed } = await client.submit();
  ids.add(data.requestId);
  assert.equal(ids.size, 501);
  console.log("501ᵉ demande acceptée par la passerelle en " + elapsed.toFixed(1) + " ms");
  scale(6);
  await assignments(6);
  await completed(client, ids);
  console.log("501 demandes terminées et 501 résultats distincts");
  assert.ok(elapsed < 200, "Le délai d’acceptation atteint ou dépasse 200 ms");
} finally {
  await admin.disconnect();
  scale(1);
}
