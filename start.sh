#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/server"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js mangler. Hent version 18 eller nyere fra https://nodejs.org"
  exit 1
fi
# Pakken tjekkes direkte, så en opdatering med nye pakker også bliver installeret.
if [ ! -d node_modules/@mediapipe/tasks-vision ] || [ ! -d node_modules/three ]; then
  echo "Installerer afhængigheder ..."
  npm install --no-fund --no-audit
fi
exec node server.js
