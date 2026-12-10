# control-diabetes

Servidor **MCP remoto** (solo lectura sobre la bomba) que conecta los datos de la
Medtronic MiniMed 780G (vía CareLink) con Claude, incluido Claude Duet para
observaciones proactivas.

> ⚠️ Proyecto personal y experimental. **No es un dispositivo médico, no recomienda
> dosis y no es un sistema de alertas.** Usa una API no oficial de Medtronic que
> puede dejar de funcionar en cualquier momento.

- Plan: [`docs/PLAN.md`](docs/PLAN.md)
- Arquitectura: [`docs/arquitectura.html`](docs/arquitectura.html)
- Decisiones: [`docs/adr/`](docs/adr/)

## Licencia

[AGPL-3.0](LICENSE). El cliente de CareLink se basa en
[ondrej1024/carelink-python-client](https://github.com/ondrej1024/carelink-python-client)
(AGPL-3.0).
