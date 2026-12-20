// Halaman login & daftar LabLog
const $ = (s) => document.querySelector(s);
const TOKEN_KEY = "lablog_token";
const USER_KEY = "lablog_user";

function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show" + (isError ? " error" : "");
  clearTimeout(t._t);
  t._t = setTimeout(() => (t.className = ""), 3200);
}

function store(key, value) {
  try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* storage diblokir */ }
}
function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

// Sudah login? langsung ke dashboard
if (read(TOKEN_KEY)) location.replace("index.html");

async function post(path, body) {
  const res = await fetch("/api" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  $("#handled-by").textContent = res.headers.get("X-Handled-By") || "-";
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function masuk(data) {
  store(TOKEN_KEY, data.token);
  store(USER_KEY, JSON.stringify(data.user));
  toast(data.message);
  setTimeout(() => location.replace("index.html"), 400);
}

function showTab(name) {
  document.querySelectorAll(".auth-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  $("#form-login").hidden = name !== "login";
  $("#form-register").hidden = name !== "register";
  (name === "login" ? $("#form-login [name=username]") : $("#form-register [name=nama]")).focus();
}

document.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tab]");
  if (tab) { e.preventDefault(); showTab(tab.dataset.tab); }
  const eye = e.target.closest(".pw-toggle");
  if (eye) {
    const input = eye.parentElement.querySelector("input");
    input.type = input.type === "password" ? "text" : "password";
    eye.textContent = input.type === "password" ? "Lihat" : "Sembunyi";
  }
});

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    masuk(await post("/auth/login", { username: f.username.value.trim(), password: f.password.value }));
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

$("#form-register").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector("button[type=submit]");
  if (f.password.value !== f.password2.value) return toast("Konfirmasi password tidak sama", true);
  btn.disabled = true;
  try {
    masuk(await post("/auth/register", { nama: f.nama.value.trim(), username: f.username.value.trim(), password: f.password.value }));
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

if (location.hash === "#daftar") showTab("register");
