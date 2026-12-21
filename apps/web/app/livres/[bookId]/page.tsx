"use client";

import { useParams } from "next/navigation";
import { Resource, Metadata } from "../../../components/Collection";
import { ApiError } from "../../../lib/api";
import { normalizeBook, normalizeChapters, validBookId } from "../../../lib/catalogue";

export default function BookPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const path = `/livres/${bookId}` as const;
  return <section className="collection">
    <a href="/catalogue">Retour au catalogue</a>
    <Resource key={path} path={path} view="book" load={async get => {
      if (!validBookId(bookId)) throw new ApiError(404);
      const book = normalizeBook(await get(`/api/v1${path}`));
      if (book?.id !== bookId) throw new ApiError(404);
      const chapters = normalizeChapters(await get(`/api/v1${path}/chapitres`));
      return { book, chapters };
    }}>
      {({ book, chapters }) => <>
        <h1>{book.title}</h1>
        <Metadata book={book} />
        <h2>Chapitres</h2>
        {!chapters.length && <p role="status">Aucun chapitre disponible.</p>}
        <ol className="chapters">
          {chapters.map(({ number, title }) => <li key={number} value={number}>
            <a href={`${path}/chapitres/${number}`}>{title}</a>
          </li>)}
        </ol>
      </>}
    </Resource>
  </section>;
}
