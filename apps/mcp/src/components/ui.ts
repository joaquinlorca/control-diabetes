/** Shared class names (Tailwind) for buttons, inputs and cards. */

const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition " +
  "disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.98]";

export const btnPrimary =
  `${btnBase} bg-accent-strong text-white shadow-[0_8px_30px_-8px_rgb(139_92_246/0.8)] ` +
  "hover:bg-accent hover:shadow-[0_8px_40px_-6px_rgb(139_92_246/0.9)]";

export const btnGhost = `${btnBase} border border-line-strong bg-white/[0.02] text-fg hover:border-accent/60 hover:bg-accent-soft`;

export const btnDanger = `${btnBase} border border-danger/40 bg-danger/10 text-danger hover:bg-danger/20`;

export const input =
  "w-full rounded-xl border border-line-strong bg-canvas/60 px-4 py-2.5 text-sm text-fg " +
  "placeholder:text-faint outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15";

export const card = "rounded-2xl border border-line bg-surface/80 backdrop-blur";

export const notice = "rounded-xl border px-4 py-3 text-sm";
export const noticeOk = `${notice} border-ok/30 bg-ok/10 text-ok`;
export const noticeWarn = `${notice} border-warn/30 bg-warn/10 text-warn`;
export const noticeError = `${notice} border-danger/30 bg-danger/10 text-danger`;
export const noticeInfo = `${notice} border-line-strong bg-accent-soft text-muted`;
