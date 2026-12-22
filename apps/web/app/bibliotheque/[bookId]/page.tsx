"use client";

import { useParams } from "next/navigation";
import { RequireAuth } from "../../../components/RequireAuth";
import { Resource } from "../../../components/Collection";
import { ApiError } from "../../../lib/api";
import { normalizeChapters, validBookId } from "../../../lib/catalogue";
import { privateBook } from "../../../lib/library";

export default function Page() {
  const { bookId } = useParams<{ bookId: string }>();
  const path = `/bibliotheque/${bookId}` as const;
  return <RequireAuth>{() => <section className="collection">
    <a href="/bibliotheque">Retour à ma bibliothèque</a>
    <Resource key={path} path={path} view="library" load={async get => {
      if (!validBookId(bookId) || bookId === "imports") throw new ApiError(404);
      const book = privateBook(await get(`/api/v1${path}`));
      if (book?.bookId !== bookId) throw new ApiError(404);
      const chapters = normalizeChapters(await get(`/api/v1/livres/${bookId}/chapitres`));
      return { book, chapters };
    }}>
      {({ book, chapters }) => <>
        <h1>{book.title}</h1>
        <h2>Chapitres</h2>
        {!chapters.length && <p role="status">Aucun chapitre disponible.</p>}
        <ol className="chapters">
          {chapters.map(({ number, title }) => <li key={number} value={number}>
            <a href={`/livres/${bookId}/chapitres/${number}?source=bibliotheque`}>{title}</a>
          </li>)}
        </ol>
      </>}
    </Resource>
  </section>}</RequireAuth>;
}
