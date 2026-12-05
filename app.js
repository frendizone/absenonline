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
  
  // Catatan: getLocation() dan loadHistory() tidak dipanggil di sini.
  // Akan dipanggil saat user mengklik menu "Attendance" (via index.html)

  btn.disabled = false;
  btn.textContent = "Masuk";
}

// ============================================
// FUNGSI PROFIL & UI (Disesuaikan dengan Layout Baru)
// ============================================
function showApp() {
  // Isi data di Dashboard Utama (Header Biru)
  document.getElementById("dashUserName").textContent = currentUser.nama.toUpperCase();
  document.getElementById("dashUserNip").textContent = `NIP: ${currentUser.nip}`;
  
  // Isi data di Halaman Absensi (Saat diklik nanti)
  document.getElementById("userName").textContent = currentUser.nama;
  document.getElementById("userNip").textContent = `NIP: ${currentUser.nip} | ${currentUser.role.toUpperCase()}`;
  
  // Sembunyikan Login, Tampilkan Dashboard
  document.getElementById("loginSection").classList.add("hidden");
  document.getElementById("dashboardSection").classList.remove("hidden");
  document.getElementById("attendanceSection").classList.add("hidden"); // Pastikan absensi tertutup dulu
  
  // Panggil fungsi untuk cek tombol absen (hanya menyiapkan tampilan)
  cekStatusTombolAbsen();
}

function hideApp() {
  document.getElementById("loginSection").classList.remove("hidden");
  document.getElementById("dashboardSection").classList.add("hidden");
  document.getElementById("attendanceSection").classList.add("hidden");
}

async function logout() {
  if (!confirm("Yakin ingin keluar?")) return;
  await db.auth.signOut();
  currentUser = null;
  currentPos = null;
  hideApp();
}

// Cek sesi jika halaman di-refresh (Auto Login)
db.auth.getSession().then(async ({ data: { session } }) => {
  if (session?.user) {
    const { data: profile } = await db.from("users").select("*").eq("id", session.user.id).single();
    if (profile) {
      currentUser = profile;
      showApp();
      await loadKantor();
      await loadShiftHariIni();
      // getLocation() dan loadHistory() akan terpanggil saat menu Attendance dibuka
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
  if (!status) return; // Mencegah error jika elemen belum ada
  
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
    document.getElementById("locationStatus").innerHTML = "❌ <b>GPS Lemah / Fake GPS.</b>";
    document.getElementById("locationStatus").style.color = "red";
    document.getElementById("distance").textContent = "-";
    currentPos = null;
    return;
  }

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  const dalam = jarak <= kantor.radius;

  document.getElementById("locationStatus").style.color = "inherit";
  document.getElementById("locationStatus").textContent = dalam ? "✅ Anda di area kantor" : "⚠️ Anda di luar area kantor";
  document.getElementById("distance").textContent = `Jarak: ${jarak.toFixed(0)} meter dari kantor`;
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
    el.style.color = isLibur ? "#ef4444" : "#3b82f6"; // Disesuaikan warnanya
  }
}

// ============================================
// FUNGSI CEK STATUS TOMBOL ABSEN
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

  // Ambil data absen hari ini
  const { data: absensiHariIni } = await db.from("absensi")
    .select("type")
    .eq("uid", currentUser.id)
    .gte("waktu", startOfDay)
    .lte("waktu", endOfDay);

  const sudahCheckIn = absensiHariIni?.some(a => a.type === "in");
  const sudahCheckOut = absensiHariIni?.some(a => a.type === "out");

  // Cek apakah kemarin gantung (untuk menampilkan info peringatan)
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = yesterday.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const startYesterday = getStartOfDayWIB(yesterdayStr);
  const endYesterday = getEndOfDayWIB(yesterdayStr);

  const { data: absenKemarin } = await db.from("absensi")
    .select("type").eq("uid", currentUser.id)
    .gte("waktu", startYesterday).lte("waktu", endYesterday);

  const masukKemarin = absenKemarin?.some(a => a.type === "in");
  const pulangKemarin = absenKemarin?.some(a => a.type === "out");
  const gantungKemarin = masukKemarin && !pulangKemarin;

  // Atur Tampilan Tombol
  if (sudahCheckIn && sudahCheckOut) {
    btnIn.style.display = "none";
    btnOut.style.display = "none";
    statusText.innerHTML = "✅ <span style='color:#10b981; font-weight:bold;'>Absensi hari ini selesai.</span>";
  } 
  else if (sudahCheckIn && !sudahCheckOut) {
    btnIn.style.display = "none";
    btnOut.style.display = "block";
    statusText.innerHTML = "🕐 <span style='color:#f59e0b; font-weight:bold;'>Anda sedang bekerja (Belum Check-Out).</span>";
  } 
  else {
    // Belum absen sama sekali hari ini
    if (gantungKemarin) {
      btnIn.style.display = "none";
      btnOut.style.display = "none";
      statusText.innerHTML = "⚠️ <span style='color:#ef4444; font-weight:bold;'>Anda lupa Check-Out kemarin. Hubungi Admin untuk koreksi.</span>";
    } else {
      btnIn.style.display = "block";
      btnOut.style.display = "none";
      statusText.innerHTML = "Silakan lakukan Check-In untuk memulai shift.";
    }
  }
}

// ============================================
// ABSEN (LOGIKA SHIFT, TERLAMBAT & PULANG CEPAT)
// ============================================
async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum terdeteksi / GPS tidak valid. Refresh dulu.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) {
    return alert(`📍 DI LUAR AREA KANTOR\n\nAnda berada sekitar ${jarak.toFixed(0)} meter dari titik kantor.`);
  }

  const todayStr = getTodayWIB();
  const currentTimeWIB = getCurrentTimeWIB();

  // ============================================
  // 1. VALIDASI: CEGAH ABSEN DOBEL & LUPA CHECKOUT KEMARIN
  // ============================================
  const startOfDay = getStartOfDayWIB(todayStr);
  const endOfDay   = getEndOfDayWIB(todayStr);

  const { data: absenHariIni } = await db.from("absensi")
    .select("type")
    .eq("uid", currentUser.id)
    .gte("waktu", startOfDay)
    .lte("waktu", endOfDay);

  const sudahMasuk = absenHariIni?.some(a => a.type === "in");
  const sudahPulang = absenHariIni?.some(a => a.type === "out");

  if (type === "in" && sudahMasuk) {
    return alert("❌ Anda sudah Check-In hari ini. Tidak bisa absen masuk dua kali.");
  }
  if (type === "out" && sudahPulang) {
    return alert("❌ Anda sudah Check-Out hari ini.");
  }
  if (type === "out" && !sudahMasuk) {
    return alert("❌ Anda belum Check-In hari ini. Silakan Check-In terlebih dahulu.");
  }

  if (type === "in") {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    
    const startYesterday = getStartOfDayWIB(yesterdayStr);
    const endYesterday = getEndOfDayWIB(yesterdayStr);

    const { data: absenKemarin } = await db.from("absensi")
      .select("type")
      .eq("uid", currentUser.id)
      .gte("waktu", startYesterday)
      .lte("waktu", endYesterday);

    const masukKemarin = absenKemarin?.some(a => a.type === "in");
    const pulangKemarin = absenKemarin?.some(a => a.type === "out");

    if (masukKemarin && !pulangKemarin) {
      return alert("⚠️ ANDA LUPA CHECK-OUT KEMARIN!\n\nSistem mendeteksi Anda masuk kerja kemarin tetapi tidak melakukan Check-Out. Silakan hubungi Admin/HRD untuk melakukan Koreksi Absen Manual terlebih dahulu, baru Anda bisa Check-In hari ini.");
    }
  }

  // ============================================
  // 2. LOGIKA SHIFT & KETERLAMBATAN
  // ============================================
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

  if (!jadwalShift && !isLibur) {
    jadwalShift = SHIFT_NORMAL;
    shiftId = null;
  }

  if (isLibur) {
    return alert("📅 Hari ini Anda Libur. Tidak perlu absen.");
  }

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
    if (currentTimeWIB < jamPulang) {
      let isPulangCepat = true;
      if (jadwalShift.lintas_hari) {
         if (currentTimeWIB > jadwalShift.jam_masuk) isPulangCepat = false; 
      }
      if (isPulangCepat) {
        statusPulang = "Pulang Cepat";
        const [jamC, menitC] = currentTimeWIB.split(':').map(Number);
        const [jamP, menitP] = jamPulang.split(':').map(Number);
        let totalMenitCurrent = (jamC * 60) + menitC;
        let totalMenitPulang = (jamP * 60) + menitP;
        if (jadwalShift.lintas_hari && totalMenitCurrent < totalMenitPulang) totalMenitCurrent += 24 * 60; 
        menitPulangCepat = totalMenitPulang - totalMenitCurrent;
      }
    }
  }

  // ============================================
  // 3. SIMPAN KE DATABASE
  // ============================================
  const { error } = await db.from("absensi").insert({
    uid: currentUser.id, type,
    lat: currentPos.lat, lng: currentPos.lng,
    jarak: Math.round(jarak), kantor: kantor.nama,
    shift_id: shiftId, status_masuk: statusMasuk,
    menit_terlambat: menitTerlambat,
    status_pulang: statusPulang,
    menit_pulang_cepat: menitPulangCepat,
    input_by: "Karyawan"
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
// RIWAYAT
// ============================================
async function loadHistory() {
  if (!currentUser) return;
  const container = document.getElementById("history");
  if (!container) return;
  
  container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Memuat...</p>";

  const { data, error } = await db.from("absensi").select("*").eq("uid", currentUser.id).order("waktu", { ascending: false }).limit(10);

  if (error) { container.innerHTML = `<p class="error">Gagal memuat: ${error.message}</p>`; return; }
  if (!data || data.length === 0) { container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Belum ada riwayat</p>"; return; }

  container.innerHTML = data.map(h => `
    <div class="history-item ${h.type}">
      <strong>${h.type === "in" ? "✅ Check-In" : "🚪 Check-Out"}</strong>
      ${h.status_masuk === 'Terlambat' ? `<span style="color:#ef4444; font-size:11px; font-weight:bold;">(Terlambat ${h.menit_terlambat || 0} mnt)</span>` : ''}
      ${h.status_pulang === 'Pulang Cepat' ? `<span style="color:#f59e0b; font-size:11px; font-weight:bold;">(Cepat ${h.menit_pulang_cepat || 0} mnt)</span>` : ''}
      <br>
      ${new Date(h.waktu).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}<br>
    </div>
  `).join("");
}
