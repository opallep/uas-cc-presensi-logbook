// LabLog — frontend Vanilla JS. Semua request lewat Nginx (/api/...) secara asinkron.
const API = "/api";
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const STATUS_FLOW = ["Draft", "Diajukan", "Diverifikasi"];
const STATUS_STYLE = {
  "Draft":        { pct: 25,  color: "#b7c0cf", stage: "Tahap 1 dari 3 · Draft" },
  "Diajukan":     { pct: 66,  color: "#f5b82e", stage: "Tahap 2 dari 3 · Menunggu verifikasi" },
  "Perlu Revisi": { pct: 45,  color: "#f08a24", stage: "Tahap 2 dari 3 · Perlu revisi" },
  "Diverifikasi": { pct: 100, color: "#36c05a", stage: "Selesai · Terverifikasi" },
};
const MODUL_STYLE = {
  1: { fill: "#1f4e9c", label: "DOCKER" },
  2: { fill: "#0f7b6c", label: "COMPOSE" },
  3: { fill: "#b8650a", label: "NGINX" },
  4: { fill: "#3d2a8c", label: "CI/CD" },
};
const LB_COLORS = ["#2b6ff5", "#7b1fa2", "#36c05a", "#f08a24", "#e5484d", "#0f7b6c"];
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const HARI_PANJANG = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

const state = { view: "home", q: "", homeFilter: "", logFilter: "", logs: {}, current: null, user: null };
const TOKEN_KEY = "lablog_token";
const USER_KEY = "lablog_user";

function readStore(k) { try { return localStorage.getItem(k); } catch { return null; } }
function clearSession() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* diabaikan */ } }
function logout() { clearSession(); location.replace("login.html"); }
const isKoor = () => state.user?.role === "koordinator";

// ------------------------------------------------------------------ util
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show" + (isError ? " error" : "");
  clearTimeout(t._t);
  t._t = setTimeout(() => (t.className = ""), 3200);
}
function modulNo(modul) {
  const m = /(\d+)/.exec(modul || "");
  return m ? Number(m[1]) : 0;
}
function modulShort(modul) {
  return (modul || "").split(" - ")[0];
}
function fmtTimeline(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  const jam = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${HARI_PANJANG[d.getDay()]}, ${d.getDate()} ${BULAN[d.getMonth()]}, ${jam}`;
}
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtTanggal(iso) {
  const [y, m, d] = (iso || "").split("-").map(Number);
  return y ? `${d} ${BULAN[m - 1].slice(0, 3)} ${y}` : iso;
}

// Satu shield per modul (gaya "badge" seperti dashboard referensi)
function shield(modul, cls = "shield") {
  const no = modulNo(modul);
  const st = MODUL_STYLE[no] || { fill: "#4a5568", label: "MODUL" };
  return `<svg class="${cls}" viewBox="0 0 48 56" aria-label="${esc(modul)}">
    <path d="M24 2 45 9v19c0 13-9 22-21 26C12 50 3 41 3 28V9z" fill="${st.fill}" stroke="#fff" stroke-width="3"/>
    <rect x="5" y="22" width="38" height="11" rx="2" fill="#fff"/>
    <text x="24" y="30.5" text-anchor="middle" font-size="7.5" font-weight="800" fill="${st.fill}" font-family="system-ui">${st.label}</text>
    <text x="24" y="17" text-anchor="middle" font-size="9" font-weight="800" fill="#fff" font-family="system-ui">M${no || "?"}</text>
    <circle cx="18" cy="41" r="1.6" fill="#fff"/><circle cx="24" cy="43" r="1.6" fill="#fff"/><circle cx="30" cy="41" r="1.6" fill="#fff"/>
  </svg>`;
}

// Wrapper fetch: update badge "Dilayani oleh" dari header X-Handled-By
async function api(path, options = {}) {
  const res = await fetch(API + path, {
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${readStore(TOKEN_KEY)}` },
    cache: "no-store",
    ...options,
  });
  if (res.status === 401) { logout(); throw new Error("Sesi berakhir, silakan login ulang"); }
  const by = res.headers.get("X-Handled-By");
  if (by) {
    $("#handled-by").textContent = by;
    const chip = $(".served");
    chip.classList.remove("flash"); void chip.offsetWidth; chip.classList.add("flash");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function rememberLogs(list) {
  list.forEach((l) => (state.logs[l.id] = l));
  return list;
}

async function fetchLogs({ status = "", sort = "id", limit = 100 } = {}) {
  const p = new URLSearchParams({ limit, sort });
  if (status) p.set("status", status);
  if (state.q) p.set("q", state.q);
  const { data } = await api("/logs?" + p);
  return rememberLogs(data);
}

// ------------------------------------------------------------------ stats cards
async function loadStats() {
  const week = $("#week-select").value;
  const s = await api(`/stats?week_offset=${week}`);

  // Kartu biru: kehadiran per hari
  const days = s.kehadiran.per_hari;
  const max = Math.max(1, ...days.map((d) => d.jumlah));
  $("#bars").innerHTML = days.map((d) => {
    const h = Math.round((d.jumlah / max) * 52) + 4;
    const cls = d.jumlah === 0 ? "zero" : d.jumlah < max / 2 ? "low" : "";
    const hari = HARI[new Date(d.tanggal + "T00:00:00").getDay()];
    return `<div class="bar" title="${d.tanggal}: ${d.jumlah} hadir"><i class="${cls}" style="height:${h}px"></i><span>${hari}</span></div>`;
  }).join("");
  const now = s.kehadiran.minggu_ini, prev = s.kehadiran.minggu_lalu;
  $("#hadir-total").textContent = now;
  const trend = $("#trend");
  if (prev === 0) {
    trend.textContent = now ? "▲ baru" : "–";
    trend.className = "trend";
  } else {
    const pct = Math.round(((now - prev) / prev) * 100);
    trend.textContent = `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)}%`;
    trend.className = "trend" + (pct < 0 ? " down" : "");
  }

  // Kartu ungu & gelap: per modul
  const modul = Object.keys(s.per_modul).sort();
  const pending = modul.filter((m) => s.per_modul[m]["Diajukan"] > 0);
  const done = modul.filter((m) => s.per_modul[m]["Diverifikasi"] > 0);
  $("#badges-pending").innerHTML = pending.length ? pending.slice(0, 4).map((m) => {
    const c = s.per_modul[m];
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    const pct = Math.round((c["Diverifikasi"] / total) * 100);
    return `<div class="mbadge" title="${esc(m)}: ${c["Diajukan"]} menunggu">${shield(m)}<span class="meter"><b style="width:${pct}%;background:${pct >= 50 ? "#36c05a" : "#f5b82e"}"></b></span></div>`;
  }).join("") : `<span class="empty-badges">Tidak ada yang menunggu</span>`;
  $("#badges-done").innerHTML = done.length ? done.slice(0, 4).map((m) =>
    `<div class="mbadge" title="${esc(m)}: ${s.per_modul[m]["Diverifikasi"]} terverifikasi">${shield(m)}<span class="check"><svg viewBox="0 0 24 24"><path d="m9.5 16.6-4.3-4.3 1.4-1.4 2.9 2.9 7.3-7.3 1.4 1.4z"/></svg></span></div>`
  ).join("") : `<span class="empty-badges">Belum ada</span>`;
  $("#pending-total").textContent = s.status["Diajukan"];
  $("#done-total").textContent = s.status["Diverifikasi"];

  // Badge navigasi & lonceng: koordinator -> menunggu verifikasi, asisten -> perlu revisi
  const n = s.status["Diajukan"];
  $("#nav-badge-verif").textContent = n;
  $("#nav-badge-verif").classList.toggle("zero", n === 0);
  const bell = isKoor() ? n : s.status["Perlu Revisi"];
  $("#bell-count").textContent = bell;
  $("#bell-count").classList.toggle("zero", bell === 0);
  $("#btn-bell").title = isKoor() ? "Logbook menunggu verifikasi" : "Logbook yang perlu kamu revisi";
}

// ------------------------------------------------------------------ cards & timeline
function logCard(l) {
  const st = STATUS_STYLE[l.status];
  return `<article class="card">
    <div class="card-top">
      <div>
        <div class="tags"><span class="tag">${esc(modulShort(l.modul))}</span><span class="tag s-${l.status.replace(" ", "-")}">${esc(l.status)}</span></div>
        <h4>${esc(l.materi)}</h4>
      </div>
      ${shield(l.modul, "shield-lg")}
    </div>
    <p>${l.kendala ? "Kendala: " + esc(l.kendala) : "Tidak ada kendala dilaporkan."}</p>
    <div class="who">${esc(l.nama_asisten)} · ${esc(l.sesi)} · ${fmtTanggal(l.tanggal)}</div>
    <div class="progress"><b style="width:${st.pct}%;background:${st.color}"></b></div>
    <div class="card-foot">
      <span class="stage">${st.stage}</span>
      <button class="link-btn" data-detail="${l.id}">Lihat detail
        <svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm.6 3.6L17 12l-4.4 4.4-1.4-1.4 2-2H7v-2h6.2l-2-2z"/></svg>
      </button>
    </div>
  </article>`;
}

function renderCards(el, list, emptyText) {
  el.innerHTML = list.length ? list.map(logCard).join("") : `<div class="empty">${emptyText}</div>`;
}

async function loadHome() {
  const sort = $("#home-sort").value;
  const [cards, recent] = await Promise.all([
    fetchLogs({ status: state.homeFilter, sort, limit: 6 }),
    fetchLogs({ sort: "updated", limit: 6 }),
  ]);
  renderCards($("#home-cards"), cards, state.q ? "Tidak ada logbook yang cocok dengan pencarian." : "Belum ada logbook. Mulai dari menu Presensi.");

  const label = isKoor()
    ? { "Draft": "Lihat detail", "Diajukan": "Verifikasi", "Perlu Revisi": "Lihat detail", "Diverifikasi": "Lihat detail" }
    : { "Draft": "Ajukan", "Diajukan": "Lihat detail", "Perlu Revisi": "Perbaiki logbook", "Diverifikasi": "Lihat detail" };
  $("#timeline").innerHTML = recent.length ? recent.map((l) => `
    <li>
      <div class="tl-date">${fmtTimeline(l.updated_at)}</div>
      <div class="tl-title">${esc(modulShort(l.modul))}: ${esc(l.materi)}</div>
      <div class="tl-sub">${esc(l.nama_asisten)} · ${esc(l.status)}</div>
      <button class="tl-btn" data-detail="${l.id}">${label[l.status]}</button>
    </li>`).join("") : `<li class="muted">Belum ada aktivitas.</li>`;
}

async function loadLogbook() {
  const list = await fetchLogs({ status: state.logFilter, sort: "updated", limit: 200 });
  renderCards($("#logbook-cards"), list, "Tidak ada logbook untuk filter ini.");
}

async function loadVerif() {
  const list = await fetchLogs({ status: "Diajukan", sort: "updated", limit: 200 });
  $("#verif-list").innerHTML = list.length ? list.map((l) => `
    <div class="verif-item">
      ${shield(l.modul, "shield-lg")}
      <div>
        <h4>${esc(l.materi)}</h4>
        <p>${esc(l.nama_asisten)} (${esc(l.nim)}) · ${esc(l.modul)} · ${esc(l.sesi)} · ${fmtTanggal(l.tanggal)}</p>
        <p>${l.kendala ? "Kendala: " + esc(l.kendala) : "Tidak ada kendala."}</p>
      </div>
      <div class="verif-actions">
        <button class="btn btn-ghost" data-detail="${l.id}">Detail</button>
        <button class="btn btn-warn" data-revisi="${l.id}">Minta revisi</button>
        <button class="btn btn-success" data-verify="${l.id}">Verifikasi</button>
      </div>
    </div>`).join("") : `<div class="empty">Tidak ada logbook yang menunggu verifikasi.</div>`;
}

async function loadAttendance() {
  const { data } = await api("/attendance");
  const q = state.q.toLowerCase();
  const rows = q ? data.filter((a) => `${a.nama_asisten} ${a.nim} ${a.modul}`.toLowerCase().includes(q)) : data;
  $("#attendance-body").innerHTML = rows.length ? rows.map((a) => `
    <tr>
      <td><strong>${esc(a.nama_asisten)}</strong><small>${esc(a.nim)}</small></td>
      <td>${esc(modulShort(a.modul))}<small>${esc((a.modul.split(" - ")[1]) || "")}</small></td>
      <td>${esc(a.sesi)}</td>
      <td>${fmtTanggal(a.tanggal)}</td>
      <td><span class="hadir ${esc(a.status_hadir)}">${esc(a.status_hadir)}</span></td>
    </tr>`).join("") : `<tr><td colspan="5" class="muted">Belum ada presensi.</td></tr>`;
}

// ------------------------------------------------------------------ actions
async function setStatus(id, status, catatan) {
  const body = { status };
  if (catatan) body.catatan_koreksi = catatan;
  const r = await api(`/logs/${id}/status`, { method: "PUT", body: JSON.stringify(body) });
  toast(r.message);
  return r.log;
}

let revisiTarget = null;
function askRevisi(id) {
  revisiTarget = id;
  $("#revisi-text").value = "";
  $("#dlg-revisi").showModal();
}
$("#btn-revisi-ok").addEventListener("click", async () => {
  const catatan = $("#revisi-text").value.trim();
  if (!catatan) return toast("Catatan koreksi wajib diisi", true);
  try {
    await setStatus(revisiTarget, "Perlu Revisi", catatan);
    $("#dlg-revisi").close();
    $("#dlg-detail").open && $("#dlg-detail").close();
    refresh();
  } catch (e) { toast(e.message, true); }
});

function openDetail(id) {
  const l = state.logs[id];
  if (!l) return;
  state.current = l;
  $("#dlg-tags").innerHTML = `<span class="tag">${esc(modulShort(l.modul))}</span><span class="tag s-${l.status.replace(" ", "-")}">${esc(l.status)}</span><span class="tag">${esc(l.status_hadir)}</span>`;
  $("#dlg-title").textContent = l.modul;
  $("#dlg-sub").textContent = `${l.nama_asisten} (${l.nim}) · ${l.sesi} · ${fmtTanggal(l.tanggal)}`;

  // Stepper alur status
  const idx = l.status === "Perlu Revisi" ? 1 : STATUS_FLOW.indexOf(l.status);
  $("#dlg-stepper").innerHTML = STATUS_FLOW.map((s, i) => {
    let cls = i < idx || l.status === "Diverifikasi" ? "done" : i === idx ? "current" : "";
    let name = s;
    if (i === 1 && l.status === "Perlu Revisi") { cls = "revisi"; name = "Perlu Revisi"; }
    const line = i < STATUS_FLOW.length - 1 ? `<span class="step-line ${i < idx || l.status === "Diverifikasi" ? "done" : ""}"></span>` : "";
    return `<span class="step ${cls}"><i>${cls === "done" ? "✓" : i + 1}</i>${name}</span>${line}`;
  }).join("");
  $("#dlg-koreksi").textContent = l.catatan_koreksi ? "Catatan koreksi: " + l.catatan_koreksi : "";

  const mine = l.nim === state.user.username;
  const editable = mine && (l.status === "Draft" || l.status === "Perlu Revisi");
  const f = $("#form-edit");
  f.materi.value = l.materi;
  f.kendala.value = l.kendala;
  f.materi.disabled = f.kendala.disabled = !editable;

  const canDelete = isKoor() || (mine && l.status !== "Diverifikasi");
  const btn = canDelete ? [`<button class="btn btn-danger" data-act="hapus">Hapus</button>`] : [];
  if (editable) {
    btn.push(`<button class="btn btn-ghost" data-act="simpan">Simpan perubahan</button>`);
    btn.push(`<button class="btn btn-primary" data-act="ajukan">${l.status === "Draft" ? "Ajukan" : "Ajukan ulang"}</button>`);
  } else if (l.status === "Diajukan" && isKoor()) {
    btn.push(`<button class="btn btn-warn" data-act="revisi">Minta revisi</button>`);
    btn.push(`<button class="btn btn-success" data-act="verifikasi">Verifikasi</button>`);
  }
  if (!btn.length) btn.push(`<span class="muted">${l.status === "Diajukan" ? "Menunggu verifikasi koordinator." : "Tidak ada aksi untuk logbook ini."}</span>`);
  $("#dlg-actions").innerHTML = btn.join("");
  $("#dlg-detail").showModal();
}

async function saveEdit(l) {
  const f = $("#form-edit");
  if (f.materi.value.trim() === l.materi && f.kendala.value.trim() === l.kendala) return;
  const r = await api(`/logs/${l.id}`, {
    method: "PUT",
    body: JSON.stringify({ materi: f.materi.value, kendala: f.kendala.value }),
  });
  toast(r.message);
}

$("#dlg-actions").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  const l = state.current;
  if (!act || !l) return;
  try {
    if (act === "hapus") {
      if (!confirm("Hapus presensi & logbook ini?")) return;
      const r = await api(`/logs/${l.id}`, { method: "DELETE" });
      toast(r.message);
    } else if (act === "simpan") {
      await saveEdit(l);
    } else if (act === "ajukan") {
      await saveEdit(l);
      await setStatus(l.id, "Diajukan");
    } else if (act === "verifikasi") {
      await setStatus(l.id, "Diverifikasi");
    } else if (act === "revisi") {
      return askRevisi(l.id);
    }
    $("#dlg-detail").close();
    refresh();
  } catch (err) { toast(err.message, true); }
});

// Delegasi klik global: detail, verifikasi cepat, revisi cepat, tutup dialog
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-detail],[data-verify],[data-revisi],[data-close],[data-open]");
  if (!t) return;
  if (t.dataset.detail) openDetail(Number(t.dataset.detail));
  else if (t.dataset.revisi) askRevisi(Number(t.dataset.revisi));
  else if (t.dataset.open) location.hash = t.dataset.open;
  else if (t.hasAttribute("data-close")) t.closest("dialog").close();
  else if (t.dataset.verify) {
    try { await setStatus(Number(t.dataset.verify), "Diverifikasi"); refresh(); }
    catch (err) { toast(err.message, true); }
  }
});

$("#form-presensi").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  try {
    const r = await api("/attendance", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    toast(r.message);
    const keep = { nama_asisten: form.nama_asisten.value, nim: form.nim.value };
    form.reset();
    if (!isKoor()) { form.nama_asisten.value = keep.nama_asisten; form.nim.value = keep.nim; }
    form.tanggal.value = localDate();
    refresh();
  } catch (err) { toast(err.message, true); }
});

// ------------------------------------------------------------------ load balancer page
$("#btn-lb").addEventListener("click", async () => {
  const n = Number($("#lb-count").value);
  const btn = $("#btn-lb");
  btn.disabled = true;
  const counts = {}, seq = [];
  const color = {};
  for (let i = 0; i < n; i++) {
    try {
      const res = await fetch(`${API}/health?i=${i}`, { cache: "no-store" });
      const id = res.headers.get("X-Handled-By") || "?";
      counts[id] = (counts[id] || 0) + 1;
      if (!(id in color)) color[id] = LB_COLORS[Object.keys(color).length % LB_COLORS.length];
      seq.push(id);
      $("#handled-by").textContent = id;
    } catch { seq.push("error"); }
    renderLb(counts, seq, color, n);
  }
  btn.disabled = false;
});

function renderLb(counts, seq, color, n) {
  const ids = Object.keys(counts);
  $("#lb-summary").textContent = `${seq.length}/${n} request · ${ids.length} replika melayani`;
  $("#lb-bars").innerHTML = ids.map((id) => `
    <div class="lb-row"><code>${esc(id)}</code>
      <div class="lb-track"><b style="width:${(counts[id] / seq.length) * 100}%;background:${color[id]}"></b></div>
      <span>${counts[id]} req</span></div>`).join("");
  $("#lb-seq").innerHTML = seq.map((id) => `<span style="background:${color[id] || "#999"}">${esc(id.slice(0, 6))}</span>`).join("");
}

// ------------------------------------------------------------------ router & refresh
async function refresh() {
  try {
    const jobs = [loadStats()];
    if (state.view === "home") jobs.push(loadHome());
    if (state.view === "logbook") jobs.push(loadLogbook());
    if (state.view === "verifikasi") jobs.push(loadVerif());
    if (state.view === "presensi") jobs.push(loadAttendance());
    await Promise.all(jobs);
  } catch (e) {
    toast("Gagal memuat data: " + e.message, true);
  }
}

function route() {
  const view = (location.hash || "#home").slice(1);
  state.view = $(`#view-${view}`) ? view : "home";
  if (state.view === "verifikasi" && !isKoor()) state.view = "home";
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${state.view}`));
  $$(".nav-link").forEach((a) => a.classList.toggle("active", a.dataset.view === state.view));
  refresh();
}
window.addEventListener("hashchange", route);

function bindTabs(containerId, key) {
  $(`#${containerId}`).addEventListener("click", (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    $$(`#${containerId} .tab`).forEach((t) => t.classList.toggle("active", t === tab));
    state[key] = tab.dataset.filter;
    refresh();
  });
}
bindTabs("home-tabs", "homeFilter");
bindTabs("logbook-tabs", "logFilter");
$("#week-select").addEventListener("change", loadStats);
$("#home-sort").addEventListener("change", loadHome);
$("#btn-bell").addEventListener("click", () => {
  if (isKoor()) { location.hash = "verifikasi"; return; }
  state.logFilter = "Perlu Revisi";
  $$("#logbook-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.filter === "Perlu Revisi"));
  location.hash = "logbook";
  if (state.view === "logbook") refresh();
});

// Menu user + keluar
$("#user-btn").addEventListener("click", (e) => { e.stopPropagation(); $("#user-dropdown").hidden = !$("#user-dropdown").hidden; });
document.addEventListener("click", (e) => { if (!e.target.closest(".user-menu")) $("#user-dropdown").hidden = true; });
$("#btn-logout").addEventListener("click", logout);

function applyUser(u) {
  state.user = u;
  document.body.classList.remove("role-asisten", "role-koordinator");
  document.body.classList.add(`role-${u.role}`);
  const initials = u.nama.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  $("#avatar").textContent = initials;
  $("#user-name").textContent = u.nama;
  $("#user-role").textContent = u.role === "koordinator" ? "Koordinator lab" : "Asisten";
  $("#ud-name").textContent = u.nama;
  $("#ud-sub").textContent = u.role === "koordinator" ? `@${u.username} · Koordinator` : `NIM ${u.username} · Asisten`;
  $("#greet").textContent = u.role === "koordinator"
    ? `Halo, ${u.nama}. Pantau logbook semua asisten dan verifikasi yang diajukan.`
    : `Halo, ${u.nama.split(" ")[0]}. Ini ringkasan presensi dan logbook kamu.`;
  $("#hadir-label").textContent = u.role === "koordinator" ? "kehadiran asisten" : "sesi kamu hadir";
  const f = $("#form-presensi");
  if (u.role === "asisten") {
    f.nama_asisten.value = u.nama; f.nim.value = u.username;
    f.nama_asisten.readOnly = f.nim.readOnly = true;
  }
}

let searchTimer;
$("#search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.q = e.target.value.trim(); refresh(); }, 250);
});

// init
const today = new Date();
$("#promo-date").textContent = `${HARI_PANJANG[today.getDay()]}, ${today.getDate()} ${BULAN[today.getMonth()]}`;
$("#form-presensi").tanggal.value = localDate();

(async function init() {
  try {
    const cached = JSON.parse(readStore(USER_KEY) || "null");
    if (cached) applyUser(cached);
    const { user } = await api("/auth/me");
    applyUser(user);
    route();
  } catch (e) {
    toast(e.message, true);
  }
})();
