# Glico

Servidor **MCP remoto** (solo lectura sobre la bomba) que conecta los datos de la
Medtronic MiniMed 780G (vía CareLink) con Claude, incluido Claude Duet para
observaciones proactivas.

> ⚠️ Proyecto personal y experimental. **No es un dispositivo médico, no recomienda
> dosis y no es un sistema de alertas.** Usa una API no oficial de Medtronic que
> puede dejar de funcionar en cualquier momento.

- Plan: [`docs/PLAN.md`](docs/PLAN.md)
- Decisiones: [`docs/adr/`](docs/adr/)

## Arquitectura

```mermaid
flowchart TB
  claude["Claude web / app<br/>preguntas, gráficos, foto del plato"]
  duet["Claude Duet<br/>revisiones periódicas y rutinas"]

  mcp["<b>Vercel · proyecto mcp</b> (apps/mcp, Next.js)<br/>/api/mcp: tools de lectura + anotaciones<br/>landing, /probar (demo sintética), login y consentimiento OAuth<br/>packages/tools · analytics · schemas"]

  subgraph supa["Supabase"]
    direction LR
    pub["public.* con RLS<br/>glucosa, insulina, bomba,<br/>resúmenes, anotaciones"]
    priv["private.* no expuesto<br/>credenciales CareLink cifradas"]
    cron["pg_cron + pg_net<br/>sync y retención"]
  end

  worker["<b>Vercel · proyecto worker</b> (apps/worker, Python)<br/>cliente CareLink vendorizado · normaliza a filas<br/>cifra los tokens con la KEK"]

  carelink["CareLink (Medtronic)<br/>solo lectura"]

  claude & duet -- "MCP · OAuth 2.1 (Supabase Auth)" --> mcp
  mcp -- "JWT del usuario → RLS" --> pub
  cron -- "/sync firmado con HMAC" --> worker
  worker -- "rol carelink_worker" --> pub & priv
  worker -- "HTTPS · cuenta Care Partner" --> carelink

  classDef secret stroke-dasharray: 5 5,stroke:#d97706,stroke-width:2px
  class priv,worker secret
```

Las cajas con borde punteado son las únicas zonas con secretos: la KEK vive solo en el proyecto `worker` (ADR-0010). El MCP nunca tiene la KEK ni la conexión del worker. Los detalles están en [`docs/PLAN.md`](docs/PLAN.md) y en los [ADR](docs/adr/).

## Licencia

[AGPL-3.0](LICENSE). El cliente de CareLink se basa en
[ondrej1024/carelink-python-client](https://github.com/ondrej1024/carelink-python-client)
(AGPL-3.0).
