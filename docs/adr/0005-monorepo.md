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

## Actualización (2026-12-13, Etapa 1)

- `apps/worker` **no** tiene `package.json`. Si lo tiene, Vercel detecta el proyecto como JavaScript, corre `pnpm install` y no instala las dependencias de Python: el despliegue queda sin `httpx`, `fastapi`, etc. (verificado en el primer despliegue).
- Las tareas de Python (ruff, mypy, pytest) corren directamente con `uv` en su propio job de CI, fuera de Turborepo.
- Como la raíz tiene `package.json` y `turbo.json`, Vercel detecta Turborepo e igual corre `pnpm install` en el proyecto `worker`. Por eso el proyecto Vercel `control-diabetes-worker` tiene fijados:
  - Install Command: `UV_PROJECT_ENVIRONMENT=.vercel/python/.venv uv sync --locked --no-dev`;
  - Build Command: `true`.
  ⚠️ La ruta `.vercel/python/.venv` es la que usa hoy el builder de Python de Vercel (vista en los logs de build). No está documentada y podría cambiar.
- Los despliegues por CLI suben solo lo que indica `.vercelignore`: nunca `spikes/`, `.secrets/`, `docs/` ni las cachés locales.
