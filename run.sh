#!/bin/bash
# Keeps the euchre server and a free Cloudflare quick tunnel running. Logs in ./logs.
cd "$(dirname "$0")"; mkdir -p logs
export PORT=8787
( while true; do node server.js >> logs/server.log 2>&1; sleep 2; done ) &
( while true; do ~/bin/cloudflared tunnel --no-autoupdate --protocol http2 --url http://localhost:$PORT > logs/tunnel.log 2>&1; sleep 5; done ) &
wait
