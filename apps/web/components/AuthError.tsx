import { ApiError } from "../lib/api";
import { authMessage } from "../lib/auth";

export function AuthError({ error }: { error: unknown }) {
  return <p role="alert">
    {authMessage(error)}
    {error instanceof ApiError && error.requestId && <small>Référence de la requête · {error.requestId}</small>}
  </p>;
}
