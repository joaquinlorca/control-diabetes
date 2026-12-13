#!/usr/bin/env bash
# Regenerate committed artifacts from the LOCAL database (supabase start + db reset).
# CI runs this and fails if the result differs from what is committed.
set -euo pipefail
cd "$(dirname "$0")/.."
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
supabase gen types typescript --local --schema public > src/database.types.ts
psql "$DB_URL" -Atqf scripts/columns.sql | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin), indent=2))' > generated/columns.json
