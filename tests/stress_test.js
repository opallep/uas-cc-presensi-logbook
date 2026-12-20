// Stress test Grafana k6 - Presensi & Logbook Asisten Lab
// Jalankan lewat kontainer dari root repo (PowerShell / bash):
//   docker run --rm --network app-net -v "${PWD}/tests:/scripts" -v "${PWD}/results:/results" \
//     -e SCENARIO=1replika grafana/k6 run /scripts/stress_test.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://nginx';          // nama service Nginx di app-net
const WRITE_RATIO = Number(__ENV.WRITE_RATIO || 0.1);       // 10% request = POST presensi
const SCENARIO = __ENV.SCENARIO || 'run';

export const options = {
  stages: [
    { duration: '30s', target: 20 },    // ramp-up
    { duration: '1m', target: 50 },
    { duration: '1m', target: 100 },    // beban puncak
    { duration: '30s', target: 0 },     // ramp-down
  ],
  thresholds: {
    http_req_duration: ['p(95)<300'],   // target p(95) < 300 ms
    http_req_failed: ['rate<0.01'],     // error rate < 1%
  },
};

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };
const LOADTEST_USER = { username: '999000000001', nama: 'K6 Load Test', password: 'loadtest123' };

// Dijalankan sekali sebelum uji: daftar (kalau belum) lalu login, token dibagikan ke semua VU
export function setup() {
  http.post(`${BASE_URL}/api/auth/register`, JSON.stringify(LOADTEST_USER), JSON_HEADERS);
  const res = http.post(`${BASE_URL}/api/auth/login`,
    JSON.stringify({ username: LOADTEST_USER.username, password: LOADTEST_USER.password }), JSON_HEADERS);
  const token = res.json('token');
  if (!token) throw new Error(`Login k6 gagal: HTTP ${res.status} ${res.body}`);
  return { token };
}

export default function (data) {
  const auth = { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.token}` } };
  const res = http.get(`${BASE_URL}/api/logs?limit=50`, { ...auth, tags: { name: 'GET /logs' } });
  check(res, {
    'GET /logs status 200': (r) => r.status === 200,
    'ada header X-Handled-By': (r) => !!r.headers['X-Handled-By'],
  });

  if (Math.random() < WRITE_RATIO) {
    const body = JSON.stringify({
      modul: 'LOADTEST',
      sesi: `vu${__VU}-it${__ITER}-${Math.floor(Math.random() * 1e6)}`,
      tanggal: '2026-12-20',
      status_hadir: 'Hadir',
      materi: 'Data uji beban k6',
    });
    const post = http.post(`${BASE_URL}/api/attendance`, body, { ...auth, tags: { name: 'POST /attendance' } });
    check(post, { 'POST /attendance status 201': (r) => r.status === 201 });
  }

  sleep(0.5);
}

// Simpan ringkasan ke file supaya mudah dimasukkan ke tabel README
export function handleSummary(data) {
  const m = data.metrics;
  const ringkas = {
    skenario: SCENARIO,
    total_request: m.http_reqs.values.count,
    rps: +m.http_reqs.values.rate.toFixed(2),
    avg_ms: +m.http_req_duration.values.avg.toFixed(2),
    p95_ms: +m.http_req_duration.values['p(95)'].toFixed(2),
    max_ms: +m.http_req_duration.values.max.toFixed(2),
    error_rate_persen: +(m.http_req_failed.values.rate * 100).toFixed(3),
  };
  return {
    stdout: `\n===== RINGKASAN ${SCENARIO} =====\n${JSON.stringify(ringkas, null, 2)}\n`,
    [`/results/summary-${SCENARIO}.json`]: JSON.stringify(ringkas, null, 2),
  };
}
