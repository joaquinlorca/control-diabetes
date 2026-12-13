export default function Home() {
  return (
    <main>
      <h1>control-diabetes</h1>
      <p>
        Servidor MCP de solo lectura que conecta tus datos de CareLink con Claude. No hay panel ni
        chat aquí: se usa desde Claude.
      </p>
      <p>
        No recomienda dosis y no es un sistema de alertas. Para hipoglucemias usa las alarmas de tu
        bomba.
      </p>
      <p>
        <a href="/login">Iniciar sesión</a>
      </p>
    </main>
  );
}
