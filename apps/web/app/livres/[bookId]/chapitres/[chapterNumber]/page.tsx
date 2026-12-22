"use client";

import { Suspense, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { RequireAuth } from "../../../../../components/RequireAuth";
import { RequestForm } from "../../../../../components/RequestForm";
import { Failure, Resource } from "../../../../../components/Collection";
import { ApiError } from "../../../../../lib/api";
import { chapterNavigation, chapterNumber, normalizeChapter, normalizeChapters, validBookId } from "../../../../../lib/catalogue";

function Reader({ chapter, chapters, current, base, suffix, bookId }: {
  bookId: string;
  chapter: ReturnType<typeof normalizeChapter>;
  chapters: ReturnType<typeof normalizeChapters>;
  current: number;
  base: string;
  suffix: string;
}) {
  const [size, setSize] = useState("1.25");
  const { previous, next } = chapterNavigation(chapters, current);
  return <article>
    <h1>{chapter.title}</h1>
    <section className="chapter-actions actions" aria-label="Actions du chapitre">
      <label>Chapitre<select value={current} onChange={event => location.assign(base + event.target.value + suffix)}>
        {!chapters.some(c => c.number === current) && <option value={current}>{current} · {chapter.title}</option>}
        {chapters.map(c => <option key={c.number} value={c.number}>{c.number} · {c.title}</option>)}
      </select></label>
      <label>Taille du texte<select value={size} onChange={event => setSize(event.target.value)}>
        <option value="1">Petite</option><option value="1.25">Normale</option>
        <option value="1.5">Grande</option><option value="2">Très grande</option>
      </select></label>
    </section>
    <RequestForm bookId={bookId} number={current} path={base + current + suffix} />
    <div className="prose" style={{ fontSize: size + "rem" }}>
      {chapter.text.split(/\r?\n(?:[ \t]*\r?\n)+/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
    </div>
    <nav className="actions" aria-label="Navigation entre chapitres">
      {previous && <a href={base + previous + suffix}>Chapitre précédent</a>}
      {next && <a href={base + next + suffix}>Chapitre suivant</a>}
    </nav>
  </article>;
}

function Chapter() {
  const personal = useSearchParams().get("source") === "bibliotheque";
  const suffix = personal ? "?source=bibliotheque" : "";
  const params = useParams<{ bookId: string; chapterNumber: string }>();
  const current = chapterNumber(params.chapterNumber);
  const book = `/livres/${encodeURIComponent(params.bookId)}` as const;
  const base = `${book}/chapitres/` as const;
  const path = `${base}${current}` as const;
  const content = <section className="collection reader">
    <nav className="actions" aria-label="Retour">
      {personal ? <>
        <a href={"/bibliotheque/" + encodeURIComponent(params.bookId)}>Fiche du livre</a>
        <a href="/bibliotheque">Ma bibliothèque</a>
      </> : <><a href={book}>Fiche de l’œuvre</a><a href="/catalogue">Catalogue</a></>}
    </nav>
    {!current || !validBookId(params.bookId)
      ? <Failure error={new ApiError(404)} view="chapter" path={path} />
      : <Resource key={path + suffix} path={path + suffix} view="chapter" load={async get => {
        const [data, list] = await Promise.all([get(`/api/v1${path}`), get(`/api/v1${book}/chapitres`)]);
        return { chapter: normalizeChapter(data, params.bookId, current), chapters: normalizeChapters(list) };
      }}>
        {data => <Reader {...data} bookId={params.bookId} current={current} base={base} suffix={suffix} />}
      </Resource>}
  </section>;
  return personal ? <RequireAuth>{() => content}</RequireAuth> : content;
}

export default function ChapterPage() {
  return <Suspense fallback={<p role="status">Chargement…</p>}><Chapter /></Suspense>;
}
