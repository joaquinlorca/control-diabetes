/**
 * Where to send the user after login/consent. Only same-site paths under a
 * short allowlist are accepted (no open redirects).
 */

export const NEXT_COOKIE = "cd_next";

const ALLOWED_PREFIXES = [
  "/oauth/consent",
  "/conexiones",
  "/cuenta",
  "/consentimiento",
  "/conectar",
];

export function safeNext(value: string | null | undefined): string | null {
  if (!value || value.length > 512) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(value, "https://placeholder.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://placeholder.invalid") return null;
  if (!ALLOWED_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`)))
    return null;
  return `${url.pathname}${url.search}`;
}

export function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
