export type Problem = {
  type?: string;
  title?: string;
  status: number;
  detail?: string;
  instance?: string;
  requestId?: string;
};

export class ApiError extends Error {
  status: number;
  problem?: Problem;
  requestId?: string;

  constructor(status: number, problem?: Problem, requestId?: string) {
    super(problem?.detail ?? problem?.title ?? "La requête a échoué.");
    this.status = status;
    this.problem = problem;
    this.requestId = requestId ?? problem?.requestId;
  }
}

// Client JSON du BFF. Une réponse sans corps ne contient pas de profil.
export async function apiRequest<T = void>(path: `/api/${string}`, init: RequestInit = {}): Promise<T | undefined> {
  return (await apiRequestWithMeta<T>(path, init)).data;
}

export async function apiRequestWithMeta<T = unknown>(path: `/api/${string}`, init: RequestInit = {}) {
  const response = await fetch(path, {
    ...init, credentials: "same-origin", cache: "no-store", redirect: "error", mode: "same-origin",
  });
  const requestId = response.headers.get("x-request-id") ?? undefined;
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const text = await response.text();
  let data;
  if (text && (mime === "application/json" || mime === "application/problem+json")) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new ApiError(response.ok ? 502 : response.status, undefined, requestId);
    }
  }
  if (!response.ok) {
    const problem = mime === "application/problem+json" && data?.status === response.status ? data : undefined;
    throw new ApiError(response.status, problem, requestId);
  }
  if (text && mime !== "application/json") throw new ApiError(502, undefined, requestId);
  return { status: response.status, data: data as T | undefined, location: response.headers.get("location"), requestId };
}
