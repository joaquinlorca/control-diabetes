"use client";

/**
 * Public demo chat (ADR-0022), written for non-technical visitors: it shows
 * only the conversation, never tool calls, inputs or outputs. The history
 * lives in this tab's memory and is sent back to the server on each turn;
 * nothing is stored. Data is synthetic, never a real account.
 */

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ViewItem } from "@/lib/playground/provider";
import { DemoLimitNotice, limitFromCode, type DemoLimit } from "./demo-limit-notice";
import { Dots, SendIcon } from "./hero-chat";
import { LogoMark } from "./logo";
import { Markdown } from "./markdown";
import { btnGhost, btnPrimary } from "./ui";

export interface DemoChatProps {
  provider: string;
  model: string;
  hasApiKey: boolean;
  /** Admins have no daily limit and see which model answers. */
  isAdmin: boolean;
  dailyLimit: number;
}

const SUGGESTIONS = [
  { title: "¿Cómo estuvo mi glucosa ayer?", hint: "Resumen del día" },
  { title: "¿Tuve bajas esta semana?", hint: "Hipoglucemias y horarios" },
  { title: "Compara esta semana con la anterior", hint: "Qué mejoró y qué no" },
];

const THINKING = [
  "Revisando los datos…",
  "Mirando las lecturas del sensor…",
  "Calculando tiempo en rango…",
  "Ordenando la respuesta…",
];

const MAX_TEXT = 2_000;

function errorText(code: string): string {
  const map: Record<string, string> = {
    missing_api_key: "La demo no está disponible en este momento.",
    not_configured: "La demo no está disponible en este momento.",
    limit_unavailable: "No pudimos verificar tu límite de preguntas. Intenta más tarde.",
    region:
      "La demo gratuita no está disponible en tu región (Unión Europea, EEE, Suiza o Reino Unido).",
    gemini_429: "El asistente está con mucha demanda. Intenta de nuevo en un rato.",
    gemini_503: "El asistente está con mucha demanda. Intenta de nuevo en unos segundos.",
    anthropic_429: "El asistente está con mucha demanda. Intenta de nuevo en un rato.",
  };
  return map[code] ?? "Algo salió mal. Intenta de nuevo.";
}

type Notice = { tone: "error" | "info"; text: string } | null;

export function DemoChat({ provider, model, hasApiKey, isAdmin, dailyLimit }: DemoChatProps) {
  const [messages, setMessages] = useState<unknown[]>([]);
  const [view, setView] = useState<ViewItem[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [limitHit, setLimitHit] = useState<DemoLimit | null>(null);
  const [thinkingStep, setThinkingStep] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  // A reached limit lasts for this visit; admins never have one.
  const limit: DemoLimit | null = isAdmin ? null : (limitHit ?? (remaining === 0 ? "ip" : null));
  const outOfQuestions = limit !== null;
  const locked = !hasApiKey || busy || pending.length > 0 || outOfQuestions;

  // Keep the latest question in view, so a long answer is read from its start.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const questions = el.querySelectorAll<HTMLElement>("[data-role=user]");
    const lastQuestion = questions[questions.length - 1];
    const target = lastQuestion ? lastQuestion.offsetTop - 16 : el.scrollHeight;
    el.scrollTo({ top: Math.min(target, el.scrollHeight), behavior: "smooth" });
  }, [view, busy, pending, notice, limit]);

  useEffect(() => {
    if (!busy) return;
    setThinkingStep(0);
    const t = setInterval(() => setThinkingStep((s) => (s + 1) % THINKING.length), 2200);
    return () => clearInterval(t);
  }, [busy]);

  async function turn(text: string | null, decisions: Record<string, "approve" | "reject"> = {}) {
    setBusy(true);
    setNotice(null);
    if (text) setView((v) => [...v, { role: "user", text }]);
    try {
      const res = await fetch("/probar/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages, text, decisions }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const code = String(data.error ?? res.status);
        // The question was not answered: take it back out of the view.
        if (text) setView((v) => v.slice(0, -1));
        const reached = limitFromCode(code);
        if (reached) {
          if (reached === "ip") setRemaining(0);
          setLimitHit(reached);
          return;
        }
        if (text) setInput(text);
        setNotice({ tone: "error", text: errorText(code) });
        return;
      }
      setMessages(data.messages as unknown[]);
      setView(data.view as ViewItem[]);
      setPending((data.pending as string[]) ?? []);
      if (typeof data.remaining === "number") setRemaining(data.remaining);
      const stop = String(data.stop);
      if (stop !== "end_turn" && stop !== "awaiting_confirmation") {
        setNotice({
          tone: "info",
          text: "La respuesta quedó incompleta. Puedes pedirle que continúe o reformular la pregunta.",
        });
      }
    } catch {
      if (text) setView((v) => v.slice(0, -1));
      if (text) setInput(text);
      setNotice({ tone: "error", text: "No hay conexión. Revisa tu internet e intenta de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  function send(text: string) {
    const clean = text.trim().slice(0, MAX_TEXT);
    if (!clean || locked) return;
    setInput("");
    void turn(clean);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(input);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  }

  function decide(kind: "approve" | "reject") {
    const decisions = Object.fromEntries(pending.map((id) => [id, kind]));
    setPending([]);
    void turn(null, decisions);
  }

  function reset() {
    setMessages([]);
    setView([]);
    setPending([]);
    setNotice(null);
    setInput("");
    textarea.current?.focus();
  }

  // Only the words of the conversation: tool calls and reasoning stay hidden.
  const bubbles = view
    .map((item) =>
      item.role === "user"
        ? { role: "user" as const, text: item.text }
        : {
            role: "assistant" as const,
            text: item.parts
              .flatMap((p) => (p.type === "text" ? [p.text] : []))
              .join("\n\n")
              .trim(),
          },
    )
    .filter((b) => b.text);
  const noBubbles = bubbles.length === 0 && !busy;
  const empty = noBubbles && !limit;

  return (
    <div className="glow overflow-hidden rounded-3xl border border-line-strong bg-surface/90 backdrop-blur-xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-line-strong bg-canvas">
            <LogoMark className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-medium">Asistente de demostración</div>
            <div className="flex items-center gap-1.5 text-xs text-faint">
              <span
                className={`h-1.5 w-1.5 rounded-full ${hasApiKey ? "bg-ok" : "bg-warn"}`}
                aria-hidden="true"
              />
              {hasApiKey ? (
                <>
                  Datos ficticios<span className="hidden sm:inline"> · MiniMed 780G</span>
                </>
              ) : (
                "No disponible"
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin ? (
            <span className="hidden rounded-lg border border-line px-2 py-1 font-mono text-[11px] text-faint sm:inline">
              admin · {provider} · {model}
            </span>
          ) : null}
          {bubbles.length > 0 ? (
            <button
              type="button"
              onClick={reset}
              disabled={busy}
              className="rounded-lg px-2.5 py-1.5 text-xs text-muted transition hover:bg-white/5 hover:text-fg disabled:opacity-40"
            >
              <span className="sm:hidden">Reiniciar</span>
              <span className="hidden sm:inline">Nueva conversación</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Conversation */}
      <div
        ref={scroller}
        className="relative h-[min(32rem,62dvh)] space-y-5 overflow-y-auto px-4 py-6 sm:px-6"
        aria-live="polite"
        aria-busy={busy}
      >
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center text-center animate-fade-up">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line-strong bg-canvas animate-float">
              <LogoMark className="h-8 w-8" />
            </div>
            <p className="mt-5 max-w-md text-balance text-lg font-medium">
              Pregunta como si fueran tus datos.
            </p>
            <div className="mt-7 grid w-full max-w-2xl gap-3 sm:grid-cols-3">
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => send(s.title)}
                  disabled={locked}
                  className="group rounded-2xl border border-line bg-canvas/60 p-4 text-left transition duration-300 hover:-translate-y-0.5 hover:border-accent/50 hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-50 animate-fade-up"
                  style={{ animationDelay: `${150 + i * 90}ms` }}
                >
                  <div className="font-mono text-[10px] uppercase tracking-wider text-accent">
                    {s.hint}
                  </div>
                  <div className="mt-1.5 text-sm font-medium leading-snug text-fg">{s.title}</div>
                  <div className="mt-3 text-xs text-faint transition group-hover:text-accent">
                    Preguntar →
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {bubbles.map((b, i) =>
          b.role === "user" ? (
            <div key={i} data-role="user" className="flex justify-end animate-fade-up">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent-strong px-4 py-2.5 text-sm text-white shadow-lg shadow-accent-deep/25">
                {b.text}
              </div>
            </div>
          ) : (
            <div key={i} className="flex gap-3 animate-fade-up">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-canvas">
                <LogoMark className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 max-w-[90%] break-words rounded-2xl rounded-tl-md border border-line bg-raised px-4 py-3 text-sm text-fg/90">
                <Markdown text={b.text} />
              </div>
            </div>
          ),
        )}

        {busy ? (
          <div className="flex items-center gap-3 animate-fade-up">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-canvas">
              <LogoMark className="h-4.5 w-4.5" />
            </div>
            <div className="flex items-center gap-2.5 rounded-2xl rounded-bl-md border border-line bg-raised px-4 py-3">
              <Dots />
              <span key={thinkingStep} className="text-xs text-faint animate-fade-up">
                {THINKING[thinkingStep]}
              </span>
            </div>
          </div>
        ) : null}

        {pending.length > 0 && !busy ? (
          <div className="ml-11 max-w-md rounded-2xl border border-line-strong bg-accent-soft p-4 animate-fade-up">
            <p className="text-sm text-fg">
              El asistente quiere hacer algo que guarda información, así que te pide permiso. En la
              demo no se guarda nada de verdad.
            </p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => decide("approve")} className={btnPrimary}>
                Permitir
              </button>
              <button type="button" onClick={() => decide("reject")} className={btnGhost}>
                No, gracias
              </button>
            </div>
          </div>
        ) : null}

        {limit ? (
          <div className={noBubbles ? "flex h-full items-center justify-center" : undefined}>
            <DemoLimitNotice kind={limit} dailyLimit={dailyLimit} />
          </div>
        ) : null}

        {notice && !limit ? (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className={`mx-auto max-w-md rounded-xl border px-4 py-2.5 text-center text-sm animate-fade-up ${
              notice.tone === "error"
                ? "border-danger/30 bg-danger/10 text-danger"
                : "border-line-strong bg-accent-soft text-muted"
            }`}
          >
            {notice.text}
          </div>
        ) : null}
      </div>

      {/* Composer */}
      <form onSubmit={onSubmit} className="border-t border-line p-3 sm:p-4">
        <div className="flex items-end gap-2 rounded-2xl border border-line-strong bg-canvas/70 p-2 pl-4 transition focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15">
          <textarea
            ref={textarea}
            aria-label="Escribe tu pregunta"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            maxLength={MAX_TEXT}
            rows={1}
            placeholder={
              limit === "global"
                ? "La demo vuelve mañana"
                : outOfQuestions
                  ? "Se acabaron tus preguntas de hoy"
                  : hasApiKey
                    ? "Escribe tu pregunta…"
                    : "La demo no está disponible"
            }
            disabled={!hasApiKey || outOfQuestions}
            className="max-h-40 min-h-[2.25rem] flex-1 resize-none bg-transparent py-2 text-sm text-fg outline-none [field-sizing:content] placeholder:text-faint disabled:cursor-not-allowed"
          />
          <button
            type="submit"
            disabled={locked || !input.trim()}
            aria-label="Enviar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-strong text-white transition hover:bg-accent active:scale-95 disabled:bg-white/5 disabled:text-faint"
          >
            <SendIcon />
          </button>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-faint">
          <span>
            Datos ficticios. No escribas datos personales ni de salud.{" "}
            <Link href="/terminos#demo" className="underline underline-offset-2 hover:text-accent">
              Cómo funciona la demo
            </Link>
          </span>
          <span className="font-mono">
            {isAdmin
              ? "sin límite"
              : remaining !== null
                ? `${remaining}/${dailyLimit} preguntas hoy`
                : `${dailyLimit} preguntas al día`}
          </span>
        </div>
      </form>
    </div>
  );
}
