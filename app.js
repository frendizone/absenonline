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
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }); // YYYY-MM-DD
}
function getCurrentTimeWIB() {
  return new Date().toLocaleTimeString("en-GB", {
    hour12: false, timeZone: "Asia/Jakarta"
  }); // HH:MM:SS
}
function getStartOfDayWIB(tgl) {
  return new Date(`${tgl}T00:00:00+07:00`).toISOString();
}
function getEndOfDayWIB(tgl) {
  return new Date(`${tgl}T23:59:59.999+07:00`).toISOString();
}

// ============================================
// LOGIN & KEAMANAN DEVICE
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

  const { data, error } = await db.auth.signInWithPassword({ email, password });

  if (error) {
    err.textContent = error.message.includes("Invalid") ? "NIP atau password salah" : error.message;
    btn.disabled = false;
    btn.textContent = "Masuk";
    return;
  }

  const { data: profile, error: profError } = await db.from("users").select("*").eq("id", data.user.id).single();

  if (profError || !profile) {
    alert("Profil belum terdaftar. Hubungi admin.");
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  const deviceId = getDeviceId();

  if (profile.device_id && profile.device_id !== deviceId) {
    alert("🚫 AKSES DITOLAK!\n\nAkun Anda terdeteksi digunakan di perangkat lain. Sistem kami melarang keras praktik titip absen.\n\nJika ini adalah HP baru Anda, silakan hubungi Admin untuk mereset perangkat.");
    await db.auth.signOut();
    btn.disabled = false; btn.textContent = "Masuk"; return;
  }

  if (!profile.device_id) {
    await db.from("users").update({ device_id: deviceId }).eq("id", data.user.id);
  }

  currentUser = profile;
  showApp();
  await loadKantor();
  await loadShiftHariIni();
  getLocation();
  loadHistory();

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

db.auth.getSession().then(async ({ data: { session } }) => {
  if (session?.user) {
    const { data: profile } = await db.from("users").select("*").eq("id", session.user.id).single();
    if (profile) {
      currentUser = profile;
      showApp();
      await loadKantor();
      await loadShiftHariIni();
      getLocation();
      loadHistory();
    }
  }
});

// ============================================
// KANTOR & GPS
// ============================================
async function loadKantor() {
  const { data, error } = await db.from("kantor").select("*").eq("id", 1).maybeSingle();
  if (!error && data) kantor = data;
}

function getLocation() {
  const status = document.getElementById("locationStatus");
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
    document.getElementById("coords").textContent = "-";
    document.getElementById("distance").textContent = "-";
    currentPos = null;
    return;
  }

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  const dalam = jarak <= kantor.radius;

  document.getElementById("locationStatus").style.color = "inherit";
  document.getElementById("coords").textContent =
    `Lat: ${currentPos.lat.toFixed(6)}, Lng: ${currentPos.lng.toFixed(6)} (±${Math.round(currentPos.acc)}m)`;
  document.getElementById("distance").textContent =
    `Jarak dari ${kantor.nama}: ${jarak.toFixed(0)}m ${dalam ? "✅" : "❌"}`;
  document.getElementById("locationStatus").textContent =
    dalam ? "✅ Anda berada di area kantor" : "⚠️ Anda di luar area kantor";
}

// ============================================
// SHIFT HARI INI (untuk ditampilkan)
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
// ABSEN (LOGIKA SHIFT, TERLAMBAT & DURASI)
// ============================================
async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum terdeteksi / GPS tidak valid. Refresh dulu.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) {
    return alert(`📍 DI LUAR AREA KANTOR\n\nAnda berada sekitar ${jarak.toFixed(0)} meter dari titik kantor.`);
  }

  const todayStr = getTodayWIB();

  // ====== 1. TENTUKAN SHIFT (fallback: Normal 08:00-16:00) ======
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

  // Jika check-out dan tidak ada jadwal hari ini, cek shift lintas hari kemarin
  if (!jadwalShift && type === "out") {
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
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

  // Fallback: jika tetap tidak ada, pakai SHIFT NORMAL 08:00-16:00
  if (!jadwalShift && !isLibur) {
    jadwalShift = SHIFT_NORMAL;
    shiftId = null;
  }

  if (isLibur) {
    return alert("📅 Hari ini Anda Libur. Tidak perlu absen.");
  }

    // ====== 2. DETEKSI TERLAMBAT & PULANG CEPAT (pakai WIB!) ======
  let statusMasuk = "Tepat Waktu";
  let menitTerlambat = 0;
  let statusPulang = null;
  let menitPulangCepat = 0;
  const currentTimeWIB = getCurrentTimeWIB(); // HH:MM:SS

  // Logika Check-In (Terlambat)
  if (type === "in") {
    const jamMasuk = jadwalShift.jam_masuk;
    if (currentTimeWIB > jamMasuk) {
      statusMasuk = "Terlambat";
      
      const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
      const [jamM, menitM] = jamMasuk.split(':').map(Number);
      
      menitTerlambat = ((jamC * 60) + menitC) - ((jamM * 60) + menitM);
    }
  }

  // Logika Check-Out (Pulang Cepat)
  if (type === "out") {
    const jamPulang = jadwalShift.jam_pulang;
    
    // Hati-hati untuk shift lintas hari (misal masuk 20:00, pulang 04:00)
    // Jika shift lintas hari dan sekarang masih sore/malam sebelum jam 12, berarti belum waktunya pulang
    // Asumsi di sini jadwalShift.jam_pulang formatnya HH:MM:SS
    
    if (currentTimeWIB < jamPulang) {
      // Cek apakah ini shift lintas hari yang checkout-nya sudah masuk hari berikutnya
      // Jika jamPulang < jamMasuk (misal 04:00 < 20:00), dan sekarang jam 05:00, maka currentTimeWIB (05:00) > jamPulang (04:00) -> Normal
      // Jika sekarang jam 23:00 (sebelum pulang), currentTimeWIB (23:00) < jamPulang (04:00) -> Error logika string
      
      let isPulangCepat = true;
      if (jadwalShift.lintas_hari) {
         // Untuk shift lintas hari, jika jam sekarang lebih dari jam masuk (misal sekarang 23:00, masuk 20:00), maka belum waktunya pulang
         if (currentTimeWIB > jadwalShift.jam_masuk) {
             isPulangCepat = false; // Belum waktunya pulang
         }
      }

      if (isPulangCepat) {
        statusPulang = "Pulang Cepat";
        
        const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
        const [jamP, menitP] = jamPulang.split(':').map(Number);
        
        let totalMenitCurrent = (jamC * 60) + menitC;
        let totalMenitPulang = (jamP * 60) + menitP;
        
        // Jika lintas hari dan checkout di hari berikutnya (misal jam pulang 04:00, sekarang 03:00)
        if (jadwalShift.lintas_hari && totalMenitCurrent < totalMenitPulang) {
            totalMenitCurrent += 24 * 60; // Tambah 1 hari (1440 menit)
        }
        
        menitPulangCepat = totalMenitPulang - totalMenitCurrent;
      }
    }
  }
  // ====== 3. CEGAH DOUBLE ABSEN PER TANGGAL ======
  const startOfDay = getStartOfDayWIB(todayStr);
  const endOfDay   = getEndOfDayWIB(todayStr);

  const { data: existing } = await db.from("absensi")
    .select("id").eq("uid", currentUser.id).eq("type", type)
    .gte("waktu", startOfDay).lte("waktu", endOfDay);

  if (existing && existing.length > 0) {
    return alert(`Anda sudah ${type === "in" ? "Check-In" : "Check-Out"} hari ini.`);
  }

  // ====== 4. SIMPAN ======
  const { error } = await db.from("absensi").insert({
    uid: currentUser.id, type,
    lat: currentPos.lat, lng: currentPos.lng,
    jarak: Math.round(jarak), kantor: kantor.nama,
    shift_id: shiftId, status_masuk: statusMasuk,
    menit_terlambat: menitTerlambat, // Menyimpan durasi
    status_pulang: statusPulang,           // <-- TAMBAHKAN INI
    menit_pulang_cepat: menitPulangCepat
  });

  if (error) return alert("Gagal menyimpan: " + error.message);

  let pesan = `✅ ${type === "in" ? "Check-In" : "Check-Out"} berhasil!`;
  pesan += `\n🕐 Shift: ${jadwalShift.nama_shift || "Normal"} (${jadwalShift.jam_masuk.slice(0,5)}–${jadwalShift.jam_pulang.slice(0,5)})`;
  
  if (statusMasuk === "Terlambat") {
    pesan += `\n⚠️ Status: TERLAMBAT (${menitTerlambat} menit)`;
  }
  
  alert(pesan);
  loadHistory();
}

// ============================================
// RIWAYAT
// ============================================
async function loadHistory() {
  if (!currentUser) return;
  const container = document.getElementById("history");
  container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Memuat...</p>";

  const { data, error } = await db.from("absensi").select("*").eq("uid", currentUser.id).order("waktu", { ascending: false }).limit(10);

  if (error) { container.innerHTML = `<p class="error">Gagal memuat: ${error.message}</p>`; return; }
  if (!data || data.length === 0) { container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Belum ada riwayat</p>"; return; }

  container.innerHTML = data.map(h => `
    <div class="history-item ${h.type}">
      <strong>${h.type === "in" ? "✅ Check-In" : "🚪 Check-Out"}</strong>
      ${h.status_masuk === 'Terlambat' ? `<span style="color:#ef4444; font-size:11px; font-weight:bold;">(Terlambat ${h.menit_terlambat || 0} mnt)</span>` : ''}<br>
      ${new Date(h.waktu).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}<br>
      <small>📍 ${h.lat.toFixed(5)}, ${h.lng.toFixed(5)} (${h.jarak}m)</small>
    </div>
  `).join("");
}
