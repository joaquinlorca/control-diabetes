#!/usr/bin/env bash
# Local mirror of .github/workflows/gitleaks.yml. Run before every push.
# Never prints secret values: gitleaks runs with --redact.
set -euo pipefail

GITLEAKS_VERSION="8.30.1"
cd "$(git rev-parse --show-toplevel)"

bad=$(git ls-files | grep -E '(^|/)\.secrets/|(^|/)logindata\.json$|(^|/)raw-[^/]*\.json$|(^|/)token_log\.jsonl$|\.env($|\.)|\.age$|\.dump$' | grep -v '\.env\.example$' || true)
if [ -n "$bad" ]; then
  echo "Archivos prohibidos en el repo:" >&2
  echo "$bad" >&2
  exit 1
fi

bin="${GITLEAKS_BIN:-}"
if [ -z "$bin" ]; then
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/control-diabetes/gitleaks-${GITLEAKS_VERSION}"
  bin="$cache/gitleaks"
  if [ ! -x "$bin" ]; then
    os=$(uname -s | tr '[:upper:]' '[:lower:]')
    arch=$(uname -m); [ "$arch" = "x86_64" ] && arch=x64
    tarball="gitleaks_${GITLEAKS_VERSION}_${os}_${arch}.tar.gz"
    base="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}"
    mkdir -p "$cache"
    ( cd "$cache"
      curl -sSfL -o "$tarball" "$base/$tarball"
      curl -sSfL -o checksums.txt "$base/gitleaks_${GITLEAKS_VERSION}_checksums.txt"
      grep " ${tarball}\$" checksums.txt | shasum -a 256 -c -
      tar -xzf "$tarball" gitleaks )
  fi
fi

"$bin" version
"$bin" git --redact --no-banner --exit-code 1 .
# Like CI (fresh checkout): scan tracked + staged files only, not build output
# such as .next/ or node_modules/.
tree=$(mktemp -d)
trap 'rm -rf "$tree"' EXIT
git ls-files -z --cached | while IFS= read -r -d '' f; do
  [ -f "$f" ] && { mkdir -p "$tree/$(dirname "$f")"; cp "$f" "$tree/$f"; }
done
"$bin" dir --redact --no-banner --exit-code 1 "$tree"
echo "OK: sin secretos ni rutas prohibidas."
