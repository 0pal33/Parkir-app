window.dashboardShared = {

  /* =========================
     MASTER MAP
  ========================= */

  createMap(data = []){

    const map = {}

    ;(data || []).forEach(item=>{
      if(item && item.id !== undefined && item.id !== null){
        map[item.id] = item
      }
    })

    return map
  },

  /* =========================
     FORMAT
  ========================= */

  formatRupiah(n){
    return Number(n || 0).toLocaleString("id-ID")
  },

  wibDateKey(value = new Date(), selectedDate = false){
    if(typeof value === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return value
    const d=value instanceof Date?value:new Date(value)
    const opts=selectedDate?{year:"numeric",month:"2-digit",day:"2-digit"}:{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}
    const parts=new Intl.DateTimeFormat("en-CA",opts).formatToParts(d)
    const part=t=>parts.find(p=>p.type===t)?.value||""
    return `${part("year")}-${part("month")}-${part("day")}`
  },
  wibDateBoundary(value,endOfDay=false,selectedDate=false){
    const key=window.dashboardShared.wibDateKey(value,selectedDate)
    return new Date(`${key}T${endOfDay?"23:59:59.999":"00:00:00"}+07:00`).toISOString()
  },
  formatJam(dateString){

    const d = new Date(dateString)

    return d.toLocaleTimeString(
      "id-ID",
      {
        hour:"2-digit",
        minute:"2-digit",
        second:"2-digit",
        hour12:false,
        timeZone:"Asia/Jakarta"
      }
    )
  },

  formatTanggal(dateString){

    const parts = String(dateString || "").split("-")
    const year = Number(parts[0] || 0)
    const month = Number(parts[1] || 1)
    const day = Number(parts[2] || 1)

    // Use UTC noon as a stable calendar date, then format explicitly in WIB.
    const d = new Date(Date.UTC(year, month - 1, day, 12))

    return d.toLocaleDateString(
      "id-ID",
      {
        day:"numeric",
        month:"long",
        year:"numeric",
        timeZone:"Asia/Jakarta"
      }
    )
  },

  groupByTanggal(
    data,
    key="created_at"
  ){

    const grouped = {}

    ;(data || []).forEach(item=>{

      const value = item?.[key]
      if(!value) return

      const date = new Date(value)
      if(Number.isNaN(date.getTime())) return

      // Build YYYY-MM-DD directly from WIB calendar parts.
      // Do not round-trip a WIB-local date through toISOString(),
      // because that can shift post-midnight dates back one day.
      const parts = new Intl.DateTimeFormat(
        "en-CA",
        {
          timeZone:"Asia/Jakarta",
          year:"numeric",
          month:"2-digit",
          day:"2-digit"
        }
      ).formatToParts(date)

      const part = type => parts.find(p => p.type === type)?.value || ""
      const dateKey = `${part("year")}-${part("month")}-${part("day")}`

      if(!grouped[dateKey]){
        grouped[dateKey] = []
      }

      grouped[dateKey].push(item)

    })

    return grouped
  },

  /* =========================
     PERIOD LABEL
  ========================= */

  formatPeriodLabel(dates){

    if(!dates || dates.length===0){
      return "Hari ini"
    }

    const bulan = [
      "Jan","Feb","Mar",
      "Apr","Mei","Jun",
      "Jul","Agu","Sep",
      "Okt","Nov","Des"
    ]

    const sorted = [...dates].sort((a,b)=>a-b)

    const a = sorted[0]
    const b = sorted[sorted.length - 1]

    const d1 = a.getDate()
    const m1 = bulan[a.getMonth()]
    const y1 = String(a.getFullYear()).slice(-2)

    const d2 = b.getDate()
    const m2 = bulan[b.getMonth()]
    const y2 = String(b.getFullYear()).slice(-2)

    const sameDay =
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()

    const sameMonthYear =
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth()

    const sameYear =
      a.getFullYear() === b.getFullYear()

    if(sameDay){
      return `${d1} ${m1} ${y1}`
    }

    if(sameMonthYear){
      return `${d1} - ${d2} ${m2} ${y2}`.replace(/\s+/g, " ").trim()
    }

    if(sameYear){
      return `${d1} ${m1} - ${d2} ${m2} ${y2}`.replace(/\s+/g, " ").trim()
    }

    return `${d1} ${m1} ${y1} - ${d2} ${m2} ${y2}`.replace(/\s+/g, " ").trim()
  },

  /* =========================
     PARKIR / BULANAN
  ========================= */

  calcParkirIncome(log){

    if(log?.total_bayar !== null && log?.total_bayar !== undefined){
      return Number(log.total_bayar || 0)
    }

    if(
      typeof hitungTarifParkir === "function" &&
      typeof hitungDurasiParkir === "function" &&
      log?.checkin_at &&
      log?.checkout_at
    ){
      return Number(
        hitungTarifParkir(
          hitungDurasiParkir(
            new Date(log.checkin_at),
            new Date(log.checkout_at)
          )
        ) || 0
      )
    }

    return 0
  },

  calcBulananIncome(log){
    return Number(log?.nominal ?? log?.last_paid_amount ?? 0)
  },

  /* =========================
     STOK
  ========================= */

  calcStokIncome(log, barang){

    // A stored zero is a valid historical amount, not a missing value.
    if(log?.total !== null && log?.total !== undefined){
      return Number(log.total) || 0
    }

    // Legacy fallback only when no transaction amount was stored.
    const qty = Number(log?.qty || 0)
    const hargaJual = Number(barang?.harga_jual || 0)

    return hargaJual * qty
  },

  calcStokExpense(log, barang){

    // A stored zero is a valid historical amount, not a missing value.
    if(log?.total !== null && log?.total !== undefined){
      return Number(log.total) || 0
    }

    // Legacy fallback only when no transaction amount was stored.
    const qty = Number(log?.qty || 0)
    const hargaBeli = Number(barang?.harga_beli || 0)

    return hargaBeli * qty
  },

  /* =========================
     TITIPAN
     - pendapatan = harga jual × qty
     - pengeluaran = total log payout penitip
  ========================= */

  calcTitipanIncome(log, barang){

    const qty = Number(log?.qty || 0)
    const hargaJual = log?.harga_jual_snapshot !== null &&
      log?.harga_jual_snapshot !== undefined
        ? Number(log.harga_jual_snapshot || 0)
        : Number(barang?.harga_jual || 0)

    return hargaJual * qty
  },

  calcTitipanExpense(log, barang){

    // RPC stores the payout total at transaction time, including legitimate zero.
    if(log?.total !== null && log?.total !== undefined){
      return Number(log.total) || 0
    }

    // Prefer a stored snapshot if a legacy row has no total.
    if(log?.harga_penitip_snapshot !== null &&
       log?.harga_penitip_snapshot !== undefined){
      return Number(log.harga_penitip_snapshot || 0) * Number(log?.qty || 0)
    }

    // Last-resort fallback for legacy rows without any historical price.
    const qty = Number(log?.qty || 0)
    const hargaPenitip = Number(barang?.harga_penitip || 0)

    return hargaPenitip * qty
  }

}
