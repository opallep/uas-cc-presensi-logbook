#!/usr/bin/env bash
# Tahap 2: hapus paksa semua backend, bangun ulang, buktikan data tetap ada.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.." || exit 1
hitung() { docker compose exec -T backend python -c "import sqlite3; print(sqlite3.connect('/data/assistant_log.db').execute('SELECT COUNT(*) FROM logs').fetchone()[0])"; }

echo "Jumlah logbook SEBELUM: $(hitung)"
echo "Backend sekarang:"; docker ps --filter "name=presensi-logbook-backend" --format "  {{.ID}}  {{.Names}}"
echo; echo ">> docker rm -f semua kontainer backend"
docker rm -f $(docker ps -q --filter "name=presensi-logbook-backend")
echo; echo "Status sekarang (backend hilang, API harus error):"
curl -s -o /dev/null -w "  HTTP %{http_code}\n" http://localhost:8080/api/health
echo; echo ">> Bangun ulang 3 replika + restart nginx"
docker compose up -d --scale backend=3 --wait && docker compose restart nginx && sleep 3
echo "Backend baru:"; docker ps --filter "name=presensi-logbook-backend" --format "  {{.ID}}  {{.Names}}"
echo; echo "Jumlah logbook SESUDAH: $(hitung)"
docker volume inspect assistant-log-data --format "Volume {{.Name}} dibuat {{.CreatedAt}}"
read -rp "Tekan Enter untuk menutup..."
