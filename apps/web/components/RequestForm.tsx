"use client";

import { createContext, useContext, useRef, useState, type FormEvent, type ReactNode } from "react";
import { buildPayload, prepareIntent, submitRequest, type Intent, type Output } from "../lib/requests";
import { RequestFailure } from "./RequestResource";

const AudioEnabled = createContext(false);

export function AudioSettings({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return <AudioEnabled value={enabled}>{children}</AudioEnabled>;
}

export function RequestForm({ bookId, number, path }: { bookId: string; number: number; path: string }) {
  const audioEnabled = useContext(AudioEnabled);
  const intent = useRef<Intent | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState(true);
  const [audio, setAudio] = useState(false);
  const [accepted, setAccepted] = useState("");
  const [error, setError] = useState<unknown>();

  function resetIntent() {
    intent.current = undefined;
    setAccepted("");
    setError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || accepted || (!summary && !audio)) return;
    const fields = new FormData(event.currentTarget);
    const outputs: Output[] = [];
    if (summary) outputs.push("summary");
    if (audioEnabled && audio) outputs.push("audio");
    setBusy(true);
    setError(undefined);
    try {
      const payload = buildPayload(bookId, number, outputs, String(fields.get("language")),
        String(fields.get("summaryLength") ?? "medium"));
      intent.current = prepareIntent(payload, intent.current);
      setAccepted(await submitRequest(intent.current));
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return <details className="request-panel">
    <summary>{audioEnabled ? "Demander un résumé ou un audio" : "Demander un résumé"}</summary>
    <form onSubmit={submit} onChange={resetIntent}>
      <fieldset disabled={busy}>
        <legend>Choisis au moins un format</legend>
        <div className="formats">
          <label><input type="checkbox" checked={summary} onChange={e => setSummary(e.target.checked)} />Résumé</label>
          {audioEnabled && <label><input type="checkbox" checked={audio} onChange={e => setAudio(e.target.checked)} />Audio</label>}
        </div>
        <div className="actions">
          <label>Langue du texte<select name="language">
            <option value="fr">Français</option><option value="en">Anglais</option>
          </select></label>
          <label>Longueur du résumé<select name="summaryLength" defaultValue="medium" disabled={!summary}>
            <option value="short">Court</option><option value="medium">Moyen</option><option value="long">Long</option>
          </select></label>
        </div>
        {!summary && !audio && <p role="alert">Sélectionne au moins un format.</p>}
        {!accepted && <button disabled={busy || (!summary && !audio)}>
          {busy ? "Envoi en cours…" : "Envoyer la demande"}
        </button>}
      </fieldset>
    </form>
    <div role="status">{accepted && <>
      Demande acceptée (202). Tu peux continuer à lire. <a href={"/demandes/" + accepted}>Suivre ma demande</a>
    </>}</div>
    {accepted && <button type="button" onClick={resetIntent}>Nouvelle demande</button>}
    {!!error && <RequestFailure error={error} path={path} missing="Chapitre introuvable" />}
  </details>;
}
