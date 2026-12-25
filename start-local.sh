#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "Starting AgriTrust full-stack prototype..."

# 1. Start local Hardhat node in background (optional; falls back cleanly if unavailable)
cd "$ROOT_DIR/blockchain"
npx hardhat node > /tmp/agritrust-hardhat.log 2>&1 &
HARDHAT_PID=$!
sleep 3
npx hardhat run scripts/deploy.js --network localhost || echo "Hardhat deploy skipped; backend will use hash-chain ledger fallback."

# 2. Start FastAPI backend
cd "$ROOT_DIR/backend"
if [ ! -d ".venv" ]; then
  python3 -m venv .venv
  .venv/bin/pip install -r requirements.txt
fi
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000 --reload > /tmp/agritrust-backend.log 2>&1 &
BACKEND_PID=$!

# 3. Start React Vite frontend
cd "$ROOT_DIR/frontend"
npm run dev -- --host 0.0.0.0 --port 5173 &
FRONTEND_PID=$!

trap 'kill $HARDHAT_PID $BACKEND_PID $FRONTEND_PID 2>/dev/null || true' EXIT

echo ""
echo "AgriTrust is running:"
echo "  Frontend:  http://localhost:5173"
echo "  FastAPI:   http://localhost:8000/docs"
echo "  Hardhat:   http://127.0.0.1:8545"
echo "Press Ctrl+C to stop all services."
wait
