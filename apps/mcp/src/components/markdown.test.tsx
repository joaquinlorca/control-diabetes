import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown, parseBlocks } from "./markdown";

describe("demo answer markdown", () => {
  it("parses paragraphs, headings, lists and tables", () => {
    const md = [
      "## Resumen",
      "Tiempo en rango **72 %**.",
      "Segunda línea.",
      "",
      "- uno",
      "- dos",
      "  sigue dos",
      "1. a",
      "2) b",
      "",
      "| Métrica | Valor |",
      "|---|---:|",
      "| GMI | 6,8 % |",
    ].join("\n");
    expect(parseBlocks(md)).toEqual([
      { kind: "h", text: "Resumen" },
      { kind: "p", lines: ["Tiempo en rango **72 %**.", "Segunda línea."] },
      { kind: "ul", items: ["uno", "dos sigue dos"] },
      { kind: "ol", items: ["a", "b"] },
      {
        kind: "table",
        rows: [
          ["Métrica", "Valor"],
          ["GMI", "6,8 %"],
        ],
      },
    ]);
  });

  it("renders inline styles as elements", () => {
    const html = renderToStaticMarkup(<Markdown text={"**alto** y *bajo* con `code`"} />);
    expect(html).toContain("<strong>alto</strong>");
    expect(html).toContain("<em>bajo</em>");
    expect(html).toContain("<code>code</code>");
  });

  it("never turns model output into markup, links or images", () => {
    const html = renderToStaticMarkup(
      <Markdown
        text={
          '<img src=x onerror="alert(1)"> [clic](javascript:alert(1)) ![x](https://e.test/x.png)'
        }
      />,
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a");
    expect(html).toContain("&lt;img");
  });
});
