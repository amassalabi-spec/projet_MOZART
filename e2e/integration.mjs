// Helpers des essais qui pilotent un projet Docker Compose de test explicite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as pause } from "node:timers/promises";

const project = process.env.COMPOSE_PROJECT_NAME;
assert.ok(project, "Définir COMPOSE_PROJECT_NAME avec le nom du projet de test isolé");
export function compose(...args) {
  return execFileSync("docker", ["compose", "--project-name", project, "--env-file", ".env.example", ...args],
    { encoding: "utf8", timeout: 180000, windowsHide: true }).trim();
}

function localPort(service, port) {
  const address = compose("port", service, String(port));
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return address;
}

const gateway = "http://" + localPort("gateway", 3000) + "/api/v1";
const require = createRequire(new URL("../apps/traitement/package.json", import.meta.url));
const { Kafka, logLevel, AssignerProtocol } = require("kafkajs");
export { AssignerProtocol };
export const topic = "mozart.requetes.soumises";
export const groupId = process.env.KAFKA_CONSUMER_GROUP || "traitement";
export const kafka = new Kafka({
  clientId: "mozart-recette", brokers: [localPort("kafka", 29092)], logLevel: logLevel.NOTHING,
});

export async function waitFor(label, read, timeoutMs = 120000, intervalMs = 1000) {
  const end = Date.now() + timeoutMs;
  do {
    const value = await read();
    if (value) return value;
    await pause(intervalMs);
  } while (Date.now() < end);
  assert.fail("Délai dépassé pour " + label);
}

export async function newClient() {
  let token;
  async function request(path, body, expected = 200) {
    const headers = new Headers({ "x-request-id": randomUUID() });
    if (token) headers.set("Authorization", "Bearer " + token);
    if (body) headers.set("Content-Type", "application/json");
    if (path === "/requetes" && body) headers.set("Idempotency-Key", randomUUID());
    const start = performance.now();
    const response = await fetch(gateway + path, {
      method: body ? "POST" : "GET", headers, body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000), redirect: "error",
    });
    assert.equal(response.status, expected, path + " HTTP " + response.status);
    const data = await response.json();
    const elapsed = performance.now() - start;
    if (path === "/auth/connexion") {
      const cookie = response.headers.getSetCookie().find(c => c.startsWith("__Host-mozart="));
      token = cookie?.split(";")[0].split("=")[1];
      assert.ok(token);
    }
    return { data, elapsed };
  }
  const credentials = { email: randomUUID() + "@example.org", password: randomUUID() };
  await request("/auth/inscription", credentials, 201);
  await request("/auth/connexion", credentials);
  const bookId = (await request("/livres?q=horloges")).data.items[0]?.bookId;
  assert.ok(bookId, "Exécuter smoke.mjs pour peupler le catalogue");
  return {
    submit: () => request("/requetes", {
      bookId, chapterNumber: 1, outputs: ["summary"], options: { language: "fr", summaryLength: "short" },
    }, 202),
    read: async path => (await request(path)).data,
  };
}
