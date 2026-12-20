"""Akun demo + data contoh untuk dashboard.

Jalankan di dalam kontainer:  docker compose exec -T backend python seed.py
- Akun demo selalu dipastikan ada (tidak menimpa akun yang sudah ada).
- Data presensi/logbook contoh hanya ditambahkan kalau tabel masih kosong
  (pakai --force untuk tetap menambah).
GANTI password demo sebelum dipakai di luar lingkungan praktikum.
"""
import sys
from datetime import date, datetime, timedelta

from werkzeug.security import generate_password_hash

from app import connect, init_db

KOORDINATOR = ("koordinator", "Koordinator Lab", "koor123")
ASISTEN_PASSWORD = "asisten123"
ASISTEN = [
    ("Ahmad Naufal Romadhon", "101012300081"),
    ("Alexander Maximiliano Sirait", "101012300082"),
    ("Gabriel Nathan Noel Angelo", "101012300083"),
    ("Salsabila Putri", "101012300084"),
    ("Rizky Pratama", "101012300085"),
]
MODUL = [
    "Modul 1 - Docker Dasar",
    "Modul 2 - Docker Compose",
    "Modul 3 - Nginx Load Balancer",
    "Modul 4 - CI/CD Jenkins",
]
MATERI = {
    MODUL[0]: ("Image, container, dan Dockerfile", "2 PC lab gagal pull image karena DNS"),
    MODUL[1]: ("Multi-container dengan docker-compose.yml", "Praktikan bingung beda volume dan bind mount"),
    MODUL[2]: ("Reverse proxy dan upstream round robin", "Port 80 bentrok dengan aplikasi lain"),
    MODUL[3]: ("Pipeline Jenkins dan GitHub webhook", "ngrok terblokir jaringan kampus"),
}
STATUS = ["Draft", "Diajukan", "Diverifikasi", "Perlu Revisi"]
OFFSET_HARI = [0, 1, 1, 2, 3, 3, 3, 4, 5, 5, 6, 8, 9, 10, 3, 1]


def ensure_users(db):
    akun = [(KOORDINATOR[0], KOORDINATOR[1], "koordinator", KOORDINATOR[2])]
    akun += [(nim, nama, "asisten", ASISTEN_PASSWORD) for nama, nim in ASISTEN]
    dibuat = 0
    for username, nama, role, pw in akun:
        cur = db.execute(
            "INSERT OR IGNORE INTO users (username, nama, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            (username, nama, role, generate_password_hash(pw), datetime.now().isoformat(timespec="seconds")),
        )
        dibuat += cur.rowcount
    db.commit()
    print(f"Akun demo: {dibuat} baru dibuat (koordinator / {KOORDINATOR[2]}, asisten = NIM / {ASISTEN_PASSWORD})")


def seed_logs(db):
    if db.execute("SELECT COUNT(*) FROM logs").fetchone()[0] and "--force" not in sys.argv:
        print("Data logbook sudah ada, seed data dilewati (pakai --force untuk tetap menambah).")
        return
    today = date.today()
    n = 0
    for i, offset in enumerate(OFFSET_HARI):
        nama, nim = ASISTEN[i % len(ASISTEN)]
        modul = MODUL[i % len(MODUL)]
        materi, kendala = MATERI[modul]
        status = STATUS[(i + i // 4) % len(STATUS)]
        stamp = datetime.now().isoformat(timespec="seconds")
        try:
            cur = db.execute(
                "INSERT INTO attendance (nama_asisten, nim, modul, sesi, tanggal, status_hadir, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (nama, nim, modul, f"TT-47-0{i % 4 + 1} Shift {i % 3 + 1}",
                 (today - timedelta(days=offset)).isoformat(), "Hadir" if i % 7 else "Izin", stamp),
            )
        except Exception:
            continue
        db.execute(
            "INSERT INTO logs (attendance_id, materi, kendala, catatan_koreksi, status, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (cur.lastrowid, materi, kendala if i % 2 == 0 else "",
             "Lengkapi daftar praktikan yang terkendala" if status == "Perlu Revisi" else "", status, stamp),
        )
        n += 1
    db.commit()
    print(f"{n} presensi + logbook contoh ditambahkan.")


if __name__ == "__main__":
    init_db()
    conn = connect()
    ensure_users(conn)
    seed_logs(conn)
    conn.close()
