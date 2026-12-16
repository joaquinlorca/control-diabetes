"use client";

/**
 * Admin playground UI (ADR-0022). The conversation lives only in this tab's
 * memory: nothing is persisted. Every tool call shows its input and output.
 */

import { useState, type FormEvent } from "react";
import type { PromptMeta, ToolMeta } from "@/lib/playground/meta";

type Block = { type: string; [k: string]: unknown };
type Msg = { role: "user" | "assistant"; content: string | Block[] };

interface Props {
  hasApiKey: boolean;
  model: string;
  tools: ToolMeta[];
  prompts: PromptMeta[];
}

const ERRORS: Record<string, string> = {
  missing_api_key: "Falta ANTHROPIC_API_KEY en este deploy.",
  bad_request: "Petición inválida.",
  bad_args: "Argumentos del prompt inválidos.",
  unknown_prompt: "Prompt desconocido.",
};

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

function resultsById(messages: Msg[]): Map<string, Block> {
  const map = new Map<string, Block>();
  for (const m of messages) {
    if (m.role !== "user" || typeof m.content === "string") continue;
    for (const b of m.content) if (b.type === "tool_result") map.set(String(b.tool_use_id), b);
  }
  return map;
}

export function Playground({ hasApiKey, model, tools, prompts }: Props) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [promptName, setPromptName] = useState(prompts[0]?.name ?? "");
  const [promptArgs, setPromptArgs] = useState<Record<string, string>>({});

  const confirmTools = new Set(tools.filter((t) => t.confirm).map((t) => t.name));
  const results = resultsById(messages);
  const selectedPrompt = prompts.find((p) => p.name === promptName);

  async function post(path: string, body: unknown): Promise<Record<string, unknown> | null> {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const code = String(data.error ?? res.status);
      setStatus(`Error: ${ERRORS[code] ?? code}`);
      return null;
    }
    return data;
  }

  async function runTurn(history: Msg[], decisions: Record<string, "approve" | "reject"> = {}) {
    setBusy(true);
    setStatus("Pensando…");
    setMessages(history);
    try {
      const data = await post("/admin/playground/chat", { messages: history, decisions });
      if (!data) return;
      setMessages(data.messages as Msg[]);
      setPending((data.pending as string[]) ?? []);
      const stop = String(data.stop);
      setStatus(
        stop === "end_turn"
          ? `Listo (${String(data.model ?? model)}).`
          : stop === "awaiting_confirmation"
            ? "Claude quiere guardar algo: confirma o rechaza."
            : `Turno detenido: ${stop}.`,
      );
    } catch {
      setStatus("Error de red.");
    } finally {
      setBusy(false);
    }
  }

  function send(text: string) {
    if (!text.trim() || busy || pending.length > 0) return;
    void runTurn([...messages, { role: "user", content: text }]);
    setInput("");
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(input);
  }

  async function applyPrompt() {
    if (!selectedPrompt || busy) return;
    setBusy(true);
    setStatus("Armando el prompt…");
    const data = await post("/admin/playground/prompt", {
      name: promptName,
      args: promptArgs,
    }).catch(() => null);
    setBusy(false);
    if (data && typeof data.text === "string") send(data.text);
  }

  function decide(kind: "approve" | "reject") {
    const decisions = Object.fromEntries(pending.map((id) => [id, kind]));
    setPending([]);
    void runTurn(messages, decisions);
  }

  function reset() {
    setMessages([]);
    setPending([]);
    setStatus(null);
    setInput("");
  }

  function renderBlock(b: Block, key: string, pendingIds: Set<string>) {
    if (b.type === "text")
      return (
        <p key={key} style={{ whiteSpace: "pre-wrap" }}>
          {String(b.text)}
        </p>
      );
    if (b.type === "thinking") {
      const text = String(b.thinking ?? "");
      return text ? (
        <details key={key} style={box}>
          <summary>Razonamiento (resumen)</summary>
          <pre style={pre}>{text}</pre>
        </details>
      ) : null;
    }
    if (b.type === "tool_use") {
      const id = String(b.id);
      const result = results.get(id);
      const name = String(b.name);
      return (
        <details key={key} style={box}>
          <summary>
            🔧 <code>{name}</code>
            {confirmTools.has(name) ? " · escritura" : ""}
            {result
              ? result.is_error
                ? " · error"
                : " · ok"
              : pendingIds.has(id)
                ? " · esperando confirmación"
                : ""}
          </summary>
          <p style={{ margin: "6px 0 2px" }}>Input</p>
          <pre style={pre}>{pretty(b.input)}</pre>
          {result ? (
            <>
              <p style={{ margin: "6px 0 2px" }}>Output</p>
              <pre style={pre}>{pretty(result.content)}</pre>
            </>
          ) : null}
        </details>
      );
    }
    if (b.type === "tool_result") return null; // shown inside its tool_use
    return (
      <p key={key} style={{ fontSize: 12, opacity: 0.7 }}>
        [{b.type}]
      </p>
    );
  }

  const pendingIds = new Set(pending);

  return (
    <main>
      <h1>Playground del MCP (admin)</h1>
      <p style={{ fontSize: 14 }}>
        Herramienta de desarrollo (ADR-0022): simula a Claude usando las tools y prompts de este
        deploy con <strong>datos sintéticos</strong> (nunca una cuenta real). No se guarda nada.
        Modelo: <code>{model}</code>.
      </p>
      {!hasApiKey ? (
        <p style={{ ...box, borderColor: "#c80" }}>
          Falta <code>ANTHROPIC_API_KEY</code> en las variables de entorno de este deploy. El chat
          no está disponible; revisa <code>apps/mcp/README.md</code>.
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
        <button
          type="button"
          onClick={applyPrompt}
          disabled={!hasApiKey || busy || pending.length > 0}
        >
          Usar prompt
        </button>
      </section>

      <section>
        {messages.map((m, i) => {
          if (typeof m.content === "string") {
            return (
              <div key={i} style={{ ...box, background: "#8881" }}>
                <strong>Tú</strong>
                <p style={{ whiteSpace: "pre-wrap" }}>{m.content}</p>
              </div>
            );
          }
          if (m.role === "user") return null; // tool results, shown with their call
          return (
            <div key={i} style={box}>
              <strong>Claude</strong>
              {m.content.map((b, j) => renderBlock(b, `${i}-${j}`, pendingIds))}
            </div>
          );
        })}
      </section>

      {pending.length > 0 ? (
        <section style={{ ...box, borderColor: "#c80" }}>
          <p>Claude quiere ejecutar una acción que guarda datos. Revisa el input arriba.</p>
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
          disabled={!hasApiKey || busy || pending.length > 0}
        />
        <button type="submit" disabled={!hasApiKey || busy || pending.length > 0}>
          Enviar
        </button>{" "}
        <button type="button" onClick={reset} disabled={busy}>
          Reiniciar conversación
        </button>
      </form>
    </main>
  );
}
