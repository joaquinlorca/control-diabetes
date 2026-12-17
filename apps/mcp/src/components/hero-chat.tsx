"use client";

/**
 * Animated, scripted chat for the landing hero: someone types a question, sends
 * it, and the assistant answers. Illustrative only (fictitious numbers); no
 * request leaves the browser.
 */

import { useEffect, useRef, useState } from "react";
import { LogoMark } from "./logo";

interface Metric {
  label: string;
  value: string;
  /** 0-100, drawn as a bar. */
  bar: number;
}

interface Script {
  question: string;
  answer: string;
  metrics: Metric[];
}

const SCRIPTS: Script[] = [
  {
    question: "¿Cómo estuvo mi glucosa esta semana?",
    answer:
      "Bien encaminada. Pasaste el 74 % del tiempo en rango (70–180), 3 puntos más que la semana anterior. Tuviste 2 bajas, ambas de madrugada. ¿Quieres que lo anote como pregunta para tu próxima consulta?",
    metrics: [
      { label: "En rango", value: "74 %", bar: 74 },
      { label: "Bajo 70", value: "2 %", bar: 2 },
      { label: "GMI", value: "6,8 %", bar: 55 },
    ],
  },
  {
    question: "¿Por qué subo tanto después de almorzar?",
    answer:
      "En los últimos 14 días, después del almuerzo llegaste en promedio a 205 mg/dL y volviste al rango en unas 2 h 40 min. Pasa sobre todo los días con más de 60 g de carbohidratos. Es un buen tema para revisar con tu equipo médico.",
    metrics: [
      { label: "Pico medio", value: "205", bar: 68 },
      { label: "Vuelta al rango", value: "2 h 40", bar: 45 },
      { label: "Días revisados", value: "14", bar: 100 },
    ],
  },
  {
    question: "Prepárame un resumen para mi endocrinóloga",
    answer:
      "Listo: en 30 días tu tiempo en rango fue 72 %, SmartGuard estuvo activo el 96 % del tiempo y las bajas se concentran entre 3 y 5 AM. Te dejé 3 preguntas para la consulta sobre las madrugadas.",
    metrics: [
      { label: "En rango", value: "72 %", bar: 72 },
      { label: "SmartGuard", value: "96 %", bar: 96 },
      { label: "Preguntas", value: "3", bar: 30 },
    ],
  },
];

/** Script by position (the list is a non-empty constant). */
const scriptAt = (i: number) => SCRIPTS[i % SCRIPTS.length] as Script;

type Phase = "typing" | "sent" | "thinking" | "answering" | "done";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function HeroChat() {
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<Phase>("typing");
  const [words, setWords] = useState(0);
  const [visible, setVisible] = useState(true);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      const s = scriptAt(0);
      setDraft("");
      setPhase("done");
      setWords(s.answer.split(" ").length);
      return;
    }
    async function run() {
      let i = 0;
      while (alive.current) {
        const s = scriptAt(i);
        setIndex(i % SCRIPTS.length);
        setVisible(true);
        setPhase("typing");
        setWords(0);
        setDraft("");
        await wait(700);
        for (let c = 1; c <= s.question.length && alive.current; c++) {
          setDraft(s.question.slice(0, c));
          await wait(28 + Math.random() * 55);
        }
        await wait(450);
        if (!alive.current) return;
        setPhase("sent");
        setDraft("");
        await wait(500);
        setPhase("thinking");
        await wait(1600);
        if (!alive.current) return;
        setPhase("answering");
        const total = s.answer.split(" ").length;
        for (let w = 1; w <= total && alive.current; w++) {
          setWords(w);
          await wait(40 + Math.random() * 50);
        }
        setPhase("done");
        await wait(4200);
        setVisible(false);
        await wait(500);
        i++;
      }
    }
    void run();
    return () => {
      alive.current = false;
    };
  }, []);

  const s = scriptAt(index);
  const shownAnswer = s.answer.split(" ").slice(0, words).join(" ");
  const asked = phase !== "typing";
  const answering = phase === "answering" || phase === "done";

  return (
    <div className="relative" aria-label="Ejemplo animado de una conversación" role="img">
      <div className="pointer-events-none absolute -inset-10 -z-10 rounded-[3rem] bg-accent-deep/30 blur-3xl" />
      <div className="glow overflow-hidden rounded-3xl border border-line-strong bg-surface/90 backdrop-blur-xl">
        {/* Window chrome */}
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] text-faint">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
            </span>
            control-diabetes conectado
          </div>
        </div>

        {/* Conversation */}
        <div
          className={`flex h-[23rem] flex-col justify-end gap-4 px-5 py-5 transition-opacity duration-500 sm:h-[25rem] ${visible ? "opacity-100" : "opacity-0"}`}
          aria-hidden="true"
        >
          {asked ? (
            <div className="flex justify-end animate-fade-up">
              <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent-strong px-4 py-2.5 text-sm text-white shadow-lg shadow-accent-deep/30">
                {s.question}
              </div>
            </div>
          ) : null}

          {phase === "thinking" ? (
            <div className="flex items-center gap-3 animate-fade-up">
              <Avatar />
              <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-line bg-raised px-4 py-3">
                <Dots />
                <span className="text-xs text-faint">Revisando tus datos…</span>
              </div>
            </div>
          ) : null}

          {answering ? (
            <div className="flex gap-3 animate-fade-up">
              <Avatar />
              <div className="min-w-0 flex-1 space-y-3">
                <div className="rounded-2xl rounded-tl-md border border-line bg-raised px-4 py-3 text-sm leading-relaxed text-fg/90">
                  {shownAnswer}
                  {phase === "answering" ? (
                    <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-blink bg-accent" />
                  ) : null}
                </div>
                <div
                  className={`grid grid-cols-3 gap-2 transition-all duration-700 ${phase === "done" ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"}`}
                >
                  {s.metrics.map((m) => (
                    <div key={m.label} className="rounded-xl border border-line bg-canvas/60 p-2.5">
                      <div className="text-[10px] uppercase tracking-wider text-faint">
                        {m.label}
                      </div>
                      <div className="mt-0.5 font-mono text-base font-medium text-fg">
                        {m.value}
                      </div>
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/5">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-accent-deep to-accent transition-[width] duration-1000 ease-out"
                          style={{ width: phase === "done" ? `${m.bar}%` : "0%" }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Composer */}
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2 rounded-2xl border border-line-strong bg-canvas/70 py-2 pl-4 pr-2">
            <div className="min-h-[1.25rem] flex-1 truncate text-sm" aria-hidden="true">
              {draft ? (
                <span className="text-fg">{draft}</span>
              ) : (
                <span className="text-faint">Pregunta por tu glucosa…</span>
              )}
              {phase === "typing" ? (
                <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-blink bg-accent" />
              ) : null}
            </div>
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-xl transition-all duration-300 ${
                draft ? "bg-accent-strong text-white" : "bg-white/5 text-faint"
              } ${phase === "sent" ? "scale-90 animate-pulse-ring" : ""}`}
            >
              <SendIcon />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Avatar() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-canvas">
      <LogoMark className="h-4.5 w-4.5" />
    </div>
  );
}

export function Dots() {
  return (
    <span className="flex items-center gap-1" aria-hidden="true">
      {[0, 150, 300].map((d) => (
        <span
          key={d}
          className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent"
          style={{ animationDelay: `${d}ms` }}
        />
      ))}
    </span>
  );
}

export function SendIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" aria-hidden="true">
      <path
        d="M10 16V4m0 0-5 5m5-5 5 5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
