"""Admin alerts through Resend (ADR-0018). Technical only, never clinical, no PHI."""

from __future__ import annotations

from datetime import datetime

import httpx

from worker.config import Settings
from worker.logs import log_event

RESEND_URL = "https://api.resend.com/emails"
# ⚠️ Not verified: without a verified domain, Resend only delivers to the
# account owner's address, with a small free quota. Enough for admin alerts.
SENDER = "control-diabetes <onboarding@resend.dev>"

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
}


def send_admin_alert(
    settings: Settings, kind: str, label: str, code: str, now: datetime, http: httpx.Client | None = None
) -> bool:
    if not settings.resend_api_key or not settings.admin_email:
        log_event("alert_skipped", reason="not_configured", account=label)
        return False
    subject, body = MESSAGES[kind]
    text = (
        body.format(label=label, code=code)
        + f"\n\nHora (UTC): {now:%Y-%m-%d %H:%M}.\n\n"
        + "Aviso técnico para el admin. No es un sistema de alertas clínicas."
    )
    client = http or httpx.Client(timeout=10)
    try:
        resp = client.post(
            RESEND_URL,
            headers={"Authorization": f"Bearer {settings.resend_api_key}"},
            json={
                "from": SENDER,
                "to": [settings.admin_email],
                "subject": f"[control-diabetes] {subject}",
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
