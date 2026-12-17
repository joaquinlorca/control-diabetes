import type { Metadata } from "next";
import { DemoSection } from "@/components/demo-section";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Pruébalo · control-diabetes",
  description: "Chat de simulación con datos falsos: mira cómo responde el conector en Claude.",
};

/** Public demo over synthetic data (ADR-0022): limited per IP, admins have no limit. */
export default function DemoPage() {
  return (
    <>
      <SiteHeader />
      <main className="relative overflow-hidden">
        <div className="bg-grid pointer-events-none absolute inset-0 -z-10" />
        <DemoSection />
      </main>
      <SiteFooter />
    </>
  );
}
