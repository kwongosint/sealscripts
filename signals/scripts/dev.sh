#!/usr/bin/env bash
# Local development.
#   scripts/dev.sh            run PocketBase on http://127.0.0.1:8090 (API + admin at /_/ + built app)
#   scripts/dev.sh reset      wipe pb_data, migrate, seed fake data, create a dev superuser
# Run the web app with hot reload in a second terminal: cd web && npm run dev  (→ http://localhost:5173)
set -euo pipefail
cd "$(dirname "$0")/.."

[ -x pocketbase/pocketbase ] || scripts/get-pocketbase.sh

PB=(./pocketbase/pocketbase --dir pb_data --hooksDir pb_hooks --migrationsDir pb_migrations --publicDir pb_public)

if [ "${1:-}" = "reset" ]; then
  rm -rf pb_data
  "${PB[@]}" migrate up
  SIGNALS_DEV=1 "${PB[@]}" seed
  "${PB[@]}" superuser upsert admin@example.test adminpassword123
  echo "Dev superuser: admin@example.test / adminpassword123 (dashboard: http://127.0.0.1:8090/_/)"
  exit 0
fi

mkdir -p pb_public
exec "${PB[@]}" serve --dev --http 127.0.0.1:8090
