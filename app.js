// ============================================
// KONFIGURASI SUPABASE
// ============================================
const SUPABASE_URL = "https://yujvcpdhntanncxzopds.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_rt-7MMR2Kk4CFaObF4BcGA_0lL_QBbB";
const NIP_DOMAIN = "agungtex.com";

const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});

let currentUser = null;
let currentPos = null;
let watchId = null; 
let kantor = { lat: -7.544, lng: 110.891, radius: 50, nama: "Kantor" };

const SHIFT_NORMAL = {
  id: null,
  nama_shift: "Normal",
  jam_masuk: "08:00:00",
  jam_pulang: "16:00:00",
  lintas_hari: false
};

setInterval(() => {
  const clock = document.getElementById("clock");
  if (clock) clock.textContent = new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" });
}, 1000);

function getTodayWIB() { return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }); }
function getCurrentTimeWIB() { return new Date().toLocaleTimeString("en-GB", { hour12: false, timeZone: "Asia/Jakarta" }); }
function getStartOfDayWIB(tgl) { return new Date(`${tgl}T00:00:00+07:00`).toISOString(); }
function getEndOfDayWIB(tgl) { return new Date(`${tgl}T23:59:59.999+07:00`).toISOString(); }

function getDeviceId() {
  let id = localStorage.getItem("device_id");
  if (!id) {
    id = "dev-" + Math.random().toString(36).substr(2, 9) + Date.now().toString(36);
    localStorage.setItem("device_id", id);
  }
  return id;
}

// ============================================
// LOGIN & AUTENTIKASI
// ============================================
async function login() {
  const nip = document.getElementById("nipInput").value.trim();
  const password = document.getElementById("password").value;
  const btn = document.getElementById("btnLogin");
  const err = document.getElementById("loginError");

  if (!nip || !password) { err.textContent = "NIP dan password wajib diisi"; return; }

  const email = `${nip}@${NIP_DOMAIN}`;
  btn.disabled = true; btn.textContent = "Memproses..."; err.textContent = "";

  // 1. Login Auth
  const { data, error } = await db.auth.signInWithPassword({ email, password });

  if (error) {
    err.textContent = error.message.includes("Invalid") ? "NIP atau password salah" : error.message;
    btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
  }

  // 2. Ambil Profil
  const { data: profile, error: profError } = await db.from("users").select("*").eq("id", data.user.id).maybeSingle();

  if (profError || !profile) {
    alert("Profil belum terdaftar di sistem / RLS terblokir.");
    await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
  }

  const deviceId = getDeviceId();

  // 3. PENGECEKAN DEVICE (Bypass untuk Admin, HR, Manager)
  const bypassRoles = ['admin', 'hr', 'manager'];
  
  if (!bypassRoles.includes(profile.role)) {
    // A. Cek apakah HP ini dipakai user lain
    const { data: existingDevice } = await db.from("users").select("id, nama").eq("device_id", deviceId).neq("id", data.user.id).limit(1);
    if (existingDevice && existingDevice.length > 0) {
      alert(`🚫 AKSES DITOLAK!\n\nHP ini sudah terdaftar dan dikunci oleh (${existingDevice[0].nama}).`);
      await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
    }

    // B. Cek apakah akun ini pernah login di HP lain
    if (profile.device_id && profile.device_id !== deviceId) {
      alert("🚫 AKSES DITOLAK!\n\nAkun Anda terdeteksi digunakan di perangkat lain. Hubungi Admin untuk mereset.");
      await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
    }

    // C. Kunci HP (Update Device ID)
    if (!profile.device_id) {
      const { error: errUpdate } = await db.from("users").update({ device_id: deviceId }).eq("id", data.user.id);
      if (errUpdate) {
        alert("Gagal mengunci HP: " + errUpdate.message);
        await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
      }
      profile.device_id = deviceId;
    }
  }

  // 4. Sukses Login
  currentUser = profile;
  btn.disabled = false; btn.textContent = "Masuk Sistem";
  startAppSession();
}

// ============================================
// SESSION & UI
// ============================================
async function startAppSession() {
  document.getElementById("userName").textContent = currentUser.nama;
  document.getElementById("userNip").textContent = `NIP: ${currentUser.nip} | ${currentUser.role.toUpperCase()}`;
  document.getElementById("loginSection").classList.add("hidden");
  document.getElementById("mainSection").classList.remove("hidden");
  
  await loadKantor();
  await loadShiftHariIni();
  startWatchLocation(); 
  loadHistory();
  await cekStatusTombolAbsen();
}

async function logout() {
  if (!confirm("Yakin ingin keluar?")) return;
  if (watchId) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  await db.auth.signOut();
  currentUser = null; currentPos = null;
  document.getElementById("loginSection").classList.remove("hidden");
  document.getElementById("mainSection").classList.add("hidden");
  document.getElementById("nipInput").value = "";
  document.getElementById("password").value = "";
}

db.auth.getSession().then(async ({ data: { session } }) => {
  if (session?.user) {
    const { data: profile } = await db.from("users").select("*").eq("id", session.user.id).maybeSingle();
    if (profile) { currentUser = profile; startAppSession(); }
  }
});

async function cekStatusTombolAbsen() {
  if (!currentUser) return;
  const btnIn = document.getElementById("btnCheckIn"), btnOut = document.getElementById("btnCheckOut"), statusText = document.getElementById("statusAbsenHariIni");
  
  const { data: absensiHariIni } = await db.from("absensi").select("type").eq("uid", currentUser.id).gte("waktu", getStartOfDayWIB(getTodayWIB())).lte("waktu", getEndOfDayWIB(getTodayWIB()));
  const sudahIn = absensiHariIni?.some(a => a.type === "in");
  const sudahOut = absensiHariIni?.some(a => a.type === "out");

  if (sudahIn && sudahOut) { btnIn.style.display = "none"; btnOut.style.display = "none"; statusText.textContent = "✅ Absensi selesai."; statusText.style.color = "#059669"; }
  else if (sudahIn) { btnIn.style.display = "none"; btnOut.style.display = "block"; statusText.textContent = "🕐 Sedang bekerja."; }
  else { btnIn.style.display = "block"; btnOut.style.display = "none"; statusText.textContent = "Silakan Check-In."; }
}

async function loadKantor() { const { data } = await db.from("kantor").select("*").eq("id", 1).maybeSingle(); if (data) kantor = data; }

function startWatchLocation() {
  const status = document.getElementById("locationStatus");
  if (!navigator.geolocation) { status.textContent = "❌ GPS tidak didukung"; return; }
  status.innerHTML = `<span style="display:inline-block; width:12px; height:12px; border:2px solid rgba(0,0,0,0.2); border-top-color:#3b82f6; border-radius:50%; animation:spin 0.8s linear infinite; margin-right:6px;"></span> Mencari sinyal...`;
  
  if (watchId) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition((pos) => {
    currentPos = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
    renderLocation();
  }, (err) => { status.textContent = `❌ Gagal: ${err.message}`; status.style.color = "red"; }, { enableHighAccuracy: true, timeout: 10000 });
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function renderLocation() {
  if (!currentPos) return;
  const statusEl = document.getElementById("locationStatus");
  if (currentPos.acc <= 3) { statusEl.innerHTML = "❌ <b>Fake GPS Terdeteksi</b>"; statusEl.style.color = "red"; currentPos = null; return; }
  if (currentPos.acc > 30) { statusEl.innerHTML = "⚠️ <b>Sinyal GPS Lemah</b>"; statusEl.style.color = "#f59e0b"; currentPos = null; return; }
  
  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  const dalam = jarak <= kantor.radius;
  statusEl.style.color = "inherit";
  document.getElementById("distance").textContent = `Jarak: ${jarak.toFixed(0)}m ${dalam ? "✅" : "❌"}`;
  statusEl.textContent = dalam ? "✅ Di area kantor" : "⚠️ Di luar area";
}

async function loadShiftHariIni() {
  if (!currentUser) return;
  const { data: row } = await db.from("jadwal_shift").select("shift_id, is_libur").eq("uid", currentUser.id).eq("tanggal", getTodayWIB()).maybeSingle();
  let info = `Normal (08:00–16:00)`;
  if (row?.shift_id) { const { data: s } = await db.from("shift").select("*").eq("id", row.shift_id).single(); if (s) info = `${s.nama_shift} (${s.jam_masuk.slice(0,5)}–${s.jam_pulang.slice(0,5)})`; }
  if (row?.is_libur) info = "Libur";
  document.getElementById("shiftInfo").textContent = `Shift: ${info}`;
}

async function absen(type) {
  if (!currentPos) return alert("Lokasi belum valid.");
  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) return alert(`📍 DI LUAR AREA KANTOR (${jarak.toFixed(0)}m)`);

  const todayStr = getTodayWIB();
  let shiftId = null, jadwalShift = SHIFT_NORMAL, isLibur = false;
  const { data: rowJadwal } = await db.from("jadwal_shift").select("shift_id, is_libur").eq("uid", currentUser.id).eq("tanggal", todayStr).maybeSingle();

  if (rowJadwal) {
    isLibur = rowJadwal.is_libur === true;
    if (rowJadwal.shift_id) { const { data: detail } = await db.from("shift").select("*").eq("id", rowJadwal.shift_id).single(); if (detail) { shiftId = detail.id; jadwalShift = detail; } }
  }
  if (isLibur) return alert("📅 Hari ini Anda Libur.");

  const currentTimeWIB = getCurrentTimeWIB();
  let statusMasuk = "Tepat Waktu", menitTerlambat = 0;

  if (type === "in" && currentTimeWIB > jadwalShift.jam_masuk) {
    statusMasuk = "Terlambat"; menitTerlambat = ((parseInt(currentTimeWIB.slice(0,2))*60)+parseInt(currentTimeWIB.slice(3,5))) - ((parseInt(jadwalShift.jam_masuk.slice(0,2))*60)+parseInt(jadwalShift.jam_masuk.slice(3,5)));
  }

  const { error: errInsert } = await db.from("absensi").insert({
    uid: currentUser.id, type, lat: currentPos.lat, lng: currentPos.lng, jarak: Math.round(jarak), kantor: kantor.nama, shift_id: shiftId, status_masuk: statusMasuk, menit_terlambat: menitTerlambat
  });

  if (errInsert) return alert("Gagal absen: " + errInsert.message);
  alert(`✅ ${type === "in" ? "Check-In" : "Check-Out"} Berhasil!`);
  loadHistory(); cekStatusTombolAbsen();
}

async function loadHistory() {
  if (!currentUser) return;
  const container = document.getElementById("history");
  const { data } = await db.from("absensi").select("*").eq("uid", currentUser.id).order("waktu", { ascending: false }).limit(10);
  
  if (!data || data.length === 0) { container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Belum ada riwayat</p>"; return; }
  container.innerHTML = data.map(h => `<div class="history-item ${h.type}"><div class="history-left">${h.type === "in" ? "✅ In" : "🚪 Out"}</div><div class="history-center">${h.status_masuk === 'Terlambat' ? `<span class="badge-warn">⚠ ${h.menit_terlambat}m</span>` : ''}</div><div class="history-right">${new Date(h.waktu).toLocaleDateString("id-ID", { day: '2-digit', month: 'short' })} • ${new Date(h.waktu).toLocaleTimeString("id-ID", { hour: '2-digit', minute: '2-digit' })}</div></div>`).join("");
}

function bukaModalPassword() { document.getElementById("modalPassword").style.display = "flex"; }
function tutupModalPassword() { document.getElementById("modalPassword").style.display = "none"; }
async function gantiPassword() {
  const oldP = document.getElementById("oldPass").value, newP = document.getElementById("newPass").value, confP = document.getElementById("confirmPass").value;
  const msg = document.getElementById("passMsg");
  if (newP.length < 6 || newP !== confP) { msg.style.color = "#ef4444"; msg.textContent = "Cek kembali isian Anda."; return; }
  const { error: errV } = await db.auth.signInWithPassword({ email: `${currentUser.nip}@${NIP_DOMAIN}`, password: oldP });
  if (errV) { msg.style.color = "#ef4444"; msg.textContent = "Password lama salah"; return; }
  await db.auth.updateUser({ password: newP });
  msg.style.color = "#10b981"; msg.textContent = "✅ Password diubah!"; setTimeout(() => tutupModalPassword(), 1500);
}
