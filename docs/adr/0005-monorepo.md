# ADR-0005 — Herramienta y estructura del monorepo

- **Estado:** aceptado (2026-12-10), decidido por el arquitecto (corregible)

## Opciones

1. **pnpm workspaces + Turborepo:** liviano y con soporte nativo de Vercel (salta los proyectos sin cambios y tiene remote cache gratis).
2. Nx: más potente pero más pesado, y su soporte de Python es por plugin.
3. Solo pnpm workspaces: sin caché ni orquestación de tareas.

## Decisión

**pnpm workspaces + Turborepo** para TypeScript, y **uv** para Python (`apps/worker/pyproject.toml`). Turborepo invoca las tareas de Python mediante scripts `package.json` delgados (`"test": "uv run pytest"`).

```
apps/mcp  apps/worker  packages/{analytics,db,schemas}  docs/
```

## Consecuencias

- Hay dos proyectos Vercel apuntando al mismo repo, con directorios raíz `apps/mcp` y `apps/worker`.
- TypeScript estricto, ESLint, Prettier y Vitest; Ruff, mypy y pytest en Python.
