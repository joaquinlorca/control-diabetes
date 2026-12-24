"""Admin alerts through Resend (ADR-0018). Technical only, never clinical, no PHI."""

from __future__ import annotations

from datetime import datetime

import httpx

from worker.config import Settings
from worker.logs import log_event

RESEND_URL = "https://api.resend.com/emails"
# ⚠️ Not verified: without a verified domain, Resend only delivers to the
# account owner's address, with a small free quota. Enough for admin alerts.
SENDER = "Glico <onboarding@resend.dev>"

MESSAGES = {
    "needs_relogin": (
        "CareLink pidió un login nuevo",
        "CareLink rechazó la renovación del token de la cuenta {label}. El worker dejó de "
        "reintentar. Detén cualquier otro proceso que use esa cuenta, haz un login nuevo con "
        "apps/worker/scripts/login.py y vuelve a vincularla con apps/worker/scripts/link_account.py.",
    ),
    "consecutive_failures": (
        "Sync con 3 fallos seguidos",
        "La cuenta {label} lleva 3 sincronizaciones fallidas seguidas (último código: {code}). "
        "Revisa private.sync_runs y los logs del proyecto Vercel worker.",
    ),
    # Onboarding (ADR-0025): counts and account labels only, never usernames.
    "onboarding_queued": (
        "Solicitudes de onboarding en cola",
        "Hay {code} solicitudes de onboarding en cola en {label}. Corre apps/worker/scripts/pending.py, "
        "envía las solicitudes desde la app CareLink Connect con esa cuenta del pool y sigue "
        "docs/runbooks/onboarding.md (mark_sent.py, login.py y link_account.py --relogin-only).",
    ),
    "onboarding_waiting": (
        "Solicitudes de onboarding sin cupo",
        "Hay {code} solicitudes de onboarding esperando cupo en el {label} (ninguna cuenta activa tiene "
        "espacio). Crea una cuenta nueva del pool o sube la capacidad siguiendo docs/runbooks/onboarding.md "
        '(sección "Cuenta nueva del pool"). Se asignan solas en la siguiente pasada del worker.',
    ),
    "low_capacity": (
        "Poco cupo en el pool",
        "Quedan {code} cupos libres en el pool de cuentas Care Partner. Crea una cuenta nueva del pool "
        'siguiendo docs/runbooks/onboarding.md (sección "Cuenta nueva del pool").',
    ),
    "unmatched_patients": (
        "Pacientes sin solicitud en el pool",
        "En la última pasada de descubrimiento hubo {code} pacientes seguidos por cuentas del {label} que no "
        "coinciden con ninguna solicitud enviada ni con ningún vínculo activo. Puede ser una aprobación "
        "con un nombre de usuario distinto al que escribió la persona, o una solicitud ya expirada. "
        "Revísalo en la app CareLink Connect y deja de seguir a quien no corresponda.",
    ),
}


def render_alert(kind: str, label: str, code: str, now: datetime) -> tuple[str, str]:
    """Subject and body of an admin alert. Only the account label and a code or count go in."""
    subject, body = MESSAGES[kind]
    text = (
        body.format(label=label, code=code)
        + f"\n\nHora (UTC): {now:%Y-%m-%d %H:%M}.\n\n"
        + "Aviso técnico para el admin. No es un sistema de alertas clínicas."
    )
    return f"[Glico] {subject}", text


def send_admin_alert(
    settings: Settings, kind: str, label: str, code: str, now: datetime, http: httpx.Client | None = None
) -> bool:
    if not settings.resend_api_key or not settings.admin_email:
        log_event("alert_skipped", reason="not_configured", account=label)
        return False
    subject, text = render_alert(kind, label, code, now)
    client = http or httpx.Client(timeout=10)
    try:
        resp = client.post(
            RESEND_URL,
            headers={"Authorization": f"Bearer {settings.resend_api_key}"},
            json={
                "from": SENDER,
                "to": [settings.admin_email],
                "subject": subject,
                "text": text,
            },
        )
        ok = 200 <= resp.status_code < 300
        log_event("alert_sent" if ok else "alert_failed", account=label, status_code=resp.status_code, reason=kind)
        return ok
    except httpx.HTTPError:
        log_event("alert_failed", account=label, reason=kind, error_code="network")
        return False
    finally:
        if http is None:
            client.close()
