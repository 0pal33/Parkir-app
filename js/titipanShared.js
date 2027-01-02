window.TitipanShared = {
  wibParts(date = new Date()){
  const d = date instanceof Date ? date : new Date(date)
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(d)

  const out = {}
  for (const p of parts) {
    if (p.type !== "literal") out[p.type] = p.value
  }
  return out
},

formatDbTimestampWIB(date = new Date()){
  const p = TitipanShared.wibParts(date)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
},

getWibDayRange(date = new Date()){
  const p = TitipanShared.wibParts(date)
  return {
    startDB: `${p.year}-${p.month}-${p.day} 00:00:00`,
    endDB: `${p.year}-${p.month}-${p.day} 23:59:59`
  }
},

parseDbDate(value){
  if(!value) return null
  if(value instanceof Date) return value

  const s = String(value).trim()

  // Timestamp yang sudah memiliki timezone
  if(/Z$|[+-]\d{2}:\d{2}$/.test(s)){
    return new Date(s)
  }

  // Kolom timestamp without time zone kita anggap WIB.
  // Contoh: 2026-07-06 14:36:00 = 14:36 WIB.
  const normalized = s.includes("T")
    ? s
    : s.replace(" ", "T")

  return new Date(`${normalized}+07:00`)
},

nowWIB(){
  return new Date()
},

  formatRupiah(n){
    return "Rp " + Number(n || 0).toLocaleString("id-ID")
  },

  formatJam(dateString){
  const d = TitipanShared.parseDbDate(dateString)
  if(!d || isNaN(d.getTime())) return "-"
  return d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta"
  })
},

formatJamWIB(dateString){
  const d = TitipanShared.parseDbDate(dateString)
  if(!d || isNaN(d.getTime())) return "-"
  return d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta"
  })
},

formatHari(dateString){
  const d = TitipanShared.parseDbDate(dateString)
  if(!d || isNaN(d.getTime())) return "-"
  return d.toLocaleDateString("id-ID", {
    weekday: "long",
    timeZone: "Asia/Jakarta"
  })
},

  formatTanggal(dateString){
    const [year, month, day] = String(dateString || "").split("-")
    const d = new Date(Number(year), Number(month) - 1, Number(day))
    return d.toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric"
    })
  },

  formatTanggalPendek(dateString){
  const d = TitipanShared.parseDbDate(dateString)
  if(!d || isNaN(d.getTime())) return "-"
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Jakarta"
  })
},

  async isAdmin(){
  if(!window.Auth){
    return false
  }

  // Dalam modul titipan, tampilan pengelolaan bisnis tersedia
  // untuk Admin dan Owner. Pengaturan keamanan tetap Admin-only.
  return await Auth.isBusinessManager()
},

  uid(){
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID()
    }

    return "xxxxxx-xxxx-4xxx-yxxx-xxxxxx".replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0
      const v = c === "x" ? r : (r & 0x3 | 0x8)
      return v.toString(16)
    })
  },

  escapeHtml(str){
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
  },

  escapeJs(str){
    return String(str ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\n/g, " ")
      .replace(/\r/g, " ")
  },

  // Konteks inline JavaScript di dalam atribut HTML.
  escapeJsAttr(str){
    return TitipanShared.escapeHtml(TitipanShared.escapeJs(str))
  },

  normalizeText(str){
    return String(str || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase()
  },
  
  storageBucket: "titipan-images",

safeImageSrc(value, fallback = ""){
  const v = String(value || "").trim()
  if (!v) return fallback || ""

  // Foto kamera hanya menerima format raster; SVG tidak diterima.
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(v)) return v

  try {
    const url = new URL(v)
    if (url.protocol === "https:" || url.protocol === "http:") return url.href
  } catch (e) {}

  return fallback || ""
},

resolveImageSrc(pathOrBase64, fallback = ""){
  const v = String(pathOrBase64 || "").trim()

  if(!v){
    return fallback || ""
  }

  const direct = TitipanShared.safeImageSrc(v, "")
  if(direct) return direct

  if(window.supabaseClient){
    const { data } = window.supabaseClient
      .storage
      .from("titipan-images")
      .getPublicUrl(v)

    return data?.publicUrl || fallback || ""
  }

  return fallback || ""
},

async uploadDataUrlToStorage(dataUrl, folder){
  if(!dataUrl || typeof dataUrl !== "string"){
    throw new Error("Foto tidak valid")
  }

  // Hanya izinkan format raster yang dihasilkan kamera.
  // SVG ditolak agar tidak ada konten aktif yang masuk ke Storage.
  if(!/^data:image\/(jpeg|png|webp);base64,/i.test(dataUrl)){
    throw new Error("Format foto harus JPEG, PNG, atau WebP")
  }

  const res = await fetch(dataUrl)
  const blob = await res.blob()
  const allowedTypes = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  }
  const ext = allowedTypes[blob.type]

  if(!ext){
    throw new Error("Tipe file foto tidak diizinkan")
  }

  // Batasi ukuran agar unggahan tidak membebani Storage dan jaringan.
  const maxBytes = 10 * 1024 * 1024
  if(blob.size <= 0 || blob.size > maxBytes){
    throw new Error("Ukuran foto maksimal 10 MB")
  }

  const path = `${folder}/${Date.now()}-${TitipanShared.uid()}.${ext}`

  const { error } = await window.supabaseClient
    .storage
    .from("titipan-images")
    .upload(path, blob, {
      contentType: blob.type,
      upsert: false
    })

  if(error){
    throw error
  }

  return path
},
  
  formatNamaBaris(str, maxWordsPerLine = 3){
  const words = String(str || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  if(words.length === 0) return "-"

  const lines = []
  for(let i = 0; i < words.length; i += maxWordsPerLine){
    lines.push(words.slice(i, i + maxWordsPerLine).join(" "))
  }

  return lines.map(line => TitipanShared.escapeHtml(line)).join("<br>")
},

  clampQty(n){
    const x = parseInt(n || 0)
    if (isNaN(x) || x < 0) return 0
    return x
  },

  rekomendasiHargaJual(hargaPenitip){
    const p = Number(hargaPenitip || 0)
    const step = Math.ceil(p / 1000) + 1
    return Math.max(2, step) * 1000
  },

  recommendedLabel(hargaPenitip){
    const h = Number(hargaPenitip || 0)
    if (!h) return "Rekomendasi otomatis akan muncul di sini"
    return "Rekomendasi: Rp " + TitipanShared.rekomendasiHargaJual(h).toLocaleString("id-ID")
  },

  bindAutoHarga(penitipInput, jualInput, labelEl, options = {}){
    if (!penitipInput || !jualInput) return

    const initialPenitip=TitipanShared.clampQty(penitipInput.value)
    const initialRekom=initialPenitip>0?TitipanShared.rekomendasiHargaJual(initialPenitip):0
    const currentPrice=Number(options.currentPrice??jualInput.value??0)
    if(options.preserveCustom===true&&currentPrice>0&&currentPrice!==initialRekom) jualInput.dataset.manual="1"
    const applyAuto = () => {
      const p = TitipanShared.clampQty(penitipInput.value)
      const rekom = p > 0 ? TitipanShared.rekomendasiHargaJual(p) : 0

      if (labelEl) {
        labelEl.textContent = p > 0
          ? "Rekomendasi: Rp " + rekom.toLocaleString("id-ID")
          : "Rekomendasi otomatis akan muncul di sini"
      }

      if (jualInput.dataset.manual === "1") {
        jualInput.style.color = "#111"
        return
      }

      if (p > 0) {
        jualInput.value = rekom
      } else {
        jualInput.value = ""
      }

      jualInput.dataset.manual = "0"
      jualInput.style.color = "#999"
    }

    penitipInput.addEventListener("input", applyAuto)

    jualInput.addEventListener("input", () => {
      jualInput.dataset.manual = "1"
      jualInput.style.color = "#111"
    })

    applyAuto()
  },

  formatLastMasuk(log){
  if (!log) {
    return `
      <div class="lastMasukBlock">
        <div class="judul">Terakhir masuk</div>
        <div class="nilai">-</div>
      </div>
    `
  }

  const qty = Number(log.qty || 0)
  const hari = TitipanShared.formatHari(log.created_at)
  const tanggal = TitipanShared.formatTanggalPendek(log.created_at)
  const jam = TitipanShared.formatJamWIB(log.created_at)

  return `
    <div class="lastMasukBlock">
      <div class="judul">Terakhir masuk</div>
      <div class="nilai">${qty} pcs</div>
      <div class="nilai">${hari}</div>
      <div class="nilai">${tanggal}</div>
      <div class="nilai">${jam} WIB</div>
    </div>
  `
},
  isSameWIBDay(a, b){
    const d1 = new Date(
      new Date(a).toLocaleString("en-US", { timeZone: "Asia/Jakarta" })
    )

    const d2 = new Date(
      new Date(b).toLocaleString("en-US", { timeZone: "Asia/Jakarta" })
    )

    return d1.getFullYear() === d2.getFullYear()
      && d1.getMonth() === d2.getMonth()
      && d1.getDate() === d2.getDate()
  },

groupByTanggal(data, key = "created_at"){
  const grouped = {}

  ;(data || []).forEach(item => {
    const value = item?.[key]
    if(!value) return

    const d = TitipanShared.parseDbDate(value)
    if(!d || isNaN(d.getTime())) return

    const p = TitipanShared.wibParts(d)

    const dateKey = `${p.year}-${p.month}-${p.day}`

    if(!grouped[dateKey]){
      grouped[dateKey] = []
    }

    grouped[dateKey].push(item)
  })

  return grouped
},

  groupBySession(data){
    const grouped = {}
    ;(data || []).forEach(item => {
      const key = item.session_id || `single-${item.id}`
      if (!grouped[key]) grouped[key] = []
      grouped[key].push(item)
    })
    return grouped
  },

  sortByCreatedAtAsc(items){
    return [...(items || [])].sort((a, b) => {
      return new Date(a.created_at || 0) - new Date(b.created_at || 0)
    })
  },

  sortByCreatedAtDesc(items){
    return [...(items || [])].sort((a, b) => {
      return new Date(b.created_at || 0) - new Date(a.created_at || 0)
    })
  }
}