"use client";

import { useState, type FormEvent } from "react";
import { safeNext, validateAuth, type Errors, type Mode } from "../lib/auth";
import { apiRequest } from "../lib/api";
import { AuthError } from "./AuthError";

export function AuthForm({ mode, next }: { mode: Mode; next?: string }) {
  const signup = mode === "inscription";
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const suffix = next ? "?next=" + encodeURIComponent(safeNext(next)) : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const read = (key: string) => String(fields.get(key) ?? "");
    const result = validateAuth(mode, {
      email: read("email"), password: read("password"),
      confirmation: read("confirmation"), displayName: read("displayName"),
    });
    setErrors(result.errors);
    setError(undefined);
    const first = Object.keys(result.errors)[0];
    if (first) {
      form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/v1/auth/${mode}`, {
        method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(result.payload),
      });
      setDone(true);
      if (!signup) window.location.replace(safeNext(next));
    } catch (cause) {
      setError(cause);
      setBusy(false);
    }
  }

  function field(name: keyof Errors, label: string, type: string, autoComplete: string) {
    const message = errors[name];
    return <div>
      <label htmlFor={name}>{label}</label>
      <input id={name} name={name} type={type} autoComplete={autoComplete}
        required={name !== "displayName"} readOnly={busy}
        aria-invalid={!!message} aria-describedby={message ? name + "-error" : undefined}
        onChange={() => {
          if (message) setErrors(previous => ({ ...previous, [name]: undefined }));
          setError(undefined);
        }} />
      {message && <small role="alert" id={name + "-error"}>{message}</small>}
    </div>;
  }

  if (done) return <section className="account">
    <h1>{signup ? "Compte créé" : "Connexion réussie"}</h1>
    <p role="status">{signup ? "Tu peux maintenant te connecter." : "Redirection en cours…"}</p>
    {signup && <a className="action" href={"/connexion" + suffix}>Se connecter</a>}
  </section>;

  return <section className="account">
    <h1>{signup ? "Créer mon compte" : "Connexion"}</h1>
    <p>{signup ? "Un compte étudiant pour garder tes lectures au même endroit."
      : "Retrouve ta bibliothèque et tes demandes de révision."}</p>
    <form method="post" noValidate onSubmit={submit} aria-busy={busy}>
      {field("email", "Adresse courriel", "email", "username")}
      {signup && field("displayName", "Nom affiché (facultatif)", "text", "nickname")}
      {field("password", signup ? "Mot de passe (8 à 256 caractères)" : "Mot de passe", "password", signup ? "new-password" : "current-password")}
      {signup && field("confirmation", "Confirmer le mot de passe", "password", "new-password")}
      {error != null && <AuthError error={error} />}
      <button disabled={busy}>{signup ? "Créer mon compte" : "Se connecter"}</button>
    </form>
    <div role="status">{busy && (signup ? "Création du compte…" : "Connexion en cours…")}</div>
    <p>{signup ? "Déjà inscrit ? " : "Pas encore de compte ? "}
      <a href={(signup ? "/connexion" : "/inscription") + suffix}>{signup ? "Se connecter" : "S’inscrire"}</a>
    </p>
  </section>;
}
