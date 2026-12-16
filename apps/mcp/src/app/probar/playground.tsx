"use client";

/**
 * Public MCP demo UI (ADR-0022). The conversation lives only in this tab's
 * memory: nothing is persisted. It renders the provider-neutral `view` and
 * sends the provider's native history back unchanged. Every tool call shows
 * its input and output. Data is synthetic, never a real account.
 */

import { useState, type FormEvent } from "react";
import type { PromptMeta, ToolMeta } from "@/lib/playground/meta";
import type { ViewItem, ViewPart } from "@/lib/playground/provider";

interface Props {
  provider: string;
  model: string;
  keyVar: string;
  hasApiKey: boolean;
  /** Admins have no daily limit and see the provider details. */
  isAdmin: boolean;
  tools: ToolMeta[];
  prompts: PromptMeta[];
}

const box = {
  border: "1px solid #8884",
  borderRadius: 6,
  padding: "6px 10px",
  margin: "6px 0",
} as const;
const pre = { whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 12, margin: 0 } as const;

function pretty(value: unknown): string {
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2);
}

export function Playground({ provider, model, keyVar, hasApiKey, isAdmin, tools, prompts }: Props) {
  const [messages, setMessages] = useState<unknown[]>([]);
  const [view, setView] = useState<ViewItem[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [promptName, setPromptName] = useState(prompts[0]?.name ?? "");
  const [promptArgs, setPromptArgs] = useState<Record<string, string>>({});
  const [remaining, setRemaining] = useState<number | null>(null);

  const confirmTools = new Set(tools.filter((t) => t.confirm).map((t) => t.name));
  const selectedPrompt = prompts.find((p) => p.name === promptName);
  const pendingIds = new Set(pending);
  const locked = !hasApiKey || busy || pending.length > 0;

  const errors: Record<string, string> = {
    missing_api_key: isAdmin ? `Falta ${keyVar} en este deploy.` : "La demo no está disponible.",
    not_configured: "La demo no está disponible en este momento.",
    limit_unavailable: "No se pudo verificar el límite de preguntas. Intenta más tarde.",
    limit_ip: "Usaste tus 10 preguntas de hoy. Vuelve mañana.",
    limit_global: "La demo alcanzó su límite de preguntas de hoy. Vuelve mañana.",
    bad_origin: "Petición inválida.",
    region:
      "La demo gratuita no está disponible en tu región (Unión Europea, EEE, Suiza o Reino Unido).",
    bad_request: "Petición inválida.",
    bad_args: "Argumentos del prompt inválidos.",
    unknown_prompt: "Prompt desconocido.",
    gemini_429: "El modelo está saturado (cuota del proveedor). Intenta más tarde.",
    gemini_503: "El modelo está con alta demanda (error temporal). Intenta de nuevo en un momento.",
    anthropic_429: "Anthropic: límite de uso alcanzado.",
  };

  async function post(path: string, body: unknown): Promise<Record<string, unknown> | null> {
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const code = String(data.error ?? res.status);
        setStatus(`Error: ${errors[code] ?? code}`);
        return null;
      }
      return data;
    } catch {
      setStatus("Error de red.");
      return null;
    }
  }

  async function turn(text: string | null, decisions: Record<string, "approve" | "reject"> = {}) {
    setBusy(true);
    setStatus("Pensando…");
    if (text) setView((v) => [...v, { role: "user", text }]);
    const data = await post("/probar/chat", { messages, text, decisions });
    setBusy(false);
    if (!data) return;
    setMessages(data.messages as unknown[]);
    setView(data.view as ViewItem[]);
    setPending((data.pending as string[]) ?? []);
    if (typeof data.remaining === "number") setRemaining(data.remaining);
    const stop = String(data.stop);
    setStatus(
      stop === "end_turn"
        ? "Listo."
        : stop === "awaiting_confirmation"
          ? "El modelo quiere guardar algo: confirma o rechaza."
          : `Turno detenido: ${stop}.`,
    );
  }

  function send(text: string) {
    if (!text.trim() || locked) return;
    setInput("");
    void turn(text);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(input);
  }

  async function applyPrompt() {
    if (!selectedPrompt || locked) return;
    setBusy(true);
    setStatus("Armando el prompt…");
    const data = await post("/probar/prompt", { name: promptName, args: promptArgs });
    setBusy(false);
    if (data && typeof data.text === "string") void turn(data.text);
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
    setStatus(null);
    setInput("");
  }

  function renderPart(p: ViewPart, key: string) {
    if (p.type === "text") {
      return (
        <p key={key} style={{ whiteSpace: "pre-wrap" }}>
          {p.text}
        </p>
      );
    }
    if (p.type === "thinking") {
      return (
        <details key={key} style={box}>
          <summary>Razonamiento (resumen)</summary>
          <pre style={pre}>{p.text}</pre>
        </details>
      );
    }
    return (
      <details key={key} style={box}>
        <summary>
          🔧 <code>{p.name}</code>
          {confirmTools.has(p.name) ? " · escritura" : ""}
          {p.result
            ? p.result.isError
              ? " · error"
              : " · ok"
            : pendingIds.has(p.id)
              ? " · esperando confirmación"
              : ""}
        </summary>
        <p style={{ margin: "6px 0 2px" }}>Input</p>
        <pre style={pre}>{pretty(p.input)}</pre>
        {p.result ? (
          <>
            <p style={{ margin: "6px 0 2px" }}>Output</p>
            <pre style={pre}>{pretty(p.result.content)}</pre>
          </>
        ) : null}
      </details>
    );
  }

  return (
    <main>
      <h1>Prueba el MCP de control-diabetes</h1>
      <p style={{ fontSize: 14 }}>
        Pregunta como lo harías en Claude y mira qué herramientas usa el modelo y qué devuelven. Es
        una demo con <strong>datos ficticios</strong> de una persona inventada con una MiniMed 780G:
        nunca se conecta a una cuenta real. No analiza tus datos ni recomienda dosis.
      </p>
      <p style={{ ...box, fontSize: 13 }}>
        Solo para mayores de 18 años. No escribas datos personales ni de salud: las preguntas se
        procesan con un modelo de un proveedor externo (
        {provider === "gemini" ? "Google Gemini, en su tier gratuito" : "Anthropic"}), que puede
        guardarlas, revisarlas con personas y usarlas para mejorar sus productos. No guardamos la
        conversación: se borra al cerrar o reiniciar.{" "}
        {isAdmin ? (
          <>
            Admin: sin límite · <code>{provider}</code> · <code>{model}</code>.
          </>
        ) : (
          <>
            Límite: 10 preguntas al día
            {remaining !== null ? ` (te quedan ${remaining})` : ""}.
          </>
        )}
      </p>
      {!hasApiKey ? (
        <p style={{ ...box, borderColor: "#c80" }}>
          {isAdmin ? (
            <>
              Falta <code>{keyVar}</code> en las variables de entorno de este deploy. Revisa{" "}
              <code>apps/mcp/README.md</code>.
            </>
          ) : (
            "La demo no está disponible en este momento."
          )}
        </p>
      ) : null}

      <section style={box}>
        <label htmlFor="prompt">Prompt MCP</label>{" "}
        <select
          id="prompt"
          value={promptName}
          onChange={(e) => {
            setPromptName(e.target.value);
            setPromptArgs({});
          }}
        >
          {prompts.map((p) => (
            <option key={p.name} value={p.name}>
              {p.title} ({p.name})
            </option>
          ))}
        </select>
        {selectedPrompt ? (
          <p style={{ fontSize: 13, margin: "4px 0" }}>{selectedPrompt.description}</p>
        ) : null}
        {selectedPrompt?.args.map((a) => (
          <div key={a.name} style={{ margin: "4px 0" }}>
            <label htmlFor={`arg-${a.name}`}>
              <code>{a.name}</code>
              {a.required ? " *" : ""} <small>{a.description}</small>
            </label>
            <br />
            {a.options ? (
              <select
                id={`arg-${a.name}`}
                value={promptArgs[a.name] ?? ""}
                onChange={(e) => setPromptArgs({ ...promptArgs, [a.name]: e.target.value })}
              >
                <option value="">(por defecto)</option>
                {a.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`arg-${a.name}`}
                value={promptArgs[a.name] ?? ""}
                onChange={(e) => setPromptArgs({ ...promptArgs, [a.name]: e.target.value })}
              />
            )}
          </div>
        ))}
        <button type="button" onClick={applyPrompt} disabled={locked}>
          Usar prompt
        </button>
      </section>

      <section>
        {view.map((item, i) =>
          item.role === "user" ? (
            <div key={i} style={{ ...box, background: "#8881" }}>
              <strong>Tú</strong>
              <p style={{ whiteSpace: "pre-wrap" }}>{item.text}</p>
            </div>
          ) : (
            <div key={i} style={box}>
              <strong>Modelo</strong>
              {item.parts.map((p, j) => renderPart(p, `${i}-${j}`))}
            </div>
          ),
        )}
      </section>

      {pending.length > 0 ? (
        <section style={{ ...box, borderColor: "#c80" }}>
          <p>El modelo quiere ejecutar una acción que guarda datos. Revisa el input arriba.</p>
          <button type="button" onClick={() => decide("approve")} disabled={busy}>
            Permitir
          </button>{" "}
          <button type="button" onClick={() => decide("reject")} disabled={busy}>
            Rechazar
          </button>
        </section>
      ) : null}

      {status ? <p style={{ fontSize: 13 }}>{status}</p> : null}

      <form onSubmit={onSubmit}>
        <textarea
          aria-label="Mensaje"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={3}
          style={{ width: "100%" }}
          disabled={locked}
        />
        <button type="submit" disabled={locked}>
          Enviar
        </button>{" "}
        <button type="button" onClick={reset} disabled={busy}>
          Reiniciar conversación
        </button>
      </form>
    </main>
  );
}
