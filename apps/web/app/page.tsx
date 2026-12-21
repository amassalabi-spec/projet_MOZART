"use client";

import { useState } from "react";

export default function Home() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function checkSession() {
    setBusy(true);
    try {
      const response = await fetch("/api/v1/auth/moi", { cache: "no-store" });
      setMessage(response.ok ? "Ta session est active."
        : response.status === 401 ? "Tu n’es pas connecté."
        : "Impossible de vérifier ta session pour le moment.");
    } catch {
      setMessage("Impossible de joindre le serveur.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <header>MOZART <span>Lecture</span></header>
      <section>
        <h1>Ton espace de lecture</h1>
        <p>Vérifie ta session avant de retrouver tes livres privés et tes demandes de révision.</p>
        <button disabled={busy} onClick={checkSession}>
          {busy ? "Vérification…" : "Vérifier ma session"}
        </button>
        <p role="status">{message}</p>
      </section>
    </main>
  );
}
