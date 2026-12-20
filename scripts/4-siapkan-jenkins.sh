#!/usr/bin/env bash
# Tahap 4: build image Jenkins (Docker CLI + Python) dan jalankan di port 8081.
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.." || exit 1
docker build -t jenkins-docker ./jenkins || { read -rp "GAGAL build. Enter"; exit 1; }
docker rm -f jenkins-uas 2>/dev/null
docker run -d --name jenkins-uas -u root --restart unless-stopped \
  -p 8081:8080 -p 50001:50000 \
  -v jenkins_uas_home:/var/jenkins_home \
  -v /var/run/docker.sock:/var/run/docker.sock \
  jenkins-docker
echo "Menunggu Jenkins siap..."
for i in $(seq 1 40); do
  docker exec jenkins-uas test -f /var/jenkins_home/secrets/initialAdminPassword 2>/dev/null && break
  sleep 3
done
echo; echo "Cek Docker dari dalam Jenkins:"; docker exec jenkins-uas docker compose version
echo; echo "Buka http://localhost:8081 lalu masukkan password awal ini:"
docker exec jenkins-uas cat /var/jenkins_home/secrets/initialAdminPassword
read -rp "Tekan Enter untuk menutup..."
