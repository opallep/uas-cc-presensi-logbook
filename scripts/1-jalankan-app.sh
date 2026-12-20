#!/usr/bin/env bash
# Tahap 1: build + jalankan klaster (3 replika), isi data contoh, cek load balancing.
# Jalankan dari Git Bash:  bash scripts/1-jalankan-app.sh
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.." || exit 1
REPLIKA=${REPLIKA:-3}
garis() { echo "------------------------------------------------------------"; }

garis; echo "[1/5] Cek Docker"; garis
docker version --format 'Docker {{.Server.Version}}' || { echo "Docker Desktop belum jalan. Buka Docker Desktop dulu."; read -rp "Enter untuk keluar"; exit 1; }

garis; echo "[2/5] Validasi docker-compose.yml"; garis
docker compose config -q && echo "OK: konfigurasi valid"

garis; echo "[3/5] Build & jalankan dengan $REPLIKA replika backend"; garis
docker compose up -d --build --scale backend="$REPLIKA" --wait || { docker compose logs --tail=40; read -rp "GAGAL. Enter untuk keluar"; exit 1; }
docker compose restart nginx
sleep 3
docker compose ps

garis; echo "[4/5] Isi data contoh (dilewati kalau sudah ada data)"; garis
docker compose exec -T backend python seed.py

garis; echo "[5/5] Bukti load balancing (X-Handled-By)"; garis
for i in $(seq 1 9); do
  curl -s -D - -o /dev/null http://localhost:8080/api/health | grep -i x-handled-by
done
echo
echo "Container ID replika backend:"
docker ps --filter "name=presensi-logbook-backend" --format "  {{.ID}}  {{.Names}}"

garis
echo "SELESAI. Buka http://localhost:8080 di browser."
garis
read -rp "Tekan Enter untuk menutup..."
