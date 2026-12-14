import { headers } from "next/headers";

export default async function Home() {
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
  return (
    <main>
      <h1>control-diabetes</h1>
      <p>
        Servidor MCP de solo lectura que conecta tus datos de CareLink con Claude. No hay panel ni
        chat aquí: se usa desde Claude.
      </p>
      <h2>Cómo conectarlo</h2>
      <ol>
        <li>En Claude, abre Configuración → Conectores → Agregar conector personalizado.</li>
        <li>
          Pega esta URL: <code>{origin}/api/mcp</code>
        </li>
        <li>Entra con tu correo, acepta el consentimiento y autoriza a Claude.</li>
      </ol>
      <p>El plan Free de Claude permite un solo conector personalizado.</p>
      <p>
        No recomienda dosis y no es un sistema de alertas. Para hipoglucemias usa las alarmas de tu
        bomba.
      </p>
      <p>
        <a href="/login">Iniciar sesión</a> · <a href="/conexiones">Conexiones activas</a> ·{" "}
        <a href="/cuenta">Mi cuenta</a>
      </p>
    </main>
  );
}
