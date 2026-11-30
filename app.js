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
// FUNGSI KEAMANAN: DEVICE ID (Anti Titip Absen)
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

  // Ambil profil & cek Device Lock
  const { data: profile, error: profError } = await db.from("users").select("*").eq("id", data.user.id).single();

  if (profError || !profile) {
    alert("Profil belum terdaftar. Hubungi admin.");
    await db.auth.signOut();
    return;
  }

  const deviceId = getDeviceId();

  // Cek apakah akun sudah terikat di HP lain
  if (profile.device_id && profile.device_id !== deviceId) {
    alert("🚫 AKSES DITOLAK!\n\nAkun Anda terdeteksi digunakan di perangkat lain. Sistem kami melarang keras praktik titip absen.\n\nJika ini adalah HP baru Anda, silakan hubungi Admin untuk mereset perangkat.");
    await db.auth.signOut();
    btn.disabled = false;
    btn.textContent = "Masuk";
    return;
  }

  // Jika belum terikat, ikat HP ini ke akun tersebut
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

// Cek sesi auto-login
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
  
  // Deteksi Fake GPS / Akurasi Rendah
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
// ABSEN (Tanpa Foto)
// ============================================
async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum terdeteksi / GPS tidak valid. Refresh dulu.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) {
    return alert(`📍 DI LUAR AREA KANTOR\n\nAnda berada sekitar ${jarak.toFixed(0)} meter dari titik kantor. Mendekatlah ke area kantor (maksimal ${kantor.radius} meter) untuk dapat melakukan absensi.`);
  }

  // Cek double absen
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { data: existing } = await db
    .from("absensi")
    .select("id")
    .eq("uid", currentUser.id)
    .eq("type", type)
    .gte("waktu", today.toISOString());

  if (existing && existing.length > 0) {
    return alert(`Anda sudah ${type === "in" ? "Check-In" : "Check-Out"} hari ini.`);
  }

  const { error } = await db.from("absensi").insert({
    uid: currentUser.id,
    type,
    lat: currentPos.lat,
    lng: currentPos.lng,
    jarak: Math.round(jarak),
    kantor: kantor.nama
  });

  if (error) {
    alert("Gagal menyimpan: " + error.message);
    return;
  }

  alert(`✅ ${type === "in" ? "Check-In" : "Check-Out"} berhasil!`);
  loadHistory();
}

// ============================================
// RIWAYAT ABSEN
// ============================================
async function loadHistory() {
  if (!currentUser) return;
  const container = document.getElementById("history");
  container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Memuat...</p>";

  const { data, error } = await db
    .from("absensi")
    .select("*")
    .eq("uid", currentUser.id)
    .order("waktu", { ascending: false })
    .limit(10);

  if (error) {
    container.innerHTML = `<p class="error">Gagal memuat: ${error.message}</p>`;
    return;
  }

  if (!data || data.length === 0) {
    container.innerHTML = "<p style='color:#94a3b8;font-size:13px'>Belum ada riwayat</p>";
    return;
  }

  container.innerHTML = data.map(h => `
    <div class="history-item ${h.type}">
      <strong>${h.type === "in" ? "✅ Check-In" : "🚪 Check-Out"}</strong><br>
      ${new Date(h.waktu).toLocaleString("id-ID")}<br>
      <small>📍 ${h.lat.toFixed(5)}, ${h.lng.toFixed(5)} (${h.jarak}m)</small>
    </div>
  `).join("");
}
