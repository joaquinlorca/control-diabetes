"""Push the Spanish Supabase Auth email templates and password settings to a project.

Usage (token from https://supabase.com/dashboard/account/tokens, never committed):

    SUPABASE_ACCESS_TOKEN=... python3 packages/db/scripts/push_auth_emails.py \
        --project jhyevoxzpqtuudrqwwtv [--templates confirmation,recovery] [--enable-signup]

Without --templates it pushes every template in packages/db/supabase/templates.
Subjects come from packages/db/supabase/config.toml, so local and production match.
See docs/runbooks/auth-emails.md.
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import tomllib
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1] / "supabase"
TEMPLATES = ["confirmation", "recovery", "magic_link", "email_change", "invite", "reauthentication"]


def build_payload(names: list[str], enable_signup: bool) -> dict[str, object]:
    config = tomllib.loads((ROOT / "config.toml").read_text())
    tpl_cfg = config["auth"]["email"]["template"]
    payload: dict[str, object] = {
        "password_min_length": config["auth"]["minimum_password_length"],
        "mailer_autoconfirm": not config["auth"]["email"]["enable_confirmations"],
    }
    for name in names:
        payload[f"mailer_subjects_{name}"] = tpl_cfg[name]["subject"]
        payload[f"mailer_templates_{name}_content"] = (ROOT / "templates" / f"{name}.html").read_text()
    if enable_signup:
        payload["disable_signup"] = False
    return payload


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project", required=True)
    parser.add_argument("--templates", default=",".join(TEMPLATES))
    parser.add_argument("--enable-signup", action="store_true")
    parser.add_argument("--add-redirect", action="append", default=[])
    args = parser.parse_args()
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    if not token:
        print("SUPABASE_ACCESS_TOKEN is missing", file=sys.stderr)
        return 2
    names = [n for n in args.templates.split(",") if n]
    unknown = set(names) - set(TEMPLATES)
    if unknown:
        print(f"unknown templates: {sorted(unknown)}", file=sys.stderr)
        return 2
    url = f"https://api.supabase.com/v1/projects/{args.project}/config/auth"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    payload = build_payload(names, args.enable_signup)
    if args.add_redirect:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers)) as res:
            current = json.load(res).get("uri_allow_list") or ""
        allow = [u for u in current.split(",") if u]
        allow += [u for u in args.add_redirect if u not in allow]
        payload["uri_allow_list"] = ",".join(allow)
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers, method="PATCH")
    try:
        with urllib.request.urlopen(req) as res:  # noqa: S310 - fixed https URL
            status = res.status
    except urllib.error.HTTPError as err:
        print(f"PATCH {err.code}: {err.read().decode()[:500]}", file=sys.stderr)
        return 1
    print(f"PATCH {status}: " + ", ".join(sorted(k for k in payload if not k.endswith("_content"))))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
