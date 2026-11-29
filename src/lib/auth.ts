// In-memory Bearer token store for DVSwitch WebGUI API authentication.
// Tokens remain exclusively in JavaScript memory (never written to localStorage or sessionStorage).

let activeToken: string | null = null;
const expiredListeners = new Set<() => void>();

export function getAuthToken(): string | null {
  return activeToken;
}

export function setAuthToken(token: string | null): void {
  activeToken = token;
}

export function clearAuthToken(): void {
  activeToken = null;
}

export function subscribeAuthExpired(listener: () => void): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

export function notifyAuthExpired(): void {
  activeToken = null;
  for (const listener of expiredListeners) {
    listener();
  }
}

export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const headers = new Headers(init?.headers ?? undefined);
  if (activeToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && activeToken) {
    notifyAuthExpired();
  }
  return response;
}

export async function downloadAuthenticatedFile(
  url: string,
  fileName: string
): Promise<boolean> {
  const res = await authFetch(url);
  if (!res.ok) return false;
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}
