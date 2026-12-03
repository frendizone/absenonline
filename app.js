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
let kantor = { lat: -6.2, lng: 106.816, radius: 100, nama: "Kantor" };

// ============================================
// SHIFT NORMAL (FALLBACK JIKA TIDAK DIJADWALKAN)
// ============================================
const SHIFT_NORMAL = {
  id: null,
  nama_shift: "Normal",
  jam_masuk: "08:00:00",
  jam_pulang: "16:00:00",
  lintas_hari: false
};

// ============================================
// JAM REALTIME
// ============================================
setInterval(() => {
  const clock = document.getElementById("clock");
  if (clock) clock.textContent = new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" });
}, 1000);

// ============================================
// FUNGSI KEAMANAN: DEVICE ID
// ============================================
function getDeviceId() {
  let id = localStorage.getItem("device_id");
  if (!id) {
    id = "dev-" + Math.random().toString(36).substr(2, 9) + Date.now().toString(36);
    localStorage.setItem("device_id", id);
  }
  return id;
}

// ============================================
// HELPER: TANGGAL & WAKTU WIB
// ============================================
function getTodayWIB() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}
function getCurrentTimeWIB() {
  return new Date().toLocaleTimeString("en-GB", {
    hour12: false, timeZone: "Asia/Jakarta"
  });
}
function getStartOfDayWIB(tgl) {
  return new Date(`${tgl}T00:00:00+07:00`).toISOString();
}
function getEndOfDayWIB(tgl) {
  return new Date(`${tgl}T23:59:59.999+07:00`).toISOString();
}

// ============================================
// LOGIN & KEAMANAN DEVICE (ANTI MULTI-USER 1 HP)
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

  // 1. Autentikasi ke Supabase
  const { data, error } = await db.auth.signInWithPassword({ email, password });

  if (error) {
    err.textContent = error.message.includes("Invalid") ? "NIP atau password salah" : error.message;
    btn.disabled = false;
    btn.textContent = "Masuk";
    return;
  }

  const deviceId = getDeviceId();

  // 2. CEK 1: Apakah HP INI sudah dipakai oleh USER LAIN di database?
  const { data: existingDevice, error: errDevice } = await db
    .from("users")
    .select("id, nama")
    .eq("device_id", deviceId)
    .neq("id", data.user.id)
    .limit(1);

  if (errDevice) {
    alert("Error cek perangkat: " + errDevice.message);
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  if (existingDevice && existingDevice.length > 0) {
    alert(`🚫 AKSES DITOLAK!\n\nHP ini sudah terdaftar dan dikunci oleh karyawan lain (${existingDevice[0].nama}).\n\n1 HP hanya boleh digunakan untuk 1 akun. Jika Anda ingin login, silakan gunakan HP lain.`);
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  // 3. Ambil Profil User yang sedang login
  const { data: profile, error: profError } = await db.from("users").select("*").eq("id", data.user.id).maybeSingle();

  if (profError) {
    alert("Error Database: " + profError.message + "\n\nKemungkinan tabel users terblokir RLS (Row Level Security) atau koneksi bermasalah.");
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  if (!profile) {
    alert("Profil belum terdaftar di sistem (Tabel 'users' kosong).\n\nHubungi Admin untuk memastikan data Anda sudah masuk ke tabel users dengan benar.");
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  // 4. CEK 2: Apakah akun ini sudah terkunci di HP LAIN sebelumnya?
  if (profile.device_id && profile.device_id !== deviceId) {
    alert("🚫 AKSES DITOLAK!\n\nAkun Anda terdeteksi digunakan di perangkat lain. Sistem kami melarang keras praktik titip absen.\n\nJika ini adalah HP baru Anda, silakan hubungi Admin untuk mereset perangkat.");
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  // 5. Kunci HP ini ke akun user (jika belum terkunci)
  if (!profile.device_id) {
    const { error: errUpdate } = await db.from("users").update({ device_id: deviceId }).eq("id", data.user.id);
    if (errUpdate) {
      alert("Gagal mengunci perangkat: " + errUpdate.message);
      await db.auth.signOut();
      btn.disabled = false; btn.textContent = "Masuk"; return;
    }
    profile.device_id = deviceId; // Update memory lokal
  }

  // 6. Sukses Login
  currentUser = profile;
  showApp();
  await loadKantor();
  await loadShiftHariIni();
  getLocation();
  loadHistory();
  await cekStatusTombolAbsen();

  btn.disabled = false;
  btn.textContent = "Masuk";
}

// ============================================
// FUNGSI PROFIL & UI
// ============================================
function showApp() {
  document.getElementById("userName").textContent = currentUser.nama;
  document.getElementById("userNip").textContent = `NIP: ${currentUser.nip} | ${currentUser.role.toUpperCase()}`;
  document.getElementById("loginSection").classList.add("hidden");
  document.getElementById("mainSection").classList.remove("hidden");
}

function hideApp() {
  document.getElementById("loginSection").classList.remove("hidden");
  document.getElementById("mainSection").classList.add("hidden");
}

async function logout() {
  if (!confirm("Yakin ingin keluar?")) return;
  await db.auth.signOut();
  currentUser = null;
  currentPos = null;
  hideApp();
}

// Cek sesi berjalan (jika user refresh halaman)
db.auth.getSession().then(async ({ data: { session } }) => {
  if (session?.user) {
    const { data: profile } = await db.from("users").select("*").eq("id", session.user.id).maybeSingle();
    if (profile) {
      currentUser = profile;
      showApp();
      await loadKantor();
      await loadShiftHariIni();
      getLocation();
      loadHistory();
      await cekStatusTombolAbsen();
    }
  }
});

// ============================================
// CEK STATUS TOMBOL ABSEN (UX)
// ============================================
async function cekStatusTombolAbsen() {
  if (!currentUser) return;
  
  const btnIn = document.getElementById("btnCheckIn");
  const btnOut = document.getElementById("btnCheckOut");
  const statusText = document.getElementById("statusAbsenHariIni");
  
  if (!btnIn || !btnOut || !statusText) return;

  const todayStr = getTodayWIB();
  const startOfDay = getStartOfDayWIB(todayStr);
  const endOfDay   = getEndOfDayWIB(todayStr);

  const { data: absensiHariIni } = await db.from("absensi")
    .select("type")
    .eq("uid", currentUser.id)
    .gte("waktu", startOfDay)
    .lte("waktu", endOfDay);

  const sudahCheckIn = absensiHariIni?.some(a => a.type === "in");
  const sudahCheckOut = absensiHariIni?.some(a => a.type === "out");

  if (sudahCheckIn && sudahCheckOut) {
    btnIn.style.display = "none";
    btnOut.style.display = "none";
    statusText.textContent = "✅ Absensi hari ini sudah selesai (Masuk & Pulang).";
    statusText.style.color = "#059669";
  } 
  else if (sudahCheckIn && !sudahCheckOut) {
    btnIn.style.display = "none";
    btnOut.style.display = "block";
    statusText.textContent = "🕐 Anda sedang bekerja. Jangan lupa Check-Out nanti.";
    statusText.style.color = "#475569";
  } 
  else if (!sudahCheckIn && sudahCheckOut) {
    btnIn.style.display = "none";
    btnOut.style.display = "none";
    statusText.textContent = "⚠️ Data absen tidak sinkron. Hubungi Admin.";
    statusText.style.color = "#ef4444";
  } 
  else {
    btnIn.style.display = "block";
    btnOut.style.display = "none";
    statusText.textContent = "Silakan lakukan Check-In untuk memulai shift.";
    statusText.style.color = "#475569";
  }
}

// ============================================
// KANTOR & GPS
// ============================================
async function loadKantor() {
  const { data, error } = await db.from("kantor").select("*").eq("id", 1).maybeSingle();
  if (!error && data) kantor = data;
}

function getLocation() {
  const status = document.getElementById("locationStatus");
  if(!status) return;
  status.textContent = "Mengambil lokasi...";
  status.style.color = "inherit";

  if (!navigator.geolocation) {
    status.textContent = "❌ Browser tidak mendukung GPS";
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      currentPos = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        acc: pos.coords.accuracy
      };
      renderLocation();
    },
    (err) => { status.textContent = `❌ Gagal: ${err.message}`; status.style.color = "red"; },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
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

  if (currentPos.acc > 50 || currentPos.acc === 0) {
    document.getElementById("locationStatus").innerHTML = "❌ <b>Sinyal GPS Lemah / Terdeteksi Fake GPS.</b><br>Matikan aplikasi Fake GPS dan cari tempat terbuka.";
    document.getElementById("locationStatus").style.color = "red";
    const coordsEl = document.getElementById("coords");
    if (coordsEl) { coordsEl.textContent = ""; coordsEl.style.display = "none"; }
    document.getElementById("distance").textContent = "-";
    currentPos = null;
    return;
  }

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  const dalam = jarak <= kantor.radius;

  document.getElementById("locationStatus").style.color = "inherit";
  const coordsEl = document.getElementById("coords");
  if (coordsEl) { coordsEl.textContent = ""; coordsEl.style.display = "none"; }
  document.getElementById("distance").textContent =
    `Jarak dari ${kantor.nama}: ${jarak.toFixed(0)}m ${dalam ? "✅" : "❌"}`;
  document.getElementById("locationStatus").textContent =
    dalam ? "✅ Anda berada di area kantor" : "⚠️ Anda di luar area kantor";
}

// ============================================
// SHIFT HARI INI
// ============================================
async function loadShiftHariIni() {
  if (!currentUser) return;
  const todayStr = getTodayWIB();

  const { data: row } = await db.from("jadwal_shift")
    .select("shift_id, is_libur").eq("uid", currentUser.id).eq("tanggal", todayStr).maybeSingle();

  let info = `${SHIFT_NORMAL.nama_shift} (${SHIFT_NORMAL.jam_masuk.slice(0,5)}–${SHIFT_NORMAL.jam_pulang.slice(0,5)})`;
  let isLibur = false;

  if (row?.shift_id) {
    const { data: s } = await db.from("shift")
      .select("nama_shift, jam_masuk, jam_pulang").eq("id", row.shift_id).single();
    if (s) info = `${s.nama_shift} (${s.jam_masuk.slice(0,5)}–${s.jam_pulang.slice(0,5)})`;
  }

  if (row && row.is_libur === true) {
    info = "Libur";
    isLibur = true;
  }

  const el = document.getElementById("shiftInfo");
  if (el) {
    el.textContent = `Shift hari ini: ${info}`;
    el.style.color = isLibur ? "#ef4444" : "#475569";
  }
}

// ============================================
// ABSEN (LOGIKA SHIFT, TERLAMBAT, PULANG CEPAT)
// ============================================
async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum terdeteksi / GPS tidak valid. Refresh dulu.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) {
    return alert(`📍 DI LUAR AREA KANTOR\n\nAnda berada sekitar ${jarak.toFixed(0)} meter dari titik kantor.`);
  }

  const todayStr = getTodayWIB();

  // 0. VALIDASI: CEGAH CHECK-IN JIKA BELUM CHECK-OUT KEMARIN
  if (type === "in") {
    const yesterday = new Date(todayStr + "T00:00:00+07:00");
    yesterday.setDate(yesterday.getDate() - 1);
    const tglKemarin = yesterday.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

    const startKemarin = getStartOfDayWIB(tglKemarin);
    const endKemarin   = getEndOfDayWIB(tglKemarin);

    const { data: absenKemarin } = await db.from("absensi")
      .select("type, waktu")
      .eq("uid", currentUser.id)
      .gte("waktu", startKemarin)
      .lte("waktu", endKemarin)
      .order("waktu", { ascending: true });

    if (absenKemarin && absenKemarin.length > 0) {
      const adaIn = absenKemarin.some(a => a.type === "in");
      const adaOut = absenKemarin.some(a => a.type === "out");

      if (adaIn && !adaOut) {
        return alert(
          `⛔ CHECK-IN DITOLAK\n\n` +
          `Anda belum melakukan Check-Out pada tanggal ${tglKemarin}.\n\n` +
          `Sistem tidak mengizinkan Check-In baru sebelum absen hari sebelumnya diselesaikan.\n\n` +
          `Silakan hubungi HRD/Admin untuk melakukan koreksi manual pada absen hari kemarin.`
        );
      }
    }
  }

  // 1. TENTUKAN SHIFT
  let shiftId = null;
  let jadwalShift = null;
  let isLibur = false;

  const { data: rowJadwal } = await db.from("jadwal_shift")
    .select("shift_id, is_libur").eq("uid", currentUser.id).eq("tanggal", todayStr).maybeSingle();

  if (rowJadwal) {
    isLibur = rowJadwal.is_libur === true;
    if (rowJadwal.shift_id) {
      const { data: detail } = await db.from("shift")
        .select("id, nama_shift, jam_masuk, jam_pulang, lintas_hari")
        .eq("id", rowJadwal.shift_id).single();
      if (detail) { shiftId = detail.id; jadwalShift = detail; }
    }
  }

  if (!jadwalShift && type === "out") {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const tglKemarin = yesterday.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const { data: rowKemarin } = await db.from("jadwal_shift")
      .select("shift_id").eq("uid", currentUser.id).eq("tanggal", tglKemarin).maybeSingle();
    if (rowKemarin?.shift_id) {
      const { data: detail } = await db.from("shift")
        .select("id, nama_shift, jam_masuk, jam_pulang, lintas_hari")
        .eq("id", rowKemarin.shift_id).single();
      if (detail && detail.lintas_hari) { shiftId = detail.id; jadwalShift = detail; }
    }
  }

  if (!jadwalShift && !isLibur) {
    jadwalShift = SHIFT_NORMAL;
    shiftId = null;
  }

  if (isLibur) {
    return alert("📅 Hari ini Anda Libur. Tidak perlu absen.");
  }

  // 2. DETEKSI TERLAMBAT & PULANG CEPAT
  const currentTimeWIB = getCurrentTimeWIB();
  let statusMasuk = "Tepat Waktu";
  let menitTerlambat = 0;
  let statusPulang = null;
  let menitPulangCepat = 0;

  if (type === "in") {
    const jamMasuk = jadwalShift.jam_masuk;
    if (currentTimeWIB > jamMasuk) {
      statusMasuk = "Terlambat";
      const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
      const [jamM, menitM] = jamMasuk.split(':').map(Number);
      menitTerlambat = ((jamC * 60) + menitC) - ((jamM * 60) + menitM);
    }
  }

  if (type === "out") {
    const jamPulang = jadwalShift.jam_pulang;
    let isPulangCepat = false;

    if (jadwalShift.lintas_hari) {
      const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
      const [jamM, menitM] = jadwalShift.jam_masuk.split(':').map(Number);
      const [jamP, menitP] = jamPulang.split(':').map(Number);
      const totalCurrent = (jamC * 60) + menitC;
      const totalMasuk = (jamM * 60) + menitM;
      const totalPulang = (jamP * 60) + menitP;
      if (totalCurrent >= totalMasuk && totalCurrent < totalPulang) isPulangCepat = true;
    } else {
      if (currentTimeWIB < jamPulang) isPulangCepat = true;
    }

    if (isPulangCepat) {
      const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
      const [jamP, menitP] = jamPulang.split(':').map(Number);
      let totalMenitCurrent = (jamC * 60) + menitC;
      let totalMenitPulang = (jamP * 60) + menitP;
      if (jadwalShift.lintas_hari && totalMenitCurrent < totalMenitPulang) totalMenitCurrent += 24 * 60;
      menitPulangCepat = totalMenitPulang - totalMenitCurrent;
      statusPulang = "Pulang Cepat";

      const sisaJam = Math.floor(menitPulangCepat / 60);
      const sisaMnt = menitPulangCepat % 60;
      const konfirmasi = confirm(
        `⚠️ PERINGATAN: PULANG CEPAT\n\n` +
        `Shift Anda: ${jadwalShift.nama_shift || "Normal"} (${jadwalShift.jam_masuk.slice(0,5)}–${jadwalShift.jam_pulang.slice(0,5)})\n` +
        `Waktu sekarang: ${currentTimeWIB.slice(0,5)}\n\n` +
        `Anda akan Check-Out ${sisaJam > 0 ? sisaJam + " jam " : ""}${sisaMnt} menit LEBIH AWAL dari jam pulang shift.\n\n` +
        `Absen akan tetap dicatat dengan status "PULANG CEPAT".\n\n` +
        `Lanjutkan Check-Out?`
      );

      if (!konfirmasi) return;
    }
  }

  // 3. SIMPAN ABSEN
  const { error } = await db.from("absensi").insert({
    uid: currentUser.id, type,
    lat: currentPos.lat, lng: currentPos.lng,
    jarak: Math.round(jarak), kantor: kantor.nama,
    shift_id: shiftId, status_masuk: statusMasuk,
    menit_terlambat: menitTerlambat,
    status_pulang: statusPulang,
    menit_pulang_cepat: menitPulangCepat
  });

  if (error) return alert("Gagal menyimpan: " + error.message);

  let pesan = `✅ ${type === "in" ? "Check-In" : "Check-Out"} berhasil!`;
  pesan += `\n🕐 Shift: ${jadwalShift.nama_shift || "Normal"} (${jadwalShift.jam_masuk.slice(0,5)}–${jadwalShift.jam_pulang.slice(0,5)})`;
  if (statusMasuk === "Terlambat") pesan += `\n⚠️ Status: TERLAMBAT (${menitTerlambat} menit)`;
  if (statusPulang === "Pulang Cepat") pesan += `\n⚠️ Status: PULANG CEPAT (${menitPulangCepat} menit lebih awal)`;
  
  alert(pesan);
  loadHistory();
  cekStatusTombolAbsen();
}

// ============================================
// RIWAYAT — SATU BARIS (HEMAT TEMPAT)
// ============================================
async function loadHistory() {
  if (!currentUser) return;
  const container = document.getElementById("history");
  if(!container) return;
  
  container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Memuat...</p>";

  const { data, error } = await db.from("absensi").select("*").eq("uid", currentUser.id).order("waktu", { ascending: false }).limit(10);

  if (error) { container.innerHTML = `<p class="error">Gagal memuat: ${error.message}</p>`; return; }
  if (!data || data.length === 0) { container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Belum ada riwayat</p>"; return; }

  container.innerHTML = data.map(h => {
    let badge = "";
    if (h.status_masuk === 'Terlambat') badge = `<span class="badge-warn">⚠ ${h.menit_terlambat || 0}m</span>`;
    else if (h.status_pulang === 'Pulang Cepat') badge = `<span class="badge-warn-out">⚠ ${h.menit_pulang_cepat || 0}m</span>`;

    const tgl = new Date(h.waktu).toLocaleDateString("id-ID", { 
      day: '2-digit', month: 'short', timeZone: "Asia/Jakarta" 
    });
    const jam = new Date(h.waktu).toLocaleTimeString("id-ID", { 
      hour: '2-digit', minute: '2-digit', timeZone: "Asia/Jakarta" 
    });

    return `
      <div class="history-item ${h.type}">
        <div class="history-left">${h.type === "in" ? "✅ In" : "🚪 Out"}</div>
        <div class="history-center">${badge}</div>
        <div class="history-right">${tgl} • ${jam}</div>
      </div>
    `;
  }).join("");
}

// ============================================
// GANTI PASSWORD
// ============================================
function bukaModalPassword() {
  const modal = document.getElementById("modalPassword");
  if(modal) modal.style.display = "flex";
  document.getElementById("oldPass").value = "";
  document.getElementById("newPass").value = "";
  document.getElementById("confirmPass").value = "";
  document.getElementById("passMsg").textContent = "";
}

function tutupModalPassword() {
  const modal = document.getElementById("modalPassword");
  if(modal) modal.style.display = "none";
}

async function gantiPassword() {
  const oldPass = document.getElementById("oldPass").value;
  const newPass = document.getElementById("newPass").value;
  const confirmPass = document.getElementById("confirmPass").value;
  const msg = document.getElementById("passMsg");
  const btn = document.getElementById("btnGantiPass");

  if (!oldPass || !newPass || !confirmPass) {
    msg.style.color = "#ef4444"; msg.textContent = "Semua field wajib diisi!"; return;
  }
  if (newPass.length < 6) {
    msg.style.color = "#ef4444"; msg.textContent = "Password baru minimal 6 karakter!"; return;
  }
  if (newPass !== confirmPass) {
    msg.style.color = "#ef4444"; msg.textContent = "Konfirmasi password tidak cocok!"; return;
  }
  if (oldPass === newPass) {
    msg.style.color = "#ef4444"; msg.textContent = "Password baru harus berbeda dari password lama!"; return;
  }

  btn.disabled = true; btn.textContent = "Memproses..."; msg.textContent = "";

  try {
    const email = `${currentUser.nip}@${NIP_DOMAIN}`;
    const { error: verifyErr } = await db.auth.signInWithPassword({ email, password: oldPass });
    if (verifyErr) {
      msg.style.color = "#ef4444"; msg.textContent = "Password lama salah!";
      btn.disabled = false; btn.textContent = "Simpan"; return;
    }

    const { error: updateErr } = await db.auth.updateUser({ password: newPass });
    if (updateErr) {
      msg.style.color = "#ef4444"; msg.textContent = "Gagal: " + updateErr.message;
    } else {
      msg.style.color = "#10b981"; msg.textContent = "✅ Password berhasil diubah!";
      setTimeout(() => tutupModalPassword(), 1500);
    }
  } catch (e) {
    msg.style.color = "#ef4444"; msg.textContent = "Terjadi kesalahan: " + e.message;
  } finally {
    btn.disabled = false; btn.textContent = "Simpan";
  }
}
