"use client";

import { RequireAuth } from "../../components/RequireAuth";
import { RequestFailure, useRequestResource } from "../../components/RequestResource";
import { normalizeHistory, outputNames, statusNames } from "../../lib/requests";

function History() {
  const { data, error, refresh } = useRequestResource("/api/v1/requetes", normalizeHistory);
  if (error) return <>
    <RequestFailure error={error} path="/demandes" />
    <button onClick={refresh}>Réessayer</button>
  </>;
  if (!data) return <p role="status">Chargement de tes demandes…</p>;
  if (!data.length) return <p role="status">Tu n'as encore envoyé aucune demande</p>;
  return data.map(request => {
    const { requestId, bookId, chapterNumber, createdAt, outputs, status } = request;
    return <article className="entry" key={requestId}>
      <h2><a href={"/demandes/" + requestId}>{outputs.map(task => outputNames[task.type]).join(" et ")} · Chapitre {chapterNumber}</a></h2>
      <p><strong>{statusNames[status]}</strong>
        {Number.isFinite(Date.parse(createdAt)) && <> · <time dateTime={createdAt}>
          {new Date(createdAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}
        </time></>}
      </p>
      <a href={`/livres/${bookId}/chapitres/${chapterNumber}`}>Relire le chapitre {chapterNumber}</a>
    </article>;
  });
}

export default function RequestsPage() {
  return <section className="collection">
    <h1>Mes demandes</h1>
    <RequireAuth>{() => <History />}</RequireAuth>
  </section>;
}
