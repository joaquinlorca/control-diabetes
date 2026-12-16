import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PROMPTS, TOOLS } from "@cd/tools";
import { requireAdmin } from "@/lib/playground/admin";
import { providerConfig } from "@/lib/playground/handlers";
import { promptMeta, toolMeta } from "@/lib/playground/meta";
import { Playground } from "./playground";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Playground (admin)", robots: { index: false } };

/** Admin-only test tool (ADR-0022). Anyone else gets a 404. */
export default async function PlaygroundPage() {
  if (!(await requireAdmin())) notFound();
  const cfg = providerConfig();
  return (
    <Playground
      provider={cfg.name}
      model={cfg.model}
      keyVar={cfg.keyVar}
      hasApiKey={cfg.hasKey}
      tools={TOOLS.map(toolMeta)}
      prompts={PROMPTS.map(promptMeta)}
    />
  );
}
