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
let watchId = null; // ID untuk pelacakan GPS realtime
let kantor = { lat: -7.544, lng: 110.891, radius: 50, nama: "Kantor" };

const SHIFT_NORMAL = {
  id: null,
  nama_shift: "Normal",
  jam_masuk: "08:00:00",
  jam_pulang: "16:00:00",
  lintas_hari: false
};

// Jam Realtime
setInterval(() => {
  const clock = document.getElementById("clock");
  if (clock) clock.textContent = new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" });
}, 1000);

// Helper Waktu
function getTodayWIB() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}
function getCurrentTimeWIB() {
  return new Date().toLocaleTimeString("en-GB", { hour12: false, timeZone: "Asia/Jakarta" });
}
function getStartOfDayWIB(tgl) {
  return new Date(`${tgl}T00:00:00+07:00`).toISOString();
}
function getEndOfDayWIB(tgl) {
  return new Date(`${tgl}T23:59:59.999+07:00`).toISOString();
}

// Device ID (Mencegah 1 HP dipakai 2 akun)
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

  if (!nip || !password) {
    err.textContent = "NIP dan password wajib diisi";
    return;
  }

  const email = `${nip}@${NIP_DOMAIN}`;
  btn.disabled = true;
  btn.textContent = "Memproses...";
  err.textContent = "";

  // 1. Login Auth
  const { data, error } = await db.auth.signInWithPassword({ email, password });

  if (error) {
    err.textContent = error.message.includes("Invalid") ? "NIP atau password salah" : error.message;
    btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
  }

  // 2. Ambil Profil Terlebih Dahulu
  const { data: profile, error: profError } = await db.from("users").select("*").eq("id", data.user.id).maybeSingle();

  if (profError) {
    alert("Error Database: " + profError.message + "\nKemungkinan tabel users terblokir RLS.");
    await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
  }

  if (!profile) {
    alert("Profil belum terdaftar di sistem.\n\nHubungi Admin untuk memasukkan data Anda.");
    await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
  }

  const deviceId = getDeviceId();

  // ========================================================
  // 🛡️ PENGECEKAN DEVICE (Bypass untuk Admin, HR, Manager)
  // ========================================================
  const bypassRoles = ['admin', 'hr', 'manager']; // Role yang bebas login dari mana saja
  
  if (!bypassRoles.includes(profile.role)) {
    // A. Cek apakah HP ini sudah dipakai user lain
    const { data: existingDevice, error: errDevice } = await db
      .from("users").select("id, nama").eq("device_id", deviceId).neq("id", data.user.id).limit(1);

    if (errDevice) {
      alert("Error cek perangkat: " + errDevice.message);
      await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
    }

    if (existingDevice && existingDevice.length > 0) {
      alert(`🚫 AKSES DITOLAK!\n\nHP ini sudah terdaftar dan dikunci oleh karyawan lain (${existingDevice[0].nama}).\n\n1 HP hanya boleh digunakan untuk 1 akun.`);
      await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
    }

    // B. Cek apakah akun ini pernah login di HP lain
    if (profile.device_id && profile.device_id !== deviceId) {
      alert("🚫 AKSES DITOLAK!\n\nAkun Anda terdeteksi digunakan di perangkat lain. Hubungi Admin untuk mereset perangkat.");
      await db.auth.signOut(); btn.disabled = false; btn.textContent = "Masuk Sistem"; return;
    }

    // C. Kunci HP untuk Karyawan
    if (!profile.device_id) {
      await db.from("users").update({ device_id: deviceId }).eq("id", data.user.id);
      profile.device_id = deviceId;
    }
  }
  // ========================================================

  // 3. Sukses Login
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
  startWatchLocation(); // Memulai pelacakan lokasi secara realtime
  loadHistory();
  await cekStatusTombolAbsen();
}

async function logout() {
  if (!confirm("Yakin ingin keluar?")) return;
  
  // Hentikan pelacakan GPS untuk menghemat baterai
  if (watchId) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  
  await db.auth.signOut();
  currentUser = null; 
  currentPos = null;
  
  document.getElementById("loginSection").classList.remove("hidden");
  document.getElementById("mainSection").classList.add("hidden");
  document.getElementById("nipInput").value = "";
  document.getElementById("password").value = "";
}

// Auto-login jika sesi masih ada (Refresh halaman)
db.auth.getSession().then(async ({ data: { session } }) => {
  if (session?.user) {
    const { data: profile } = await db.from("users").select("*").eq("id", session.user.id).maybeSingle();
    if (profile) {
      currentUser = profile;
      startAppSession();
    }
  }
});

// ============================================
// FITUR ABSENSI & UI
// ============================================
async function cekStatusTombolAbsen() {
  if (!currentUser) return;
  const btnIn = document.getElementById("btnCheckIn");
  const btnOut = document.getElementById("btnCheckOut");
  const statusText = document.getElementById("statusAbsenHariIni");
  if (!btnIn || !btnOut || !statusText) return;

  const startOfDay = getStartOfDayWIB(getTodayWIB());
  const endOfDay   = getEndOfDayWIB(getTodayWIB());

  const { data: absensiHariIni } = await db.from("absensi").select("type")
    .eq("uid", currentUser.id).gte("waktu", startOfDay).lte("waktu", endOfDay);

  const sudahCheckIn = absensiHariIni?.some(a => a.type === "in");
  const sudahCheckOut = absensiHariIni?.some(a => a.type === "out");

  if (sudahCheckIn && sudahCheckOut) {
    btnIn.style.display = "none"; btnOut.style.display = "none";
    statusText.textContent = "✅ Absensi hari ini sudah selesai."; statusText.style.color = "#059669";
  } else if (sudahCheckIn && !sudahCheckOut) {
    btnIn.style.display = "none"; btnOut.style.display = "block";
    statusText.textContent = "🕐 Anda sedang bekerja. Jangan lupa Check-Out."; statusText.style.color = "#475569";
  } else {
    btnIn.style.display = "block"; btnOut.style.display = "none";
    statusText.textContent = "Silakan lakukan Check-In untuk memulai."; statusText.style.color = "#475569";
  }
}

async function loadKantor() {
  const { data } = await db.from("kantor").select("*").eq("id", 1).maybeSingle();
  if (data) kantor = data;
}

// ============================================
// GPS (REALTIME WATCH & ANTI-FAKE)
// ============================================
function startWatchLocation() {
  const status = document.getElementById("locationStatus");
  if (!navigator.geolocation) {
    if(status) status.textContent = "❌ Browser tidak mendukung GPS";
    return;
  }

  // Tampilkan loading berputar
  if (status) status.innerHTML = `<span style="display:inline-block; width:12px; height:12px; border:2px solid rgba(0,0,0,0.2); border-top-color:#3b82f6; border-radius:50%; animation:spin 0.8s linear infinite; margin-right:6px;"></span> Mencari sinyal...`;

  if (watchId) navigator.geolocation.clearWatch(watchId);

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      currentPos = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        acc: pos.coords.accuracy
      };
      renderLocation();
    },
    (err) => { 
      if(status) {
        status.textContent = `❌ Gagal: ${err.message}`; 
        status.style.color = "red";
      }
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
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
  
  // Anti Fake GPS: Tolak jika akurasi terlalu sempurna (0-3 meter)
  if (currentPos.acc <= 3 && currentPos.acc !== null) {
    statusEl.innerHTML = "❌ <b>Terdeteksi Fake GPS (Akurasi Palsu).</b>";
    statusEl.style.color = "red";
    document.getElementById("coords").textContent = "";
    document.getElementById("distance").textContent = "-";
    currentPos = null;
    return;
  }

  // Tolak jika sinyal terlalu buruk (>30m)
  if (currentPos.acc > 30) {
    statusEl.innerHTML = "⚠️ <b>Sinyal GPS Lemah.</b><br>Cari area terbuka.";
    statusEl.style.color = "#f59e0b";
    currentPos = null;
    return;
  }

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  const dalam = jarak <= kantor.radius;

  statusEl.style.color = "inherit";
  document.getElementById("coords").textContent = `Lat: ${currentPos.lat.toFixed(6)}, Lng: ${currentPos.lng.toFixed(6)} (±${Math.round(currentPos.acc)}m)`;
  document.getElementById("distance").textContent = `Jarak dari ${kantor.nama}: ${jarak.toFixed(0)}m ${dalam ? "✅" : "❌"}`;
  statusEl.textContent = dalam ? "✅ Anda berada di area kantor" : "⚠️ Anda di luar area kantor";
}

async function loadShiftHariIni() {
  if (!currentUser) return;
  const { data: row } = await db.from("jadwal_shift").select("shift_id, is_libur").eq("uid", currentUser.id).eq("tanggal", getTodayWIB()).maybeSingle();
  let info = `${SHIFT_NORMAL.nama_shift} (${SHIFT_NORMAL.jam_masuk.slice(0,5)}–${SHIFT_NORMAL.jam_pulang.slice(0,5)})`;
  
  if (row?.shift_id) {
    const { data: s } = await db.from("shift").select("nama_shift, jam_masuk, jam_pulang").eq("id", row.shift_id).single();
    if (s) info = `${s.nama_shift} (${s.jam_masuk.slice(0,5)}–${s.jam_pulang.slice(0,5)})`;
  }
  if (row?.is_libur) info = "Libur";

  document.getElementById("shiftInfo").textContent = `Shift: ${info}`;
}

async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum valid. Pastikan GPS menyala dan akurasi baik.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) return alert(`📍 DI LUAR AREA KANTOR (${jarak.toFixed(0)}m)`);

  const todayStr = getTodayWIB();
  
  if (type === "in") {
    const yesterday = new Date(todayStr + "T00:00:00+07:00"); yesterday.setDate(yesterday.getDate() - 1);
    const tglKemarin = yesterday.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const { data: absenKemarin } = await db.from("absensi").select("type").eq("uid", currentUser.id).gte("waktu", getStartOfDayWIB(tglKemarin)).lte("waktu", getEndOfDayWIB(tglKemarin));
    
    if (absenKemarin?.some(a => a.type === "in") && !absenKemarin?.some(a => a.type === "out")) {
      return alert(`⛔ CHECK-IN DITOLAK\nAnda belum Check-Out kemarin (${tglKemarin}).`);
    }
  }

  let shiftId = null, jadwalShift = SHIFT_NORMAL, isLibur = false;
  const { data: rowJadwal } = await db.from("jadwal_shift").select("shift_id, is_libur").eq("uid", currentUser.id).eq("tanggal", todayStr).maybeSingle();

  if (rowJadwal) {
    isLibur = rowJadwal.is_libur === true;
    if (rowJadwal.shift_id) {
      const { data: detail } = await db.from("shift").select("*").eq("id", rowJadwal.shift_id).single();
      if (detail) { shiftId = detail.id; jadwalShift = detail; }
    }
  }
  if (isLibur) return alert("📅 Hari ini Anda Libur.");

  const currentTimeWIB = getCurrentTimeWIB();
  let statusMasuk = "Tepat Waktu", menitTerlambat = 0, statusPulang = null, menitPulangCepat = 0;

  if (type === "in" && currentTimeWIB > jadwalShift.jam_masuk) {
    statusMasuk = "Terlambat";
    const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
    const [jamM, menitM] = jadwalShift.jam_masuk.split(':').map(Number);
    menitTerlambat = ((jamC * 60) + menitC) - ((jamM * 60) + menitM);
  }

  if (type === "out") {
    let isPulangCepat = false;
    if (jadwalShift.lintas_hari) {
        const totalCurrent = parseInt(currentTimeWIB.split(':')[0])*60 + parseInt(currentTimeWIB.split(':')[1]);
        const totalMasuk = parseInt(jadwalShift.jam_masuk.split(':')[0])*60 + parseInt(jadwalShift.jam_masuk.split(':')[1]);
        const totalPulang = parseInt(jadwalShift.jam_pulang.split(':')[0])*60 + parseInt(jadwalShift.jam_pulang.split(':')[1]);
        if (totalCurrent >= totalMasuk && totalCurrent < totalPulang) isPulangCepat = true;
    } else if (currentTimeWIB < jadwalShift.jam_pulang) {
        isPulangCepat = true;
    }

    if (isPulangCepat) {
      const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
      const [jamP, menitP] = jadwalShift.jam_pulang.split(':').map(Number);
      menitPulangCepat = ((jamP * 60) + menitP) - ((jamC * 60) + menitC);
      if (jadwalShift.lintas_hari && menitPulangCepat < 0) menitPulangCepat += 24 * 60;
      statusPulang = "Pulang Cepat";
      if (!confirm(`⚠️ PULANG CEPAT (${menitPulangCepat} menit lebih awal). Lanjutkan?`)) return;
    }
  }

  const { error: errInsert } = await db.from("absensi").insert({
    uid: currentUser.id, type, lat: currentPos.lat, lng: currentPos.lng,
    jarak: Math.round(jarak), kantor: kantor.nama, shift_id: shiftId, 
    status_masuk: statusMasuk, menit_terlambat: menitTerlambat,
    status_pulang: statusPulang, menit_pulang_cepat: menitPulangCepat
  });

  if (errInsert) {
    alert("Gagal menyimpan absen: " + errInsert.message);
    return;
  }

  alert(`✅ ${type === "in" ? "Check-In" : "Check-Out"} Berhasil!`);
  loadHistory(); cekStatusTombolAbsen();
}

// ============================================
// RIWAYAT
// ============================================
async function loadHistory() {
  if (!currentUser) return;
  const container = document.getElementById("history");
  container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Memuat...</p>";

  const { data } = await db.from("absensi").select("*").eq("uid", currentUser.id).order("waktu", { ascending: false }).limit(10);

  if (!data || data.length === 0) { container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Belum ada riwayat</p>"; return; }

  container.innerHTML = data.map(h => {
    let badge = h.status_masuk === 'Terlambat' ? `<span class="badge-warn">⚠ ${h.menit_terlambat || 0}m</span>` 
              : h.status_pulang === 'Pulang Cepat' ? `<span class="badge-warn-out">⚠ ${h.menit_pulang_cepat || 0}m</span>` : "";
    const tgl = new Date(h.waktu).toLocaleDateString("id-ID", { day: '2-digit', month: 'short', timeZone: "Asia/Jakarta" });
    const jam = new Date(h.waktu).toLocaleTimeString("id-ID", { hour: '2-digit', minute: '2-digit', timeZone: "Asia/Jakarta" });
    return `<div class="history-item ${h.type}"><div class="history-left">${h.type === "in" ? "✅ In" : "🚪 Out"}</div><div class="history-center">${badge}</div><div class="history-right">${tgl} • ${jam}</div></div>`;
  }).join("");
}

// ============================================
// GANTI PASSWORD
// ============================================
function bukaModalPassword() {
  document.getElementById("modalPassword").style.display = "flex";
  document.getElementById("oldPass").value = ""; document.getElementById("newPass").value = "";
  document.getElementById("confirmPass").value = ""; document.getElementById("passMsg").textContent = "";
}

function tutupModalPassword() { document.getElementById("modalPassword").style.display = "none"; }

async function gantiPassword() {
  const oldPass = document.getElementById("oldPass").value;
  const newPass = document.getElementById("newPass").value;
  const confirmPass = document.getElementById("confirmPass").value;
  const msg = document.getElementById("passMsg"); const btn = document.getElementById("btnGantiPass");

  if (!oldPass || !newPass || !confirmPass) { msg.style.color = "#ef4444"; msg.textContent = "Wajib diisi!"; return; }
  if (newPass.length < 6) { msg.style.color = "#ef4444"; msg.textContent = "Minimal 6 karakter!"; return; }
  if (newPass !== confirmPass) { msg.style.color = "#ef4444"; msg.textContent = "Konfirmasi tidak cocok!"; return; }
  if (oldPass === newPass) { msg.style.color = "#ef4444"; msg.textContent = "Password baru harus beda!"; return; }

  btn.disabled = true; btn.textContent = "Memproses..."; msg.textContent = "";

  const { error: verifyErr } = await db.auth.signInWithPassword({ email: `${currentUser.nip}@${NIP_DOMAIN}`, password: oldPass });
  if (verifyErr) { msg.style.color = "#ef4444"; msg.textContent = "Password lama salah!"; btn.disabled = false; btn.textContent = "Simpan"; return; }

  const { error: updateErr } = await db.auth.updateUser({ password: newPass });
  if (updateErr) {
    msg.style.color = "#ef4444"; msg.textContent = "Gagal: " + updateErr.message;
  } else {
    msg.style.color = "#10b981"; msg.textContent = "✅ Password berhasil diubah!";
    setTimeout(() => tutupModalPassword(), 1500);
  }
  btn.disabled = false; btn.textContent = "Simpan";
}
