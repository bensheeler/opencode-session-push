#!/usr/bin/env bash
set +x
set -euo pipefail
unset PUSHOVER_APP_TOKEN PUSHOVER_USER_KEY
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
npm ci --ignore-scripts
npm run build

umask 077
status=$(node scripts/setup.mjs check)
if [[ $status == missing ]]; then
  exec 3<>/dev/tty || { echo 'Run setup in an interactive terminal.' >&2; exit 1; }
  set +a
  unset token user_key
  IFS= read -rs -u 3 -p 'Pushover application token: ' token
  printf '\n' >&3
  IFS= read -rs -u 3 -p 'Pushover user key: ' user_key
  printf '\n' >&3
  builtin printf '%s\n%s\n' "$token" "$user_key" | node scripts/setup.mjs create
  unset token user_key
fi
echo 'Session Push built. Run /reload in OpenCode.'
