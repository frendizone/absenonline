async function absen(type) {
  if (!currentUser) return alert("Silakan login dulu!");
  if (!currentPos) return alert("Lokasi belum terdeteksi. Refresh dulu.");

  const jarak = haversine(kantor.lat, kantor.lng, currentPos.lat, currentPos.lng);
  if (jarak > kantor.radius) {
    return alert(`❌ Di luar radius kantor (${jarak.toFixed(0)}m)`);
  }

  const now = new Date();
  const todayStr = now.toISOString().split("T")[0]; // Format YYYY-MM-DD
  let jadwalHariIni = null;
  let statusMasuk = "Tepat Waktu";
  let shiftId = null;

  // ==========================================
  // 1. LOGIKA PENCARIAN JADWAL SHIFT
  // ==========================================
  if (type === "in") {
    // Jika Check-In, cari jadwal hari ini
    const { data } = await db.from("jadwal_shift")
      .select("shift_id, shift(jam_masuk, jam_pulang)")
      .eq("uid", currentUser.id)
      .eq("tanggal", todayStr)
      .maybeSingle();
    jadwalHariIni = data;
  } else {
    // Jika Check-Out, cek jadwal hari ini DULU
    const { data: jadwalHariIniOut } = await db.from("jadwal_shift")
      .select("shift_id, shift(jam_masuk, jam_pulang, lintas_hari)")
      .eq("uid", currentUser.id)
      .eq("tanggal", todayStr)
      .maybeSingle();
    
    if (jadwalHariIniOut) {
      jadwalHariIni = jadwalHariIniOut;
    } else {
      // Jika tidak ada, cek jadwal KEMARIN (untuk Shift Malam)
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const yesterdayStr = yesterday.toISOString().split("T")[0];
      
      const { data: jadwalKemarin } = await db.from("jadwal_shift")
        .select("shift_id, shift(jam_masuk, jam_pulang, lintas_hari)")
        .eq("uid", currentUser.id)
        .eq("tanggal", yesterdayStr)
        .maybeSingle();
      
      if (jadwalKemarin && jadwalKemarin.shift.lintas_hari) {
        jadwalHariIni = jadwalKemarin;
      }
    }
  }

  // ==========================================
  // 2. LOGIKA DETEKSI KETERLAMBATAN
  // ==========================================
  if (jadwalHariIni) {
    shiftId = jadwalHariIni.shift_id;
    
    // Cek Terlambat hanya saat Check-In
    if (type === "in") {
      const jamMasukShift = jadwalHariIni.shift.jam_masuk; // Contoh: "08:00:00"
      
      // Ambil jam:menit sekarang (format 24 jam)
      const currentTime = now.toTimeString().split(" ")[0]; 
      
      // Bandingkan
      if (currentTime > jamMasukShift) {
        statusMasuk = "Terlambat";
      }
    }
  }

  // ==========================================
  // 3. PENCEGAHAN DOUBLE ABSEN (24 JAM TERAKHIR)
  // ==========================================
  const startSearch = new Date();
  startSearch.setHours(startSearch.getHours() - 24);

  const { data: existing } = await db
    .from("absensi")
    .select("id")
    .eq("uid", currentUser.id)
    .eq("type", type)
    .gte("waktu", startSearch.toISOString());

  if (existing && existing.length > 0) {
    return alert(`Anda sudah ${type === "in" ? "Check-In" : "Check-Out"} dalam 24 jam terakhir.`);
  }

  // ==========================================
  // 4. SIMPAN KE DATABASE
  // ==========================================
  const { error } = await db.from("absensi").insert({
    uid: currentUser.id,
    type,
    lat: currentPos.lat,
    lng: currentPos.lng,
    jarak: Math.round(jarak),
    kantor: kantor.nama,
    shift_id: shiftId,
    status_masuk: statusMasuk
  });

  if (error) return alert("Gagal menyimpan: " + error.message);
  
  let pesan = `✅ ${type === "in" ? "Check-In" : "Check-Out"} berhasil!`;
  if (statusMasuk === "Terlambat") pesan += "\n⚠️ Status: TERLAMBAT";
  
  alert(pesan);
  loadHistory();
}
