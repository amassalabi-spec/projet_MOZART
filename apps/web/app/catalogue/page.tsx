"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Metadata, Resource } from "../../components/Collection";
import { catalogueUrls, normalizePage, parseQuery } from "../../lib/catalogue";

function Catalogue() {
  const query = parseQuery(useSearchParams());
  const { api, href } = catalogueUrls(query);
  return <>
    <form key={href} action="/catalogue" method="get" role="search" className="search">
      <label>Titre ou auteur<input name="q" type="search" defaultValue={query.q} /></label>
      <label>Langue<input name="langue" list="languages" placeholder="Toutes" defaultValue={query.langue}
        pattern="[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*" title="Code de langue, par exemple fr ou en" /></label>
      <datalist id="languages">
        <option value="fr">Français</option><option value="en">Anglais</option>
        <option value="ar">Arabe</option><option value="es">Espagnol</option>
      </datalist>
      <input type="hidden" name="page" value="1" />
      <label>Par page<select name="taille" defaultValue={query.taille}>
        {[...new Set([10, 20, 50, query.taille])].sort((a, b) => a - b).map(n =>
          <option key={n}>{n}</option>)}
      </select></label>
      <button>Rechercher</button>
    </form>
    <Resource key={api} path={href} view="catalogue" load={async get => normalizePage(await get(api), query)}>
      {({ books, page, pages, previous, next }) => <>
        {books.length === 0 && <p role="status">Aucune œuvre ne correspond à ta recherche.</p>}
        {books.map(book => <article className="entry" key={book.id}>
          <h2><a href={`/livres/${book.id}`}>{book.title}</a></h2>
          <Metadata book={book} />
        </article>)}
        <nav className="actions" aria-label="Pagination">
          {previous && <a href={previous}>Page précédente</a>}
          <span>Page {page} sur {pages}</span>
          {next && <a href={next}>Page suivante</a>}
        </nav>
      </>}
    </Resource>
  </>;
}

export default function Page() {
  return <section className="collection">
    <h1>Catalogue</h1>
    <a href="/sources">Rechercher une œuvre dans les sources autorisées</a>
    <Suspense fallback={<p role="status">Chargement du catalogue…</p>}><Catalogue /></Suspense>
  </section>;
}
