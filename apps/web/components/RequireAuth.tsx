"use client";

import { useEffect, useState, type ReactNode } from "react";
import { decideAuthGate, type Profile, type Session } from "../lib/auth";
import { AuthError } from "./AuthError";

export function RequireAuth({ children }: { children: (profile: Profile) => ReactNode }) {
  const [session, setSession] = useState<Session>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { pathname, search, hash } = window.location;
    decideAuthGate(pathname + search + hash, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setSession(result);
      if (result.state === "expired") window.location.replace(result.href);
    });
    return () => controller.abort();
  }, [attempt]);

  if (!session) return <p role="status" aria-busy="true">Vérification de ta session…</p>;
  if (session.state === "expired") return <p role="alert">
    Ta session est absente ou expirée. <a href={session.href}>Se connecter</a>
  </p>;
  if (session.state === "error") return <>
    <AuthError error={session.error} />
    <button onClick={() => { setSession(undefined); setAttempt(attempt + 1); }}>Réessayer</button>
  </>;
  return children(session.profile);
}
