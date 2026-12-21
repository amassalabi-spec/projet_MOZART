"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { RequireAuth } from "../../../components/RequireAuth";
import { RequestFailure, useRequestResource } from "../../../components/RequestResource";
import { validBookId } from "../../../lib/catalogue";
import { audioSource, mergeRequest, normalizeRequest, outputNames, statusNames, summaryText,
  terminal, type Output, type RequestView } from "../../../lib/requests";

const polling = { merge: mergeRequest, done: (view: RequestView) => terminal(view.status) };

function Result({ type, id, path }: { type: Output; id: string; path: string }) {
  const [failed, setFailed] = useState(false);
  const { data, error, refresh } = useRequestResource(`/api/v1/resultats/${id}`,
    type === "summary" ? summaryText : audioSource);
  if (error) return <>
    <RequestFailure error={error} path={path} missing="Résultat introuvable" />
    <button onClick={refresh}>Réessayer</button>
  </>;
  if (!data) return <p role="status">Chargement du résultat…</p>;
  if (type === "summary") return <div className="prose">{data}</div>;
  // L’événement error du lecteur natif ne donne pas le statut HTTP du flux.
  if (failed) return <>
    <p role="alert">Enregistrement introuvable ou portion audio indisponible.</p>
    <button onClick={() => setFailed(false)}>Relancer la lecture</button>
  </>;
  return <audio controls preload="metadata" src={data} aria-label="Écouter le chapitre"
    onError={() => setFailed(true)} />;
}

function Tracking({ id }: { id: string }) {
  const path = "/demandes/" + id;
  const parse = useCallback((value: unknown) => normalizeRequest(value, id), [id]);
  const { data, error, busy, refresh } = useRequestResource(`/api/v1/requetes/${id}`, parse, polling);
  return <>
    <div className="actions">
      <button disabled={busy} onClick={refresh}>Actualiser</button>
      <span role="status">{data ? statusNames[data.status] : busy && "Chargement de la demande…"}</span>
    </div>
    {!!error && <RequestFailure error={error} path={path} />}
    {data && <>
      <a href={`/livres/${data.bookId}/chapitres/${data.chapterNumber}`}>Relire le chapitre {data.chapterNumber}</a>
      {!terminal(data.status) && !error && <p>Le suivi s’actualise toutes les cinq secondes.</p>}
      {data.status === "partial" && <p role="alert">Une partie de la demande a échoué. Les résultats disponibles restent accessibles.</p>}
      {data.status === "failed" && <p role="alert">La demande a échoué. Aucun résultat n’est disponible.</p>}
      {data.outputs.map(task => <section className="entry" key={task.type}>
        <h2>{outputNames[task.type]}</h2>
        <p role="status">{statusNames[task.status]}{task.status === "failed" && " · Résultat indisponible"}
          {task.errorCode && <> · <code>{task.errorCode}</code></>}</p>
        {task.status === "completed" && (task.resultId
          ? <Result key={task.resultId} type={task.type} id={task.resultId} path={path} />
          : <p role="alert">Résultat indisponible. Actualise le suivi.</p>)}
      </section>)}
    </>}
  </>;
}

export default function RequestPage() {
  const { requestId } = useParams<{ requestId: string }>();
  return <section className="collection reader">
    <a href="/demandes">Mes demandes</a>
    <h1>Suivi de ma demande</h1>
    <RequireAuth>{() => validBookId(requestId)
      ? <Tracking key={requestId} id={requestId} />
      : <p role="alert">Demande introuvable</p>}</RequireAuth>
  </section>;
}
