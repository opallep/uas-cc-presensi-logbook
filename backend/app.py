"""
Backend REST API - LabLog: Presensi & Logbook Asisten Lab
Tugas Besar UAS Cloud Computing & Containerization

Entitas:
  1. users       : akun login (peran 'asisten' atau 'koordinator')
  2. attendance  : satu baris per kehadiran asisten di satu sesi modul
  3. logs        : logbook (materi/kendala/koreksi), berelasi ke attendance (attendance_id)

Alur status logbook (workflow) dan siapa yang boleh memindahkannya:
  Draft        -> Diajukan                     (asisten pemilik)
  Diajukan     -> Diverifikasi | Perlu Revisi   (koordinator)
  Perlu Revisi -> Diajukan                     (asisten pemilik)

Autentikasi stateless: token ditandatangani dengan SECRET_KEY yang sama di semua
replika, jadi request boleh dilayani replika mana pun (siap horizontal scaling).
"""
import os
import socket
import sqlite3
from datetime import date, datetime, timedelta
from functools import wraps

from flask import Flask, g, jsonify, request
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash

DB_PATH = os.environ.get("DB_PATH", "/data/assistant_log.db")
SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-ganti-di-compose")
TOKEN_MAX_AGE = 8 * 3600  # token berlaku 8 jam
CONTAINER_ID = socket.gethostname()  # di Docker = 12 karakter pertama Container ID

STATUS_HADIR = {"Hadir", "Izin", "Sakit"}
ROLES = {"asisten", "koordinator"}
TRANSISI_STATUS = {
    "Draft": {"Diajukan"},
    "Diajukan": {"Diverifikasi", "Perlu Revisi"},
    "Perlu Revisi": {"Diajukan"},
    "Diverifikasi": set(),  # status akhir
}
# Peran yang boleh menuju status tertentu
PERAN_STATUS = {
    "Diajukan": "asisten",
    "Diverifikasi": "koordinator",
    "Perlu Revisi": "koordinator",
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    username       TEXT NOT NULL UNIQUE,
    nama           TEXT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('asisten', 'koordinator')),
    password_hash  TEXT NOT NULL,
    created_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attendance (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nama_asisten  TEXT NOT NULL,
    nim           TEXT NOT NULL,
    modul         TEXT NOT NULL,
    sesi          TEXT NOT NULL,
    tanggal       TEXT NOT NULL,
    status_hadir  TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    UNIQUE (nim, modul, sesi, tanggal)
);
CREATE TABLE IF NOT EXISTS logs (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    attendance_id    INTEGER NOT NULL UNIQUE
                     REFERENCES attendance(id) ON DELETE CASCADE,
    materi           TEXT NOT NULL,
    kendala          TEXT NOT NULL DEFAULT '',
    catatan_koreksi  TEXT NOT NULL DEFAULT '',
    status           TEXT NOT NULL DEFAULT 'Draft',
    updated_at       TEXT NOT NULL
);
"""

app = Flask(__name__)
signer = URLSafeTimedSerializer(SECRET_KEY, salt="lablog-auth")


# ---------------------------------------------------------------- database
def connect():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def init_db():
    folder = os.path.dirname(DB_PATH)
    if folder:
        os.makedirs(folder, exist_ok=True)
    conn = connect()
    conn.execute("PRAGMA journal_mode = WAL")  # banyak replika boleh membaca bersamaan
    conn.executescript(SCHEMA)
    conn.commit()
    conn.close()


def get_db():
    if "db" not in g:
        g.db = connect()
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def now():
    return datetime.now().isoformat(timespec="seconds")


# ---------------------------------------------------------------- helpers
def respond(payload, status=200):
    """Semua respons JSON menyertakan container_id (syarat tugas)."""
    if isinstance(payload, dict):
        payload = {**payload, "container_id": CONTAINER_ID}
    else:
        payload = {"data": payload, "container_id": CONTAINER_ID}
    return jsonify(payload), status


def error(message, status):
    return respond({"error": message}, status)


@app.after_request
def add_tracking_header(resp):
    # Header pelacak: diteruskan Nginx ke klien untuk bukti load balancing
    resp.headers["X-Handled-By"] = CONTAINER_ID
    return resp


def body_json():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


def clean(data, key):
    value = data.get(key, "")
    return value.strip() if isinstance(value, str) else ""


def public_user(row):
    return {"id": row["id"], "username": row["username"], "nama": row["nama"], "role": row["role"]}


# ---------------------------------------------------------------- auth
def make_token(user_row):
    return signer.dumps({"uid": user_row["id"], "role": user_row["role"]})


def login_required(role=None):
    """Dekorator: wajib Bearer token valid; opsional batasi ke satu peran."""
    def wrap(fn):
        @wraps(fn)
        def inner(*args, **kwargs):
            header = request.headers.get("Authorization", "")
            if not header.startswith("Bearer "):
                return error("Silakan login terlebih dahulu", 401)
            try:
                data = signer.loads(header[7:], max_age=TOKEN_MAX_AGE)
            except SignatureExpired:
                return error("Sesi berakhir, silakan login ulang", 401)
            except BadSignature:
                return error("Token tidak valid", 401)
            row = get_db().execute("SELECT * FROM users WHERE id = ?", (data.get("uid"),)).fetchone()
            if row is None:
                return error("Akun tidak ditemukan", 401)
            g.user = public_user(row)
            if role and g.user["role"] != role:
                return error("Akses ditolak untuk peran ini", 403)
            return fn(*args, **kwargs)
        return inner
    return wrap


def is_koordinator():
    return g.user["role"] == "koordinator"


def scope_sql(alias="a"):
    """Asisten hanya melihat datanya sendiri (berdasarkan NIM = username)."""
    if is_koordinator():
        return "", []
    return f"{alias}.nim = ?", [g.user["username"]]


@app.post("/auth/register")
def register():
    data = body_json()
    if data is None:
        return error("Body harus berupa JSON", 400)
    nim, nama, password = clean(data, "username"), clean(data, "nama"), data.get("password") or ""
    if not nim or not nama or not password:
        return error("Nama, NIM, dan password wajib diisi", 400)
    if not nim.isdigit() or not 8 <= len(nim) <= 15:
        return error("NIM harus angka, 8-15 digit", 400)
    if len(password) < 6:
        return error("Password minimal 6 karakter", 400)
    db = get_db()
    try:
        cur = db.execute(
            "INSERT INTO users (username, nama, role, password_hash, created_at) VALUES (?, ?, 'asisten', ?, ?)",
            (nim, nama, generate_password_hash(password), now()),
        )
        db.commit()
    except sqlite3.IntegrityError:
        return error("NIM sudah terdaftar, silakan login", 400)
    row = db.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
    return respond({"message": "Akun berhasil dibuat", "token": make_token(row), "user": public_user(row)}, 201)


@app.post("/auth/login")
def login():
    data = body_json()
    if data is None:
        return error("Body harus berupa JSON", 400)
    username, password = clean(data, "username"), data.get("password") or ""
    if not username or not password:
        return error("Username/NIM dan password wajib diisi", 400)
    row = get_db().execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    if row is None or not check_password_hash(row["password_hash"], password):
        return error("NIM/username atau password salah", 401)
    return respond({"message": f"Selamat datang, {row['nama']}", "token": make_token(row), "user": public_user(row)})


@app.get("/auth/me")
@login_required()
def me():
    return respond({"user": g.user})


# ---------------------------------------------------------------- logbook
LOG_QUERY = """
SELECT l.id, l.attendance_id, a.nama_asisten, a.nim, a.modul, a.sesi,
       a.tanggal, a.status_hadir, l.materi, l.kendala, l.catatan_koreksi,
       l.status, l.updated_at
FROM logs l JOIN attendance a ON a.id = l.attendance_id
"""


def fetch_log(log_id):
    row = get_db().execute(LOG_QUERY + " WHERE l.id = ?", (log_id,)).fetchone()
    return dict(row) if row else None


def fetch_own_log(log_id):
    """Logbook yang boleh diakses user ini; None kalau tidak ada / bukan miliknya."""
    log = fetch_log(log_id)
    if log and (is_koordinator() or log["nim"] == g.user["username"]):
        return log
    return None


@app.get("/health")
def health():
    try:
        get_db().execute("SELECT 1")
        return respond({"status": "ok"})
    except sqlite3.Error as exc:
        return error(f"database error: {exc}", 503)


@app.get("/attendance")
@login_required()
def list_attendance():
    where, params = scope_sql("attendance")
    sql = "SELECT * FROM attendance" + (f" WHERE {where}" if where else "") + " ORDER BY tanggal DESC, id DESC"
    rows = get_db().execute(sql, params).fetchall()
    return respond([dict(r) for r in rows])


@app.post("/attendance")
@login_required()
def create_attendance():
    """Catat kehadiran + logbook sesi tersebut dalam satu request.
    Asisten: nama & NIM diambil dari akun. Koordinator boleh mencatatkan untuk asisten lain."""
    data = body_json()
    if data is None:
        return error("Body harus berupa JSON", 400)

    fields = {k: clean(data, k) for k in
              ("nama_asisten", "nim", "modul", "sesi", "tanggal", "status_hadir", "materi", "kendala")}
    if not is_koordinator():
        fields["nama_asisten"], fields["nim"] = g.user["nama"], g.user["username"]

    wajib = ["nama_asisten", "nim", "modul", "sesi", "tanggal", "status_hadir", "materi"]
    kosong = [k for k in wajib if not fields[k]]
    if kosong:
        return error(f"Field wajib diisi: {', '.join(kosong)}", 400)
    if not fields["nim"].isdigit():
        return error("NIM harus berupa angka", 400)
    if fields["status_hadir"] not in STATUS_HADIR:
        return error(f"status_hadir harus salah satu dari {sorted(STATUS_HADIR)}", 400)
    try:
        datetime.strptime(fields["tanggal"], "%Y-%m-%d")
    except ValueError:
        return error("Format tanggal harus YYYY-MM-DD", 400)

    db = get_db()
    try:
        cur = db.execute(
            "INSERT INTO attendance (nama_asisten, nim, modul, sesi, tanggal, status_hadir, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (fields["nama_asisten"], fields["nim"], fields["modul"], fields["sesi"],
             fields["tanggal"], fields["status_hadir"], now()),
        )
        attendance_id = cur.lastrowid
        cur = db.execute(
            "INSERT INTO logs (attendance_id, materi, kendala, status, updated_at)"
            " VALUES (?, ?, ?, 'Draft', ?)",
            (attendance_id, fields["materi"], fields["kendala"], now()),
        )
        db.commit()
    except sqlite3.IntegrityError:
        db.rollback()
        return error("Presensi untuk NIM, modul, sesi, dan tanggal ini sudah ada", 400)

    return respond({"message": "Presensi & logbook tersimpan", "log": fetch_log(cur.lastrowid)}, 201)


@app.get("/logs")
@login_required()
def list_logs():
    try:
        limit = min(max(int(request.args.get("limit", 100)), 1), 500)
    except ValueError:
        return error("limit harus angka", 400)
    status = request.args.get("status")
    q = (request.args.get("q") or "").strip()
    where, params = [], []
    own, own_params = scope_sql()
    if own:
        where.append(own)
        params += own_params
    if status:
        if status not in TRANSISI_STATUS:
            return error("status tidak dikenal", 400)
        where.append("l.status = ?")
        params.append(status)
    if q:
        where.append("(a.nama_asisten LIKE ? OR a.nim LIKE ? OR a.modul LIKE ? OR l.materi LIKE ?)")
        params += [f"%{q}%"] * 4
    sql = LOG_QUERY + (" WHERE " + " AND ".join(where) if where else "")
    order = "l.updated_at DESC, l.id DESC" if request.args.get("sort") == "updated" else "l.id DESC"
    sql += f" ORDER BY {order} LIMIT ?"
    params.append(limit)
    rows = get_db().execute(sql, params).fetchall()
    return respond([dict(r) for r in rows])


@app.get("/stats")
@login_required()
def stats():
    """Ringkasan untuk kartu dashboard (asisten: datanya sendiri, koordinator: semua)."""
    try:
        offset = int(request.args.get("week_offset", 0))
    except ValueError:
        return error("week_offset harus angka", 400)
    db = get_db()
    own, own_params = scope_sql()
    and_own = f" AND {own}" if own else ""
    where_own = f" WHERE {own}" if own else ""

    status_counts = {s: 0 for s in TRANSISI_STATUS}
    for row in db.execute(
        "SELECT l.status, COUNT(*) n FROM logs l JOIN attendance a ON a.id = l.attendance_id"
        f"{where_own} GROUP BY l.status", own_params
    ):
        status_counts[row["status"]] = row["n"]

    # Jendela 7 hari terakhir (week_offset=1 -> 7 hari sebelumnya, dst.)
    end = date.today() - timedelta(weeks=offset)
    start = end - timedelta(days=6)
    days = [start + timedelta(days=i) for i in range(7)]
    prev_start = start - timedelta(days=7)

    def hadir(d1, d2):
        return db.execute(
            "SELECT COUNT(*) FROM attendance a WHERE a.status_hadir = 'Hadir' AND a.tanggal BETWEEN ? AND ?"
            + and_own, (d1.isoformat(), d2.isoformat(), *own_params),
        ).fetchone()[0]

    per_day = [{"tanggal": d.isoformat(), "jumlah": hadir(d, d)} for d in days]
    per_modul = {}
    for row in db.execute(
        "SELECT a.modul, l.status, COUNT(*) n FROM logs l JOIN attendance a ON a.id = l.attendance_id"
        f"{where_own} GROUP BY a.modul, l.status", own_params
    ):
        per_modul.setdefault(row["modul"], {s: 0 for s in TRANSISI_STATUS})[row["status"]] = row["n"]

    return respond({
        "status": status_counts,
        "total_logbook": sum(status_counts.values()),
        "kehadiran": {
            "per_hari": per_day,
            "minggu_ini": sum(d["jumlah"] for d in per_day),
            "minggu_lalu": hadir(prev_start, prev_start + timedelta(days=6)),
        },
        "per_modul": per_modul,
    })


@app.get("/logs/<int:log_id>")
@login_required()
def get_log(log_id):
    log = fetch_own_log(log_id)
    return respond(log) if log else error("Logbook tidak ditemukan", 404)


@app.put("/logs/<int:log_id>")
@login_required()
def update_log(log_id):
    """Koreksi isi logbook (materi/kendala). Hanya saat Draft atau Perlu Revisi."""
    log = fetch_own_log(log_id)
    if not log:
        return error("Logbook tidak ditemukan", 404)
    data = body_json()
    if data is None:
        return error("Body harus berupa JSON", 400)
    if log["status"] not in ("Draft", "Perlu Revisi"):
        return error(f"Logbook berstatus '{log['status']}' tidak bisa diedit", 400)

    materi = clean(data, "materi") if "materi" in data else log["materi"]
    kendala = clean(data, "kendala") if "kendala" in data else log["kendala"]
    if not materi:
        return error("materi tidak boleh kosong", 400)

    db = get_db()
    db.execute("UPDATE logs SET materi = ?, kendala = ?, updated_at = ? WHERE id = ?",
               (materi, kendala, now(), log_id))
    db.commit()
    return respond({"message": "Logbook diperbarui", "log": fetch_log(log_id)})


@app.put("/logs/<int:log_id>/status")
@app.patch("/logs/<int:log_id>/status")
@login_required()
def update_status(log_id):
    """Pindah status sesuai alur dan peran. 'Perlu Revisi' wajib menyertakan catatan_koreksi."""
    log = fetch_own_log(log_id)
    if not log:
        return error("Logbook tidak ditemukan", 404)
    data = body_json()
    if data is None:
        return error("Body harus berupa JSON", 400)

    baru = clean(data, "status")
    if baru not in TRANSISI_STATUS:
        return error(f"status harus salah satu dari {list(TRANSISI_STATUS)}", 400)
    if baru not in TRANSISI_STATUS[log["status"]]:
        return error(f"Tidak bisa mengubah status dari '{log['status']}' ke '{baru}'", 400)
    if PERAN_STATUS.get(baru) != g.user["role"]:
        return error(f"Hanya {PERAN_STATUS.get(baru)} yang boleh mengubah status ke '{baru}'", 403)

    catatan = clean(data, "catatan_koreksi")
    if baru == "Perlu Revisi" and not catatan:
        return error("catatan_koreksi wajib diisi untuk status 'Perlu Revisi'", 400)

    db = get_db()
    if catatan:
        db.execute("UPDATE logs SET status = ?, catatan_koreksi = ?, updated_at = ? WHERE id = ?",
                   (baru, catatan, now(), log_id))
    else:
        db.execute("UPDATE logs SET status = ?, updated_at = ? WHERE id = ?", (baru, now(), log_id))
    db.commit()
    return respond({"message": f"Status diubah ke {baru}", "log": fetch_log(log_id)})


@app.delete("/logs/<int:log_id>")
@login_required()
def delete_log(log_id):
    log = fetch_own_log(log_id)
    if not log:
        return error("Logbook tidak ditemukan", 404)
    if not is_koordinator() and log["status"] == "Diverifikasi":
        return error("Logbook yang sudah diverifikasi hanya bisa dihapus koordinator", 403)
    db = get_db()
    # Hapus presensinya; logbook ikut terhapus (ON DELETE CASCADE)
    db.execute("DELETE FROM attendance WHERE id = ?", (log["attendance_id"],))
    db.commit()
    return respond({"message": "Presensi & logbook dihapus", "id": log_id})


@app.errorhandler(404)
def not_found(_e):
    return error("Endpoint tidak ditemukan", 404)


@app.errorhandler(405)
def method_not_allowed(_e):
    return error("Method tidak diizinkan", 405)


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
