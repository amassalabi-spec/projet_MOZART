"use client";

import { useEffect, useState, type ReactNode } from "react";
import { apiRequest } from "../lib/api";
import { catalogueError, type Book, type View } from "../lib/catalogue";
import { libraryError } from "../lib/library";

export function Metadata({ book }: { book: Book }) {
  return <>
    {book.author && <p className="author">{book.author}</p>}
    <dl className="metadata">
      <div><dt>Langue</dt><dd>{book.language || "Non précisée"}</dd></div>
      <div><dt>Source</dt><dd>{book.source}</dd></div>
      <div><dt>Licence</dt><dd>{book.license}</dd></div>
      {book.attribution && <div><dt>Attribution</dt><dd>{book.attribution}</dd></div>}
    </dl>
  </>;
}

export function Failure({ error, view, path }: { error: unknown; view: View | "library"; path: string }) {
  const info = view === "library" ? libraryError(error, path) : catalogueError(error, view, path);
  return <div role="alert">
    <strong>{info.message}</strong>
    {info.detail && info.detail !== info.message && <p>{info.detail}</p>}
    {info.requestId && <small>Référence de la requête · {info.requestId}</small>}
    {info.login && <a className="action" href={info.login}>Se connecter</a>}
  </div>;
}

type Result<T> = { data: T } | { error: unknown };

export function Resource<T>({ path, view, load, children }: {
  path: string;
  view: View | "library";
  load: (get: (path: `/api/v1/${string}`) => Promise<unknown>) => Promise<T>;
  children: (data: T) => ReactNode;
}) {
  const [result, setResult] = useState<Result<T>>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(url => apiRequest<unknown>(url, { signal })).then(
      data => { if (!signal.aborted) setResult({ data }); },
      error => { if (!signal.aborted) setResult({ error }); },
    );
    return () => controller.abort();
  }, [load]);

  if (!result) return <p role="status" aria-busy="true">Chargement en cours…</p>;
  if ("error" in result) return <Failure error={result.error} view={view} path={path} />;
  return children(result.data);
}
