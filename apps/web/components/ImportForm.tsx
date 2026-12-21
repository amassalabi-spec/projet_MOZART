"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, apiRequest } from "../lib/api";
import { advance, libraryError, submitImport } from "../lib/library";
import { Failure } from "./Collection";

const labels = {
  pending: "Import en attente",
  in_progress: "Import en cours…",
  completed: "Import terminé",
  failed: "L’import a échoué.",
};

type Job = Awaited<ReturnType<typeof submitImport>>;
type Props = {
  path: string;
  work?: { sourceId: string; sourceWorkId: string; title: string };
  onComplete?: () => void;
};

export function ImportForm({ path, work, onComplete }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const key = useRef("");
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = job?.status === "pending" || job?.status === "in_progress";

  useEffect(() => {
    if (!work && error instanceof ApiError && error.status === 401) {
      const login = libraryError(error, path).login;
      if (login) window.location.replace(login);
    }
  }, [error, path, work]);

  useEffect(() => {
    if (!job || !active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(current: Job) {
      try {
        const data = await apiRequest<{ status: unknown }>(current.path, { signal });
        if (signal.aborted) return;
        const status = advance(current.status, data?.status);
        setError(undefined);
        if (status !== current.status) {
          setJob({ ...current, status });
          if (status === "completed") onComplete?.();
          return;
        }
      } catch (reason) {
        if (signal.aborted) return;
        setError(reason);
        if (reason instanceof ApiError && [401, 404].includes(reason.status)) {
          setJob(undefined);
          return;
        }
      }
      timer = setTimeout(() => poll(current), 5000);
    }
    void poll(job);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job, active, refresh, onComplete]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = work ?? file.current?.files?.[0];
    if (!input || busy || active) return;
    setBusy(true);
    setError(undefined);
    setJob(undefined);
    try {
      if (!key.current) key.current = crypto.randomUUID();
      const accepted = await submitImport(input, key.current);
      key.current = "";
      setJob(accepted);
      if (accepted.status === "completed") onComplete?.();
      if (file.current) file.current.value = "";
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <div className="import">
    {!active && !(work && job?.status === "completed") && <form onSubmit={submit}>
      {!work && <label>Fichier personnel (.txt UTF-8, 10 MiB maximum)
        <input ref={file} type="file" name="file" accept=".txt" required disabled={busy}
          onChange={() => { key.current = ""; setError(undefined); setJob(undefined); }} />
      </label>}
      <button disabled={busy} aria-label={work ? "Importer " + work.title : undefined}>
        {busy ? "Envoi en cours…" : work ? "Importer au catalogue" : "Importer dans ma bibliothèque"}
      </button>
    </form>}
    <div role="status">{job && labels[job.status]}</div>
    {active && <button type="button" onClick={() => setRefresh(n => n + 1)}>Actualiser</button>}
    {work && job?.status === "completed" && <a href="/catalogue">Voir le catalogue</a>}
    {error != null && <Failure error={error} view="library" path={path} />}
  </div>;
}
