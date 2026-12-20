#!/usr/bin/env bash
# Tahap 6: buka tunnel publik ngrok ke Jenkins (port 8081) untuk GitHub Webhook.
export MSYS_NO_PATHCONV=1
echo "Authtoken ada di https://dashboard.ngrok.com/get-started/your-authtoken"
read -rsp "Tempel authtoken ngrok kamu (tidak akan terlihat), lalu Enter: " TOKEN; echo
read -rp "Static domain ngrok (kosongkan kalau tidak punya): " DOMAIN
docker rm -f ngrok-jenkins >/dev/null 2>&1
ARGS=(http host.docker.internal:8081)
[ -n "$DOMAIN" ] && ARGS=(http --url="$DOMAIN" host.docker.internal:8081)
docker run -d --name ngrok-jenkins --restart unless-stopped -p 4040:4040 \
  -e NGROK_AUTHTOKEN="$TOKEN" ngrok/ngrok:latest "${ARGS[@]}" >/dev/null || { read -rp "GAGAL menjalankan ngrok. Enter"; exit 1; }
unset TOKEN
echo "Menunggu tunnel..."
for i in $(seq 1 20); do
  URL=$(curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"https[^"]*"' | head -1 | cut -d'"' -f4)
  [ -n "$URL" ] && break
  sleep 2
done
if [ -z "$URL" ]; then docker logs --tail 20 ngrok-jenkins; read -rp "Tunnel belum muncul. Enter"; exit 1; fi
echo
echo "URL publik Jenkins : $URL"
echo "Payload URL webhook: $URL/github-webhook/"
read -rp "Tekan Enter untuk menutup..."
