// Coupe puis relance le broker du projet de test. Un seul worker doit tourner.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { compose, groupId, kafka, newClient, topic, waitFor } from "./integration.mjs";

const client = await newClient();
const health = () => Number(compose("exec", "-T", "traitement", "node", "-e",
  "fetch('http://127.0.0.1:3000/sante/pret').then(r => console.log(r.status))"));
const state = id => client.read("/requetes/" + id);
function outbox(id) {
  assert.match(id, /^[a-f0-9-]{36}$/i);
  const row = compose("exec", "-T", "postgres", "psql", "-U", "requests_user", "-d", "requetes", "-Atc",
    "SELECT json_build_object('event', event, 'pending', published_at IS NULL) FROM outbox_events WHERE message_key='" + id + "'");
  return JSON.parse(row);
}

assert.equal(health(), 200);
let id;
try {
  compose("stop", "kafka");
  await pause(15000);
  assert.equal(health(), 503, "Le worker doit détecter la panne du broker");
  id = (await client.submit()).data.requestId;
  assert.equal((await state(id)).status, "pending");
  assert.equal(outbox(id).pending, true);
  console.log("Kafka arrêté, sonde 503, demande 202 et événement conservé dans l'outbox");
} finally {
  compose("start", "kafka");
}
await waitFor("retour du worker", () => health() === 200);
const done = await waitFor("fin de la demande", async () => {
  const view = await state(id);
  assert.notEqual(view.status, "failed");
  return view.status === "completed" && view;
});
const resultId = done.outputs[0].resultId;
assert.ok((await client.read("/resultats/" + resultId)).text);
const { event, pending } = outbox(id);
assert.equal(pending, false);
console.log("Kafka relancé, sonde 200, publication confirmée et résumé disponible");

const producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
const admin = kafka.admin();
try {
  await producer.connect();
  await admin.connect();
  const [sent] = await producer.send({
    topic, acks: -1, messages: [{ key: id, value: JSON.stringify(event) }],
  });
  await waitFor("consommation de la redélivrance", async () => {
    const [offsets] = await admin.fetchOffsets({ groupId, topics: [topic] });
    const entry = offsets.partitions.find(p => p.partition === sent.partition);
    return entry && BigInt(entry.offset) > BigInt(sent.baseOffset);
  });
  const repeated = await state(id);
  assert.equal(repeated.status, "completed");
  assert.equal(repeated.outputs.length, 1);
  assert.equal(repeated.outputs[0].resultId, resultId);
  assert.equal((await client.read("/requetes")).length, 1);
  console.log("Redélivrance consommée, même résultat et une seule demande visible");
} finally {
  await Promise.all([producer.disconnect(), admin.disconnect()]);
}
