#!/usr/bin/env bash
# Publishes the questionnaire: two deployments of the same code.
#   guests: anyone, no Google account (ANYONE_ANONYMOUS)
#   admin:  only the owner (MYSELF), opened with ?admin=1
# Their ids are kept in .despliegues (git-ignored); the admin one is the
# deployment the owner already uses. Needs `clasp login`.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .despliegues ] && . ./.despliegues
ADMIN=${ADMIN:-AKfycbyM6gJ4Wz3ELegUKrj8kALiHGnjK4ZepT8qFhZ1e5bsYLjeskhlnAdHu8IxjM9GOy6A6Q}
[ -f nombres.gs ] || { echo "falta nombres.gs (var NOMBRES = [...])" >&2; exit 1; }

manifest() {
  python3 - "$1" <<'PY'
import json, sys
m = json.load(open('appsscript.json'))
m['webapp'] = {'executeAs': 'USER_DEPLOYING', 'access': sys.argv[1]}
json.dump(m, open('appsscript.json', 'w'), indent=2, ensure_ascii=False)
open('appsscript.json', 'a').write('\n')
PY
}
version() { # push + new version; prints its number
  clasp push -f >/dev/null
  clasp create-version "$1" | sed -n 's/.*Created version \([0-9]*\).*/\1/p'
}
trap 'manifest MYSELF' EXIT

manifest ANYONE_ANONYMOUS
if [ -z "${GUEST:-}" ]; then
  v=$(version "invitados")
  GUEST=$(clasp create-deployment -V "$v" -d "Invitados" | sed -n 's/.*Deployed \([A-Za-z0-9_-]*\) .*/\1/p')
fi
printf 'GUEST=%s\nADMIN=%s\n' "$GUEST" "$ADMIN" > .despliegues
printf "// Written by deploy.sh. Not in git.\nvar URL_INVITADOS = 'https://script.google.com/macros/s/%s/exec';\n" "$GUEST" > despliegue.gs

v=$(version "invitados")
clasp update-deployment "$GUEST" -V "$v" -d "Invitados" >/dev/null
manifest MYSELF
v=$(version "admin")
clasp update-deployment "$ADMIN" -V "$v" -d "Admin" >/dev/null
echo "Invitados: https://script.google.com/macros/s/$GUEST/exec"
echo "Admin:     https://script.google.com/macros/s/$ADMIN/exec?admin=1"
