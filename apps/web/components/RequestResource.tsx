"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../lib/api";
import { requestError } from "../lib/requests";

export function RequestFailure({ error, path, missing }: { error: unknown; path: string; missing?: string }) {
  const info = requestError(error, path, missing);
  return <div role="alert">
    <strong>{info.message}</strong>
    {info.detail && info.detail !== info.message && <p>{info.detail}</p>}
    {info.requestId && <small>Référence de la requête · {info.requestId}</small>}
    {info.login && <a className="action" href={info.login}>Se connecter</a>}
  </div>;
}

export function useRequestResource<T>(url: `/api/v1/${string}`, parse: (value: unknown) => T,
  polling?: { merge: (old: T | undefined, next: T) => T; done: (data: T) => boolean }) {
  const [data, setData] = useState<T>();
  const latest = useRef<T | undefined>(undefined);
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    async function load() {
      setBusy(true);
      try {
        const next = parse(await apiRequest(url, { signal }));
        if (signal.aborted) return;
        setError(undefined);
        latest.current = polling ? polling.merge(latest.current, next) : next;
        setData(latest.current);
        if (polling && !polling.done(latest.current)) timer = window.setTimeout(load, 5000);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ApiError && [401, 404].includes(cause.status)) {
          latest.current = undefined;
          setData(undefined);
          if (cause.status === 401) {
            window.location.replace("/connexion?next=" + encodeURIComponent(window.location.pathname));
          }
        } else if (polling && latest.current && !polling.done(latest.current)) {
          timer = window.setTimeout(load, 10000);
        }
        setError(cause);
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [url, parse, polling, attempt]);

  return { data, error, busy, refresh: () => setAttempt(n => n + 1) };
}
