import type { Metadata } from "next";
import { PROMPTS, TOOLS } from "@cd/tools";
import { requireAdmin } from "@/lib/playground/admin";
import { providerConfig } from "@/lib/playground/handlers";
import { promptMeta, toolMeta } from "@/lib/playground/meta";
import { Playground } from "./playground";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Prueba el MCP · control-diabetes",
  description: "Demo con datos ficticios: mira cómo un modelo usa las herramientas del MCP.",
};

/** Public demo over synthetic data (ADR-0022): limited per IP, admins have no limit. */
export default async function DemoPage() {
  const admin = (await requireAdmin()) !== null;
  const cfg = providerConfig();
  return (
    <Playground
      provider={cfg.name}
      model={cfg.model}
      keyVar={cfg.keyVar}
      hasApiKey={cfg.hasKey}
      isAdmin={admin}
      tools={TOOLS.map(toolMeta)}
      prompts={PROMPTS.map(promptMeta)}
    />
  );
}
