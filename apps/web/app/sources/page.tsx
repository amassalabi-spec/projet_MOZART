"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Failure, Metadata } from "../../components/Collection";
import { ImportForm } from "../../components/ImportForm";
import { apiRequest } from "../../lib/api";
import { sourcePage, sourceQuery, sourceUrls } from "../../lib/library";

function Search({ query }: { query: ReturnType<typeof sourceQuery> }) {
  const { api, href } = sourceUrls(query);
  const [result, setResult] = useState<ReturnType<typeof sourcePage>>();
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<unknown>(api, { signal }).then(data => {
      if (!signal.aborted) setResult(sourcePage(data, query));
    }).catch(reason => { if (!signal.aborted) setError(reason); });
    return () => controller.abort();
  }, [api, query]);

  return <>
    <form action="/sources" method="get" role="search" className="search">
      <label>Titre ou auteur<input name="q" type="search" defaultValue={query.q} /></label>
      <label>Source<select name="sourceId" key={result ? "ready" : "loading"} defaultValue={query.sourceId}
        disabled={!result && error == null}>
        <option value="">Toutes</option>
        {result && Array.from(result.sources, ([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <input type="hidden" name="page" value="1" />
      <label>Par page<select name="taille" defaultValue={query.taille}>
        {[...new Set([10, 20, 50, query.taille])].sort((a, b) => a - b).map(n => <option key={n}>{n}</option>)}
      </select></label>
      <button disabled={!result && error == null}>Rechercher</button>
    </form>
    {error != null ? <Failure view="library" path={href} error={error} /> : !result
      ? <p role="status" aria-busy="true">Recherche en cours…</p> : <>
        {query.sourceId && !result.sources.has(query.sourceId) &&
          <p>La source sélectionnée ne figure pas dans les résultats. <a href="/sources">Réinitialiser les filtres</a></p>}
        {!result.works.length && <p role="status">Aucune œuvre ne correspond à ta recherche.</p>}
        {result.works.map(work => <article className="entry" key={work.sourceId + "/" + work.id}>
          <h2>{work.title}</h2>
          <Metadata book={work} />
          <ImportForm path={href} work={work} />
        </article>)}
        <nav className="actions" aria-label="Pagination">
          {result.previous && <a href={result.previous}>Page précédente</a>}
          <span>Page {result.page} sur {result.pages}</span>
          {result.next && <a href={result.next}>Page suivante</a>}
        </nav>
      </>}
  </>;
}

function Sources() {
  const params = useSearchParams();
  try {
    const query = sourceQuery(params);
    return <Search key={sourceUrls(query).href} query={query} />;
  } catch (error) {
    return <><Failure error={error} path="/sources" view="library" /><a href="/sources">Réinitialiser</a></>;
  }
}

export default function Page() {
  return <section className="collection">
    <h1>Sources autorisées</h1>
    <p>Les œuvres rejoignent le catalogue public après vérification de leur provenance et de leur licence.</p>
    <Suspense fallback={<p role="status">Chargement…</p>}><Sources /></Suspense>
  </section>;
}
