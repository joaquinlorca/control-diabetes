"use client";

import { useState } from "react";

/** Read-only value with a copy button (the connector URL). */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="rounded-2xl border border-line-strong bg-canvas/80 p-2 pl-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] uppercase tracking-wider text-faint">{label}</div>
          <code className="block truncate font-mono text-sm text-accent">{value}</code>
        </div>
        <button
          type="button"
          onClick={copy}
          className="shrink-0 rounded-xl border border-line-strong px-3 py-2 text-xs text-muted transition hover:border-accent/50 hover:text-fg"
        >
          <span aria-live="polite">{copied ? "¡Copiada!" : "Copiar"}</span>
        </button>
      </div>
    </div>
  );
}
