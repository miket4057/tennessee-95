#!/bin/zsh

set -euo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "$0")" && pwd)"
cd "$PROJECT_ROOT/plate-manager"

if [ ! -d node_modules ]; then
  echo "First run: installing dependencies..."
  npm install
fi

(sleep 1.5 && open "http://localhost:4173") &
node server.js
