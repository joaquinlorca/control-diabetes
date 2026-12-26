import { z } from "zod";
import { CONTACT_EMAIL } from "./consent";

export type OnboardingStatus =
  "none" | "queued" | "no_capacity" | "request_sent" | "linked" | "expired";

const statusSchema = z.object({
  status: z.enum(["none", "queued", "no_capacity", "request_sent", "linked", "expired"]),
  display_name: z.string().nullish(),
  requested_at: z.string().nullish(),
  sent_at: z.string().nullish(),
});

export interface ParsedStatus {
  status: OnboardingStatus;
  displayName: string | null;
  requestedAt: string | null;
  sentAt: string | null;
}

/** Lenient: anything unexpected is treated as "none". */
export function parseStatus(json: unknown): ParsedStatus {
  const r = statusSchema.safeParse(json);
  if (!r.success) return { status: "none", displayName: null, requestedAt: null, sentAt: null };
  return {
    status: r.data.status,
    displayName: r.data.display_name ?? null,
    requestedAt: r.data.requested_at ?? null,
    sentAt: r.data.sent_at ?? null,
  };
}

const MESSAGES: Record<string, string> = {
  invalid_username:
    "El usuario de CareLink debe tener entre 3 y 64 caracteres: letras, números, punto, guion o guion bajo.",
  looks_like_email:
    "Eso parece un correo. Necesitamos tu nombre de usuario de CareLink, que no es tu correo.",
  already_linked: "Ya tienes CareLink conectado.",
  request_in_progress:
    "Ya hay una solicitud en curso. Si el usuario estaba mal, cancélala en esta página y envíala de nuevo.",
  username_taken: `Ese usuario de CareLink ya está en uso por otra cuenta. Si es tuyo, escríbenos a ${CONTACT_EMAIL} y lo resolvemos.`,
  consent_required: "Primero acepta el consentimiento.",
  not_authenticated: "Tu sesión expiró. Entra de nuevo.",
  cancel_failed: "No se pudo cancelar. Intenta de nuevo.",
  disconnect_failed: "No se pudo desconectar. Intenta de nuevo.",
};

/** Error codes raised by the onboarding RPCs (P0001, the code is the message). */
const RPC_ERROR_CODES = [
  "not_authenticated",
  "consent_required",
  "invalid_username",
  "looks_like_email",
  "already_linked",
  "request_in_progress",
  "username_taken",
  "web_only",
] as const;

/** Map a raw RPC error message to a known code: never put raw error text in a URL. */
export function rpcErrorCode(message: string | null | undefined): string {
  return (RPC_ERROR_CODES as readonly string[]).includes(message ?? "")
    ? (message as string)
    : "unknown";
}

export function errorMessage(code: string): string {
  return MESSAGES[code] ?? "No se pudo guardar. Intenta de nuevo.";
}

/** Same rules as request_carelink_link (the RPC stays the authority). */
export function validateUsername(
  raw: string,
): { ok: true; value: string } | { ok: false; code: "invalid_username" | "looks_like_email" } {
  const value = raw.trim();
  if (value.includes("@")) return { ok: false, code: "looks_like_email" };
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(value)) return { ok: false, code: "invalid_username" };
  return { ok: true, value };
}
