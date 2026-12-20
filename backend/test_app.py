"""Unit test, dijalankan di Stage 2 Jenkins."""
import os
import sqlite3
import tempfile
import unittest

os.environ["DB_PATH"] = os.path.join(tempfile.mkdtemp(), "test.db")
from werkzeug.security import generate_password_hash  # noqa: E402

from app import app, init_db  # noqa: E402

CONTOH = {
    "modul": "Modul 1", "sesi": "Sesi A", "tanggal": "2026-12-20",
    "status_hadir": "Hadir", "materi": "Docker dasar", "kendala": "-",
}


def buat_koordinator():
    init_db()
    c = sqlite3.connect(os.environ["DB_PATH"])
    c.execute("INSERT OR IGNORE INTO users (username, nama, role, password_hash, created_at)"
              " VALUES ('koor', 'Koordinator', 'koordinator', ?, 'now')", (generate_password_hash("koor123"),))
    c.commit()
    c.close()


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        buat_koordinator()
        cls.c = app.test_client()
        r = cls.c.post("/auth/register", json={"username": "101012300099", "nama": "Budi", "password": "rahasia1"})
        cls.asisten = {"Authorization": "Bearer " + r.get_json()["token"]}
        r = cls.c.post("/auth/register", json={"username": "101012300098", "nama": "Citra", "password": "rahasia1"})
        cls.asisten2 = {"Authorization": "Bearer " + r.get_json()["token"]}
        r = cls.c.post("/auth/login", json={"username": "koor", "password": "koor123"})
        cls.koor = {"Authorization": "Bearer " + r.get_json()["token"]}

    def buat(self, headers=None, **ubah):
        return self.c.post("/attendance", json={**CONTOH, **ubah}, headers=headers or self.asisten)

    def test_health_publik(self):
        r = self.c.get("/health")
        self.assertEqual(r.status_code, 200)
        self.assertIn("container_id", r.get_json())
        self.assertIn("X-Handled-By", r.headers)

    def test_auth(self):
        self.assertEqual(self.c.get("/logs").status_code, 401)                       # tanpa token
        self.assertEqual(self.c.get("/logs", headers={"Authorization": "Bearer x"}).status_code, 401)
        self.assertEqual(self.c.post("/auth/login", json={"username": "koor", "password": "salah"}).status_code, 401)
        self.assertEqual(self.c.post("/auth/register", json={"username": "101012300099", "nama": "X", "password": "rahasia1"}).status_code, 400)
        self.assertEqual(self.c.get("/auth/me", headers=self.koor).get_json()["user"]["role"], "koordinator")

    def test_create_dan_validasi(self):
        r = self.buat(sesi="S-create")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.get_json()["log"]["nama_asisten"], "Budi")              # dari akun
        self.assertEqual(self.buat(sesi="S-create").status_code, 400)                # duplikat
        self.assertEqual(self.buat(status_hadir="Bolos").status_code, 400)

    def test_alur_status_dan_peran(self):
        log_id = self.buat(sesi="S-flow").get_json()["log"]["id"]
        put = lambda s, h, **k: self.c.put(f"/logs/{log_id}/status", json={"status": s, **k}, headers=h)
        self.assertEqual(put("Diverifikasi", self.koor).status_code, 400)           # lompat status
        self.assertEqual(put("Diajukan", self.koor).status_code, 403)               # bukan peran koordinator
        self.assertEqual(put("Diajukan", self.asisten).status_code, 200)
        self.assertEqual(put("Diverifikasi", self.asisten).status_code, 403)        # asisten tak boleh verifikasi
        self.assertEqual(put("Perlu Revisi", self.koor).status_code, 400)           # tanpa catatan
        self.assertEqual(put("Perlu Revisi", self.koor, catatan_koreksi="Lengkapi").status_code, 200)
        self.assertEqual(self.c.put(f"/logs/{log_id}", json={"materi": "Revisi"}, headers=self.asisten).status_code, 200)
        self.assertEqual(put("Diajukan", self.asisten).status_code, 200)
        self.assertEqual(put("Diverifikasi", self.koor).status_code, 200)
        self.assertEqual(self.c.put(f"/logs/{log_id}", json={"materi": "x"}, headers=self.asisten).status_code, 400)

    def test_kepemilikan_data(self):
        log_id = self.buat(sesi="S-own").get_json()["log"]["id"]
        self.assertEqual(self.c.get(f"/logs/{log_id}", headers=self.asisten2).status_code, 404)
        self.assertEqual(self.c.delete(f"/logs/{log_id}", headers=self.asisten2).status_code, 404)
        lain = self.c.get("/logs", headers=self.asisten2).get_json()["data"]
        self.assertTrue(all(l["nim"] == "101012300098" for l in lain))
        self.assertEqual(self.c.get(f"/logs/{log_id}", headers=self.koor).status_code, 200)

    def test_stats_dan_pencarian(self):
        self.buat(sesi="S-stat")
        data = self.c.get("/stats", headers=self.asisten).get_json()
        self.assertEqual(len(data["kehadiran"]["per_hari"]), 7)
        self.assertGreaterEqual(data["total_logbook"], 1)
        hasil = self.c.get("/logs?q=Budi", headers=self.koor).get_json()["data"]
        self.assertTrue(hasil and all(l["nama_asisten"] == "Budi" for l in hasil))
        self.assertEqual(self.c.get("/stats?week_offset=x", headers=self.koor).status_code, 400)

    def test_delete_dan_404(self):
        log_id = self.buat(sesi="S-del").get_json()["log"]["id"]
        self.assertEqual(self.c.delete(f"/logs/{log_id}", headers=self.asisten).status_code, 200)
        self.assertEqual(self.c.get(f"/logs/{log_id}", headers=self.asisten).status_code, 404)


if __name__ == "__main__":
    unittest.main()
