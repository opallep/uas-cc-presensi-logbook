#!/usr/bin/env bash
# Tahap 3: stress test k6, 1 replika vs 3 replika (total sekitar 8 menit).
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.." || exit 1
HOST_DIR="$(pwd -W 2>/dev/null || pwd)"
mkdir -p results
bersihkan() {
  docker compose exec -T backend python -c "import sqlite3; c=sqlite3.connect('/data/assistant_log.db'); c.execute('PRAGMA foreign_keys=ON'); n=c.execute(\"DELETE FROM attendance WHERE modul='LOADTEST'\").rowcount; c.commit(); print(n, 'data uji dihapus')"
}
uji() {
  echo "============ SKENARIO: $1 replika ============"
  docker compose up -d --scale backend="$1" --wait && docker compose restart nginx && sleep 5
  docker run --rm --network app-net -v "$HOST_DIR/tests:/scripts" -v "$HOST_DIR/results:/results" \
    -e SCENARIO="${1}replika" grafana/k6 run /scripts/stress_test.js
  bersihkan
  sleep 20
}
uji 1
uji 3
echo; echo "============ RINGKASAN ============"
cat results/summary-1replika.json; echo; cat results/summary-3replika.json
read -rp "Tekan Enter untuk menutup..."
