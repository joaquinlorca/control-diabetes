# /// script
# requires-python = ">=3.11"
# dependencies = ["requests"]
# ///
"""CareLink login via Auth0 in YOUR normal browser + paste of the redirect URL.

Run it in YOUR terminal (never through an agent): it asks for a pasted URL
containing a one-time code. Your password goes only to Medtronic's page.
The resulting tokens are saved to .secrets/logindata.json (chmod 600).

    uv run login.py            # with PKCE (default)
    uv run login.py --no-pkce  # if Auth0 rejects PKCE
"""

from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import secrets
import sys
import webbrowser
from urllib.parse import parse_qs, urlencode, urlparse

import requests
from common import DISCOVERY_URL, TOKEN_FILE, log_token_event, safe_token_summary, write_private_json


def sso_config(country: str) -> tuple[dict, str]:
    disc = requests.get(DISCOVERY_URL, timeout=20).json()
    region = next(c[country]["region"] for c in disc["supportedCountries"] if country in c)
    cp = next(c for c in disc["CP"] if c["region"] == region)
    cfg = requests.get(cp[cp["UseSSOConfiguration"]], timeout=20).json()
    base = f"https://{cfg['server']['hostname']}:{cfg['server']['port']}/{cfg['server']['prefix']}".rstrip("/")
    return cfg, base


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--country", default="CL")
    ap.add_argument("--no-pkce", action="store_true")
    args = ap.parse_args()

    cfg, base = sso_config(args.country.upper())
    client = cfg["client"]
    state = secrets.token_urlsafe(16)
    params = {
        "client_id": client["client_id"],
        "response_type": "code",
        "scope": client["scope"],
        "redirect_uri": client["redirect_uri"],
        "audience": client["audience"],
        "state": state,
    }
    verifier = None
    if not args.no_pkce:
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        params |= {"code_challenge": challenge, "code_challenge_method": "S256"}

    url = base + cfg["system_endpoints"]["authorization_endpoint_path"] + "?" + urlencode(params)
    print(f"""
1) Se abrirá la página oficial de login de Medtronic en tu navegador.
   ANTES de iniciar sesión: abre DevTools (Cmd+Opt+I) → pestaña Network →
   marca "Preserve log" y escribe "sso?code" en el filtro.
2) Inicia sesión con la cuenta a probar y resuelve el captcha
   (si el de imágenes no termina, usa el de audio).
3) El navegador intentará abrir "{client["redirect_uri"]}?code=...".
   No pasará nada visible: es normal. En Network aparecerá esa petición
   (en rojo o como "canceled"). Clic derecho → Copy → Copy URL.
   Si no aparece, busca la petición a "/authorize/resume" y copia el
   header "location" de la respuesta.
4) Pega la URL aquí (no se mostrará). Tienes ~1 minuto: el código expira rápido.

Si el navegador no se abre, copia esta URL:
{url}
""")
    webbrowser.open(url)
    pasted = getpass.getpass("URL de redirect (oculta): ").strip()
    qs = parse_qs(urlparse(pasted).query)
    code = (qs.get("code") or [None])[0]
    if not code:
        print("No encontré ?code= en lo pegado.", file=sys.stderr)
        return 1
    if (qs.get("state") or [None])[0] != state:
        print("El 'state' no coincide: no uses esta URL (posible URL de otro intento).", file=sys.stderr)
        return 1

    data = {
        "grant_type": "authorization_code",
        "client_id": client["client_id"],
        "code": code,
        "redirect_uri": client["redirect_uri"],
    }
    if verifier:
        data["code_verifier"] = verifier
    resp = requests.post(base + cfg["system_endpoints"]["token_endpoint_path"], data=data, timeout=20)
    if resp.status_code != 200:
        # Error bodies from Auth0 contain no tokens; show only the error code.
        try:
            err = resp.json().get("error")
        except Exception:  # noqa: BLE001 - non-JSON error body
            err = "?"
        print(f"Intercambio de código falló: HTTP {resp.status_code} ({err}).", file=sys.stderr)
        if verifier:
            print("Prueba de nuevo con --no-pkce.", file=sys.stderr)
        return 1

    tok = resp.json()
    token_data = {
        "access_token": tok["access_token"],
        "refresh_token": tok.get("refresh_token", ""),
        "scope": tok.get("scope", client["scope"]),
        "client_id": client["client_id"],
    }
    write_private_json(TOKEN_FILE, token_data)
    log_token_event("login", token_data, pkce=bool(verifier))
    s = safe_token_summary(token_data)
    print(f"\nOK. Tokens guardados en {TOKEN_FILE} (600).")
    print(
        f"access_token TTL: {s['access_token_ttl_s']} s · "
        f"refresh token: {s['has_refresh_token']} · país: {s['country']}"
    )
    print("Ahora puedes avisarle a Claude para que corra probe.py.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
