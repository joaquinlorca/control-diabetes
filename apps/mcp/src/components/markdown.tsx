/**
 * Minimal Markdown for the demo answers: paragraphs, headings, lists, simple
 * tables, **bold**, *italic* and `code`. It builds React elements (never raw
 * HTML) and ignores links and images, so model output cannot inject markup.
 */

import { Fragment, type ReactNode } from "react";

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;

export function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if (
      (part.startsWith("**") && part.endsWith("**")) ||
      (part.startsWith("__") && part.endsWith("__"))
    )
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    if ((part.startsWith("*") || part.startsWith("_")) && part.length > 2)
      return <em key={i}>{part.slice(1, -1)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "table"; rows: string[][] };

const UL = /^\s*[-*•]\s+(.*)$/;
const OL = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
const TABLE = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

export function parseBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  const last = () => blocks[blocks.length - 1];
  for (const raw of md.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      blocks.push({ kind: "p", lines: [] });
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(HEADING))) blocks.push({ kind: "h", text: m[1] ?? "" });
    else if (TABLE.test(line)) {
      if (TABLE_RULE.test(line)) continue;
      const cells = line
        .trim()
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      const b = last();
      if (b?.kind === "table") b.rows.push(cells);
      else blocks.push({ kind: "table", rows: [cells] });
    } else if ((m = line.match(UL)) || (m = line.match(OL))) {
      const kind = UL.test(line) ? "ul" : "ol";
      const b = last();
      const item = m[1] ?? "";
      if (b?.kind === kind) b.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else {
      const b = last();
      if (b?.kind === "p") b.lines.push(line.trim());
      else if ((b?.kind === "ul" || b?.kind === "ol") && /^\s{2,}/.test(raw))
        b.items.push(`${b.items.pop() ?? ""} ${line.trim()}`);
      else blocks.push({ kind: "p", lines: [line.trim()] });
    }
  }
  return blocks.filter((b) => b.kind !== "p" || b.lines.length > 0);
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-chat">
      {parseBlocks(text).map((b, i) => {
        switch (b.kind) {
          case "h":
            return (
              <p key={i} className="font-semibold text-fg">
                {inline(b.text)}
              </p>
            );
          case "ul":
          case "ol": {
            const List = b.kind;
            return (
              <List key={i}>
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it)}</li>
                ))}
              </List>
            );
          }
          case "table":
            return (
              <div key={i} className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      {(b.rows[0] ?? []).map((c, j) => (
                        <th key={j}>{inline(c)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.slice(1).map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k}>{inline(c)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return (
              <p key={i}>
                {b.lines.map((l, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <br /> : null}
                    {inline(l)}
                  </Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
