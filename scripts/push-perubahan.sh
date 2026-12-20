#!/usr/bin/env bash
# Commit + push semua perubahan ke GitHub (memicu Jenkins lewat webhook).
# Pakai: bash scripts/push-perubahan.sh "pesan commit"
cd "$(dirname "$0")/.." || exit 1
PESAN=${1:-"chore: update"}
git add -A
git commit -m "$PESAN" || { echo "Tidak ada perubahan untuk di-commit."; read -rp "Enter untuk menutup..."; exit 0; }
git push && echo "BERHASIL push: $PESAN"
git log --oneline -3
read -rp "Tekan Enter untuk menutup..."
