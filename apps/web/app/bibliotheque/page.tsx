"use client";

import { useCallback, useState } from "react";
import { RequireAuth } from "../../components/RequireAuth";
import { ImportForm } from "../../components/ImportForm";
import { Resource } from "../../components/Collection";
import { privateBooks } from "../../lib/library";

function Library() {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  return <section className="collection">
    <h1>Ma bibliothèque</h1>
    <p>Tes livres personnels restent privés, accessibles uniquement depuis ton compte.
      Ils ne figurent pas au catalogue public.</p>
    <p>Importe uniquement des textes que tu as le droit d’utiliser.</p>
    <ImportForm path="/bibliotheque" onComplete={reload} />
    <Resource key={revision} path="/bibliotheque" view="library"
      load={async get => privateBooks(await get("/api/v1/bibliotheque"))}>
      {books => books.length ? books.map(book => <article className="entry" key={book.bookId}>
        <h2><a href={"/bibliotheque/" + book.bookId}>{book.title}</a></h2>
        {book.chapterCount !== null && <small>{book.chapterCount} chapitre{book.chapterCount === 1 ? "" : "s"}</small>}
      </article>) : <p role="status">Ta bibliothèque est vide.</p>}
    </Resource>
  </section>;
}

export default function Page() {
  return <RequireAuth>{() => <Library />}</RequireAuth>;
}
