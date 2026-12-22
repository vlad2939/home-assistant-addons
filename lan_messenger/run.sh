#!/bin/sh
set -e

echo "[Lan Messenger] Pornire server pe portul ${PORT:-8095}..."
exec node /app/server/dist/index.js
