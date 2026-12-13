#!/usr/bin/env bash
# Run in YOUR terminal (never through an agent). Generates the worker secrets,
# stores them in the Vercel project "control-diabetes-worker" and keeps a local
# copy in ~/.control-diabetes (chmod 600) for the steps that need them again
# (Vault, link_account.py). Nothing is printed.
#
#   ./ops/setup-worker-secrets.sh <pooler-host>
#
# <pooler-host>: Supabase dashboard → Connect → "Transaction pooler", e.g.
#   aws-0-sa-east-1.pooler.supabase.com
set -euo pipefail

POOLER_HOST="${1:?usage: $0 <pooler-host>}"
REF="jhyevoxzpqtuudrqwwtv"
export VERCEL_ORG_ID="team_7UmF32lbPCtIIGTqO8kTYzbg"
export VERCEL_PROJECT_ID="prj_0lTOxAWn1z13EqSKY3yjmAPHmoy1"   # control-diabetes-worker
DIR="$HOME/.control-diabetes"
umask 077
mkdir -p "$DIR"

gen() { [ -s "$DIR/$1" ] || openssl rand -hex "$2" | tr -d '\n' > "$DIR/$1"; }
put() { npx -y vercel@latest env add "$1" production --sensitive --force --yes < "$2" >/dev/null; echo "  ✓ $1"; }

[ -s "$DIR/kek_v1.b64" ] || openssl rand -base64 32 | tr -d '\n' > "$DIR/kek_v1.b64"
gen sync_hmac 32
gen admin_hmac 32
gen worker_db_password 24
gen backup_db_password 24
printf 'postgresql://carelink_worker.%s:%s@%s:6543/postgres?sslmode=require' \
  "$REF" "$(cat "$DIR/worker_db_password")" "$POOLER_HOST" > "$DIR/database_url"

echo "Cargando variables en Vercel (control-diabetes-worker):"
put KEK_V1 "$DIR/kek_v1.b64"
printf 1 > "$DIR/kek_current_version"; put KEK_CURRENT_VERSION "$DIR/kek_current_version"
put SYNC_HMAC_SECRET "$DIR/sync_hmac"
put ADMIN_HMAC_SECRET "$DIR/admin_hmac"
put DATABASE_URL "$DIR/database_url"

cat <<MSG

Listo. Ahora, en Supabase → SQL Editor, corre estas 3 sentencias.
Cada valor se copia al portapapeles cuando aprietas Enter (no se muestra):
MSG
step() { read -r -p "$1 [Enter para copiar]"; printf '%s' "$2" | pbcopy; echo "  copiado: pégalo en el SQL Editor y ejecútalo."; }
step "1/3 contraseña de carelink_worker" "alter role carelink_worker with password '$(cat "$DIR/worker_db_password")';"
step "2/3 contraseña de backup_reader"   "alter role backup_reader with password '$(cat "$DIR/backup_db_password")';"
step "3/3 secreto HMAC del cron en Vault" "select vault.create_secret('$(cat "$DIR/sync_hmac")', 'sync_hmac_secret', 'pg_cron -> worker /sync');"
read -r -p "Cuando hayas ejecutado la 3/3, aprieta Enter para borrar el portapapeles."
printf '' | pbcopy
echo
echo "Copias locales en $DIR (chmod 600). Guarda kek_v1.b64 también en tu gestor de contraseñas:"
echo "sin la KEK no se pueden descifrar los tokens guardados."
