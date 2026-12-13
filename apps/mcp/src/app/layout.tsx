import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "control-diabetes",
  description: "Conector MCP de solo lectura para datos de CareLink.",
  robots: { index: false, follow: false },
};

const style = {
  fontFamily: "system-ui, sans-serif",
  maxWidth: 640,
  margin: "0 auto",
  padding: "32px 16px",
  lineHeight: 1.5,
} as const;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body style={style}>{children}</body>
    </html>
  );
}
