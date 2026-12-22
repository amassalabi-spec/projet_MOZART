import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLocalJWKSet, jwtVerify } from "jose";
import { createApp } from "../src/main";
import { credentials } from "../src/auth.dto";
import { SigningKeys } from "../src/signing-keys";
import { migrate, openDatabase } from "../src/migrate";

test("normalise le courriel, conserve les espaces du mot de passe et refuse les entrées invalides", () => {
  const input = { email: "  A@example.org ", password: " une phrase " };
  assert.deepEqual(credentials(input, true), { ...input, email: "a@example.org", displayName: null });
  for (const body of [null, { ...input, email: "invalide" }, { ...input, password: "court" }]) {
    assert.throws(() => credentials(body, true));
  }
});

test("la clé publique vérifie le JWT RS256 sans exposer la clé privée", async () => {
  process.env.AUTH_EPHEMERAL_KEYS = "true";
  const keys = new SigningKeys();
  const jwks = await keys.jwks;
  assert.ok(jwks.keys.every(k => !("d" in k)));
  const sub = randomUUID();
  const { payload } = await jwtVerify(await keys.sign(sub), createLocalJWKSet(jwks), {
    algorithms: ["RS256"], issuer: "mozart-auth", audience: "mozart", requiredClaims: ["exp"],
  });
  assert.equal(payload.sub, sub);
});

test("inscription simultanée, Argon2id, connexion et profil avec PostgreSQL",
  { skip: !process.env.AUTH_DATABASE_URL }, async t => {
    process.env.AUTH_EPHEMERAL_KEYS = "true";
    process.env.GATEWAY_SERVICE_TOKEN = randomUUID();
    const db = openDatabase();
    const email = randomUUID() + "@example.org";
    t.after(async () => {
      try { await db.query("DELETE FROM accounts WHERE email=$1", [email]); }
      finally { await db.end(); }
    });
    await migrate(db);
    await migrate(db);
    const app = await createApp();
    await app.listen(0, "127.0.0.1");
    t.after(() => app.close());
    const url = await app.getUrl() + "/api/v1/auth/";
    const post = (path: string, password: string, address = email) => fetch(url + path, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: address, password, displayName: "Ada" }),
    });
    const pass = randomUUID();
    const attempts = await Promise.all([post("inscription", pass), post("inscription", pass, email.toUpperCase())]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);
    assert.match(attempts.find(r => r.status === 409)!.headers.get("content-type")!, /problem\+json/);
    const { rows } = await db.query("SELECT * FROM accounts WHERE email=$1", [email]);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].password_hash.startsWith("$argon2id$"));
    assert.equal((await post("connexion", "incorrect")).status, 401);
    const login = await post("connexion", pass);
    assert.equal(login.status, 200);
    assert.match(login.headers.get("set-cookie")!, /^__Host-mozart=.*HttpOnly.*Secure/);
    assert.equal((await fetch(url + "moi")).status, 401);
    const me = await fetch(url + "moi", { headers: {
      "x-user-id": rows[0].id, "x-service-token": process.env.GATEWAY_SERVICE_TOKEN,
    } });
    assert.deepEqual(await me.json(), { id: rows[0].id, displayName: "Ada", email });
  });
