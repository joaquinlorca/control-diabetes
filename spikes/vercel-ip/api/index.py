"""Spike: can a Vercel function reach CareLink EU without being blocked?

No credentials involved: unauthenticated calls should return 200 (public
config) or 401 (auth required). A 403/429 or an HTML WAF page would
suggest IP blocking.
"""
import json
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler

UA = "Dalvik/2.1.0 (Linux; U; Android 10; Nexus 5X Build/QQ3A.200805.001)"
CHECKS = [
    ("GET", "https://clcloud.minimed.eu/connect/carepartner/v13/discover/android/3.6"),
    ("GET", "https://carelink.minimed.eu/configs/v1/carepartner_auth0_ous_sso_config_v1.json"),
    ("GET", "https://carelink-login.minimed.eu/.well-known/openid-configuration"),
    ("GET", "https://carelink.minimed.eu/api/carepartner/v2/users/me"),
    ("POST", "https://clcloud.minimed.eu/connect/carepartner/v13/display/message"),
]


def probe(method, url):
    data = b"{}" if method == "POST" else None
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={"User-Agent": UA, "Accept": "application/json",
                                          "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            status, ctype, server, body = r.status, r.headers.get("content-type"), r.headers.get("server"), r.read(200)
    except urllib.error.HTTPError as e:
        status, ctype, server, body = e.code, e.headers.get("content-type"), e.headers.get("server"), e.read(200)
    except Exception as e:
        return {"url": url, "error": type(e).__name__}
    return {"method": method, "url": url, "status": status, "content_type": ctype, "server": server,
            "looks_like_html": body.lstrip().startswith(b"<")}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            ip = urllib.request.urlopen("https://api.ipify.org", timeout=10).read().decode()
        except Exception:
            ip = None
        out = {"egress_ip": ip, "results": [probe(m, u) for m, u in CHECKS]}
        body = json.dumps(out, indent=2).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(body)
