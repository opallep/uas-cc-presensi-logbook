#!/usr/bin/env bash
# Tahap 5: commit awal dan push ke repo GitHub kelompok.
cd "$(dirname "$0")/.." || exit 1
REPO_URL="https://github.com/opallep/uas-cc-presensi-logbook.git"

if [ ! -d .git ]; then
  git init -q
  git checkout -q -b main
fi
# Identitas commit: pakai yang sudah diset di laptop, kalau belum ada tanyakan
if ! git config user.name >/dev/null; then read -rp "Nama untuk commit (cth. Ahmad Naufal Romadhon): " n; git config user.name "$n"; fi
if ! git config user.email >/dev/null; then read -rp "Email akun GitHub kamu: " e; git config user.email "$e"; fi
echo "Commit sebagai: $(git config user.name) <$(git config user.email)>"

git add .
git commit -q -m "feat: LabLog presensi & logbook asisten lab (backend, frontend, nginx, compose, k6, jenkins)" || echo "(tidak ada perubahan baru untuk di-commit)"
git branch -M main
git remote remove origin 2>/dev/null
git remote add origin "$REPO_URL"
echo "Push ke $REPO_URL ..."
echo "(Kalau muncul jendela login GitHub, login dengan akun pemilik repo.)"
git push -u origin main && echo "BERHASIL: kode sudah ada di GitHub." || echo "GAGAL push. Kirim pesan error di atas ke Claude."
git log --oneline -3
read -rp "Tekan Enter untuk menutup..."
