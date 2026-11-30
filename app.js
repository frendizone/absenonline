// ============================================
// KONFIGURASI SUPABASE
// ============================================
const SUPABASE_URL = "https://yujvcpdhntanncxzopds.supabase.co"; // Sesuaikan
const SUPABASE_ANON_KEY = "sb_publishable_rt-7MMR2Kk4CFaObF4BcGA_0lL_QBbB"; // Sesuaikan
const NIP_DOMAIN = "agungtex.com";

const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});

let currentUser = null;
let currentPos = null;
let kantor = { lat: -6.2, lng: 106.816, radius: 100, nama: "Kantor" };

// ============================================
// JAM REALTIME
// ============================================
setInterval(() => {
  const clock = document.getElementById("clock");
  if (clock) clock.textContent = new Date().toLocaleTimeString("id-ID");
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
      getLocation();
      loadHistory();
    }
  }
});

// ============================================
// KANTOR & GPS (Fake GPS Detector)
// ============================================
async function loadKantor() {
  const { data, error } = await db.from("kantor").select("*").eq("id", 1).maybeSingle();
  if (!error && data) kantor = data;
}

function getLocation() {
  const status = document.getElementById("locationStatus");
  status.textContent = "Mengambil lokasi...";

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
    (err) => { status.textContent = `❌ Gagal: ${err.message}`; },
    { enableHighAccuracy: true, timeout: 10000 }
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
// ABSEN (Dengan Logika Shift & Terlambat)
// ============================================
async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum terdeteksi / GPS tidak valid. Refresh dulu.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) {
    return alert(`📍 DI LUAR AREA KANTOR\n\nAnda berada sekitar ${jarak.toFixed(0)} meter dari titik kantor.`);
  }

  const now = new Date();
  const todayStr = now.toISOString().split("T")[0];
  let jadwalHariIni = null;
  let statusMasuk = "Tepat Waktu";
  let shiftId = null;

  // 1. Cari Jadwal Shift (Menggunakan Query Terpisah agar Bebas Error RLS Relasi)
  if (type === "in") {
    const { data } = await db.from("jadwal_shift").select("shift_id").eq("uid", currentUser.id).eq("tanggal", todayStr).maybeSingle();
    if (data) {
      const { data: detailShift } = await db.from("shift").select("jam_masuk, jam_pulang").eq("id", data.shift_id).single();
      if (detailShift) jadwalHariIni = { shift_id: data.shift_id, shift: detailShift };
    }
  } else {
    const { data: outToday } = await db.from("jadwal_shift").select("shift_id").eq("uid", currentUser.id).eq("tanggal", todayStr).maybeSingle();
    if (outToday) {
       const { data: detailShift } = await db.from("shift").select("jam_masuk, jam_pulang, lintas_hari").eq("id", outToday.shift_id).single();
       if (detailShift) jadwalHariIni = { shift_id: outToday.shift_id, shift: detailShift };
    } else {
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
      const tglKemarin = yesterday.toISOString().split("T")[0];
      const { data: outYesterday } = await db.from("jadwal_shift").select("shift_id").eq("uid", currentUser.id).eq("tanggal", tglKemarin).maybeSingle();
      
      if (outYesterday) {
         const { data: detailShift } = await db.from("shift").select("jam_masuk, jam_pulang, lintas_hari").eq("id", outYesterday.shift_id).single();
         if (detailShift && detailShift.lintas_hari) {
           jadwalHariIni = { shift_id: outYesterday.shift_id, shift: detailShift };
         }
      }
    }
  }

  // 2. Deteksi Terlambat
  if (jadwalHariIni) {
    shiftId = jadwalHariIni.shift_id;
    if (type === "in") {
      const jamMasukShift = jadwalHariIni.shift.jam_masuk;
      const currentTime = now.toTimeString().split(" ")[0];
      if (currentTime > jamMasukShift) statusMasuk = "Terlambat";
    }
  }

  // 3. Cegah Double Absen (24 Jam)
  const startSearch = new Date(); startSearch.setHours(startSearch.getHours() - 24);
  const { data: existing } = await db.from("absensi").select("id").eq("uid", currentUser.id).eq("type", type).gte("waktu", startSearch.toISOString());
  if (existing && existing.length > 0) return alert(`Anda sudah ${type === "in" ? "Check-In" : "Check-Out"} dalam 24 jam terakhir.`);

  // 4. Simpan
  const { error } = await db.from("absensi").insert({
    uid: currentUser.id, type, lat: currentPos.lat, lng: currentPos.lng,
    jarak: Math.round(jarak), kantor: kantor.nama, shift_id: shiftId, status_masuk: statusMasuk
  });

  if (error) return alert("Gagal menyimpan: " + error.message);
  
  let pesan = `✅ ${type === "in" ? "Check-In" : "Check-Out"} berhasil!`;
  if (statusMasuk === "Terlambat") pesan += "\n⚠️ Status: TERLAMBAT";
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
      ${h.status_masuk === 'Terlambat' ? '<span style="color:#ef4444; font-size:11px; font-weight:bold;">(Terlambat)</span>' : ''}<br>
      ${new Date(h.waktu).toLocaleString("id-ID")}<br>
      <small>📍 ${h.lat.toFixed(5)}, ${h.lng.toFixed(5)} (${h.jarak}m)</small>
    </div>
  `).join("");
}
