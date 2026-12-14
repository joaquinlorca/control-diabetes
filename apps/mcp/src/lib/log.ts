/**
 * Structured logs with an allowlist of fields (CLAUDE.md principle 4): never
 * tokens, user IDs, emails, glucose or insulin values, or query payloads.
 */

const ALLOWED = new Set([
  "tool",
  "prompt",
  "outcome",
  "duration_ms",
  "error_code",
  "sync_requested",
]);

export function logEvent(
  event: string,
  fields: Record<string, string | number | boolean | null> = {},
): void {
  const safe: Record<string, string | number | boolean | null> = { event };
  for (const [k, v] of Object.entries(fields)) if (ALLOWED.has(k)) safe[k] = v;
  console.log(JSON.stringify(safe));
}
