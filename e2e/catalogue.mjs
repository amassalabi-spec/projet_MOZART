// Node.js 26. Exécuter après smoke.mjs sur un catalogue de test peuplé.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";

const gateway = "http://127.0.0.1:" + (process.env.GATEWAY_PORT || 3001);
const clients = 50;
const read = async () => {
  const start = performance.now();
  const response = await fetch(gateway + "/api/v1/livres?page=1&taille=10", {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  const page = await response.json();
  assert.ok(page.items.length > 0, "Importer une œuvre publique avant la mesure");
  return performance.now() - start;
};
const batch = () => Promise.all(Array.from({ length: clients }, read));
await batch(); // Préchauffage des connexions HTTP et du pool PostgreSQL.
const times = [];
for (let i = 0; i < 10; i++) {
  await pause(100);
  times.push(...await batch());
}
times.sort((a, b) => a - b);
const quantile = p => times[Math.ceil(times.length * p) - 1];
const p95 = quantile(0.95);
console.log(clients + " clients simultanés, " + times.length + " lectures du catalogue via la passerelle");
console.log("p50 = " + quantile(0.5).toFixed(1) + " ms, p95 = " + p95.toFixed(1) + " ms");
assert.ok(p95 < 300, "Le p95 du catalogue atteint ou dépasse 300 ms");
