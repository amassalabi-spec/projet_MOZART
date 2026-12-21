"use client";

import { useState } from "react";
import { RequireAuth } from "../../components/RequireAuth";
import { AuthError } from "../../components/AuthError";
import { logout } from "../../lib/auth";

export default function Espace() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  async function disconnect() {
    setBusy(true);
    setError(undefined);
    try {
      await logout();
      window.location.replace("/connexion");
    } catch (cause) {
      setError(cause);
      setBusy(false);
    }
  }

  return <section className="account">
    <h1>Mon espace</h1>
    <RequireAuth>{profile => <>
      <p role="status">{busy ? "Déconnexion en cours…" : "Session active"}</p>
      <p>{profile.displayName} {profile.email}</p>
      <button disabled={busy} aria-busy={busy} onClick={disconnect}>Se déconnecter</button>
      {error != null && <AuthError error={error} />}
    </>}</RequireAuth>
  </section>;
}
