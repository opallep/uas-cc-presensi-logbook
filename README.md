# Presensi & Logbook Asisten Lab — Tugas Besar UAS Cloud Computing

**LabLog** — aplikasi web fullstack berbasis kontainer untuk mencatat **presensi asisten praktikum** beserta
**logbook** (materi, kendala, koreksi) per sesi modul. Dilengkapi Nginx Load Balancer
(Round Robin), horizontal scaling backend, stress test Grafana k6, dan CI/CD Jenkins.

## Anggota Kelompok & Peran

| Nama | NIM | Peran |
|---|---|---|
| Ahmad Naufal Romadhon (Ketua) | 101012300081 | Docker / Nginx / k6, Jenkins CI/CD |
| Alexander Maximiliano Sirait | 101012300323 | Backend REST API |
| Gabriel Nathan Noel Angelo | 101012300382 | Frontend UI |

**Topik:** No. 5 — Presensi & Logbook Asisten Lab

## Arsitektur

```
                 Browser / k6
                      |
               host :8080 -> :80
        +-------------v--------------+   Custom Bridge Network: app-net
        |  nginx (LB + Frontend UI)  |   (Embedded DNS Docker)
        +---+----------+---------+---+
            | round robin (upstream backend_pool)
     +------v--+  +----v----+  +--v------+
     |backend-1|  |backend-2|  |backend-N|   Flask + gunicorn, tanpa port host
     +----+----+  +----+----+  +----+----+
          +------------+------------+
                       |
         Named Volume: assistant-log-data  (/data/assistant_log.db, SQLite WAL)
```

## Model Data & Alur Status

- `attendance` (presensi): nama_asisten, nim, modul, sesi, tanggal, status_hadir
- `logs` (logbook): attendance_id (relasi 1:1 ke attendance), materi, kendala, catatan_koreksi, status

Alur status logbook: `Draft → Diajukan → Diverifikasi`, atau `Diajukan → Perlu Revisi → Diajukan`.

## Endpoint API (melalui Nginx: `http://localhost:8080/api/...`)

| Method | Endpoint | Keterangan | Kode |
|---|---|---|---|
| POST | `/auth/register` | Daftar akun asisten | 201 / 400 |
| POST | `/auth/login` | Login, mengembalikan token | 200 / 400 / 401 |
| GET | `/auth/me` | Data akun yang sedang login | 200 / 401 |
| GET | `/health` | Cek layanan + container_id | 200 / 503 |
| GET | `/attendance` | Daftar presensi | 200 |
| POST | `/attendance` | Catat presensi + logbook (status Draft) | 201 / 400 |
| GET | `/logs?status=&q=&sort=&limit=` | Daftar logbook (join presensi), filter status, pencarian, urutan | 200 / 400 |
| GET | `/stats?week_offset=` | Ringkasan dashboard: jumlah per status, kehadiran 7 hari, per modul | 200 / 400 |
| GET | `/logs/{id}` | Detail logbook | 200 / 404 |
| PUT | `/logs/{id}` | Koreksi materi/kendala (saat Draft / Perlu Revisi) | 200 / 400 / 404 |
| PUT/PATCH | `/logs/{id}/status` | Ubah status sesuai alur | 200 / 400 / 404 |
| DELETE | `/logs/{id}` | Hapus logbook + presensinya | 200 / 404 |

Setiap respons berisi `container_id` dan header `X-Handled-By`.

## Instalasi Lokal

```bash
git clone <url-repo> && cd <repo>
docker compose up -d --build --scale backend=3
docker compose restart nginx
# buka http://localhost:8080

# (opsional) isi data contoh untuk demo dashboard
docker compose exec backend python seed.py
```

## Hasil Benchmark Grafana k6

Skenario: ramp-up 0→20→50→100 VU selama 3 menit (+30 detik ramp-down), 90% `GET /api/logs?limit=50`,
10% `POST /api/attendance`, jeda 0,5 detik per iterasi, login sekali di `setup()`.
Dijalankan dengan kontainer `grafana/k6` di jaringan `app-net` pada laptop yang sama (24 CPU logis, Docker Desktop).

| Metrik | 1 Replika | 3 Replika | Perubahan |
|---|---|---|---|
| Total request | 18.207 | 18.284 | +0,4% |
| Throughput (RPS) | 100,90 | 101,38 | +0,5% |
| Rata-rata latency (ms) | 5,60 | 4,52 | −19,3% |
| p(95) latency (ms) | 14,13 | 9,98 | −29,4% |
| Latency maksimum (ms) | 131,03 | 142,07 | +8,4% |
| Error rate (%) | 0,005 | 0,005 | sama |
| Threshold p(95) < 300 ms | Lolos | Lolos | |
| Threshold error < 1% | Lolos | Lolos | |

**Analisis:** Dengan beban yang sama, 3 replika menurunkan p(95) latency dari 14,13 ms menjadi 9,98 ms (−29,4%)
dan rata-rata latency dari 5,60 ms menjadi 4,52 ms (−19,3%), karena request yang sebelumnya mengantre di satu
worker gunicorn kini dibagi Round Robin ke tiga kontainer. Throughput hampir sama (±101 RPS) karena uji ini dibatasi
oleh jumlah VU dan jeda 0,5 detik: k6 hanya mengirim sekitar 100 request/detik, dan satu replika pun masih sanggup
melayaninya, sehingga keunggulan horizontal scaling terlihat di latency, bukan di RPS. Latency maksimum sedikit lebih
tinggi pada 3 replika; nilai ini berasal dari satu-dua lonjakan (kemungkinan saat beberapa replika menulis ke file
SQLite yang sama bersamaan) dan tidak memengaruhi p(95). Error rate 0,005% setara satu request gagal per skenario; penyebab paling mungkin adalah panggilan
`/auth/register` di `setup()` yang mengembalikan 400 karena akun uji sudah terdaftar (k6 menghitung 4xx sebagai gagal).
Kedua skenario lolos threshold p(95) < 300 ms dan error rate < 1%.

## CI/CD

Jenkinsfile 4 stage — Checkout SCM → Syntax & Integrity Test → Build & Scale Deploy (2 replika) →
Health Check Verification — terpicu otomatis oleh GitHub Webhook saat push ke `main`.

## Video Demo

https://drive.google.com/file/d/1KZ8UfrbfTuv4kV5JPHTcvYHzHfd_CsQ6/view?usp=sharing


## Backend (Alexander Maximiliano Sirait)
REST API Flask dengan endpoint /auth, /attendance, /logs, /stats, dan /health.
Alur status logbook: Draft → Diajukan → Diverifikasi / Perlu Revisi.
Login memakai token yang ditandatangani SECRET_KEY bersama, sehingga berlaku di semua replika.

## Frontend (Gabriel Nathan Noel Angelo)
Antarmuka LabLog dengan HTML, CSS, dan JavaScript (fetch) tanpa framework.
Halaman: login/daftar, dashboard, presensi, logbook, verifikasi koordinator, dan load balancer.
Menu Verifikasi hanya tampil untuk akun koordinator.
