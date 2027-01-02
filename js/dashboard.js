function handleDashboardQueryError(label,error){
  if(!error) return

  console.error("Dashboard gagal memuat "+label+":",error)

  ;["incomeTotal","expenseTotal","grandTotal"].forEach(id=>{
    const el=document.getElementById(id)
    if(el) el.innerText="Gagal memuat"
  })

  throw new Error("Gagal memuat "+label+": "+(error.message || "Kesalahan database"))
}

window.dashboardData = {}
window.selectedDates = []
window.isCustom = false
window.dashboardRows = {
  parkir: [],
  bulanan: [],
  stok: [],
  titipan: [],
  parkirHistory: []
}

function rupiah(n){
  return window.dashboardShared.formatRupiah(n)
}

function nowWIB(){
  return new Date(
    new Date().toLocaleString("en-US",{timeZone:"Asia/Jakarta"})
  )
}

async function loadDashboard(){

  const selected=window.isCustom&&window.selectedDates.length>0
  const startISO=window.dashboardShared.wibDateBoundary(selected?window.selectedDates[0]:new Date(),false,selected)
  const endISO=window.dashboardShared.wibDateBoundary(selected?(window.selectedDates[1]||window.selectedDates[0]):new Date(),true,selected)

  async function fetchAllPages(buildQuery){
    const rows=[];const pageSize=1000
    for(let offset=0;;offset+=pageSize){
      const {data,error}=await buildQuery().range(offset,offset+pageSize-1)
      if(error)return {data:null,error}
      rows.push(...(data||[]));if(!data||data.length<pageSize)break
    }
    return {data:rows,error:null}
  }
  let {data:parkirHistory,error:parkirError}=await fetchAllPages(()=>window.supabaseClient.from("parkir_history").select("kode, checkin_at, checkout_at, total_bayar").gte("checkout_at",startISO).lte("checkout_at",endISO))
  handleDashboardQueryError("riwayat parkir",parkirError)
  let {data:bulanan,error:bulananError}=await fetchAllPages(()=>window.supabaseClient.from("bulanan_log").select("nama, motor, nominal, paid_at, paid_until, source").gte("paid_at",startISO).lte("paid_at",endISO))
  handleDashboardQueryError("riwayat pembayaran bulanan",bulananError)
  let {data:stok,error:stokError}=await fetchAllPages(()=>window.supabaseClient.from("stok_log").select("*").or("undone.is.null,undone.eq.false").gte("created_at",startISO).lte("created_at",endISO))
  handleDashboardQueryError("riwayat stok",stokError)
  let {data:titipan,error:titipanError}=await fetchAllPages(()=>window.supabaseClient.from("titipan_log").select("*").gte("created_at",startISO).lte("created_at",endISO))
  handleDashboardQueryError("riwayat titipan",titipanError)

  /* ===== MASTER STOK ===== */

  let { data: stokBarang,error:stokBarangError } = await window.supabaseClient
  .from("stok_barang")
  .select(`
    id,
    nama_item,
    harga_beli,
    harga_jual
  `)

  handleDashboardQueryError("master stok",stokBarangError)

  const stokMap = window.dashboardShared.createMap(stokBarang)

  /* ===== MASTER TITIPAN ===== */

  let { data: barangTitipan,error:barangTitipanError } = await window.supabaseClient
  .from("barang_titipan")
  .select(`
    id,
    nama_item,
    nama_penitip,
    harga_jual,
    harga_penitip
  `)

  handleDashboardQueryError("master titipan",barangTitipanError)

  const titipanMap = window.dashboardShared.createMap(barangTitipan)

  window.dashboardRows = {
    parkir: [],
    bulanan: bulanan ?? [],
    stok: stok ?? [],
    titipan: titipan ?? [],
    parkirHistory: parkirHistory ?? [],
    stokMap,
    titipanMap
  }

  // ===== HITUNG =====

  let income = 0
  let expense = 0

  let checkoutTotal = 0
  let checkoutCount = 0

  let bulananTotal = 0
  let bulananCount = 0

  let stokIncomeTotal = 0
  let stokExpenseTotal = 0

  let titipanIncomeTotal = 0
  let titipanExpenseTotal = 0

  let stokIncomeItems = new Set()
  let stokExpenseItems = new Set()
  let titipanItems = new Set()

  // PARKIR
  ;(parkirHistory ?? []).forEach(p=>{
    let tarif = window.dashboardShared.calcParkirIncome(p)

    income += tarif
    checkoutTotal += tarif
    checkoutCount++
  })

  // BULANAN
  ;(bulanan ?? []).forEach(b=>{
    let val = window.dashboardShared.calcBulananIncome(b)
    income += val
    bulananTotal += val
    bulananCount++
  })

  // STOK
  ;(stok ?? []).forEach(s=>{
    const barang = stokMap[s.item_id] || null

    if(s.jenis === "jual"){
      const val = window.dashboardShared.calcStokIncome(s, barang)
      income += val
      stokIncomeTotal += val
      if(s.nama_item_snapshot || barang?.nama_item){
        stokIncomeItems.add(s.nama_item_snapshot || barang.nama_item)
      }
    }

    if(s.jenis === "pesan"){
      const val = window.dashboardShared.calcStokExpense(s, barang)
      expense += val
      stokExpenseTotal += val
      if(s.nama_item_snapshot || barang?.nama_item){
        stokExpenseItems.add(s.nama_item_snapshot || barang.nama_item)
      }
    }
  })

  // TITIPAN
  ;(titipan ?? []).forEach(t=>{
    const barang = titipanMap[t.item_id] || null

    if(t.jenis === "ambil"){
      const masuk = window.dashboardShared.calcTitipanIncome(t, barang)
      const keluar = window.dashboardShared.calcTitipanExpense(t, barang)

      income += masuk
      expense += keluar

      titipanIncomeTotal += masuk
      titipanExpenseTotal += keluar

      if(t.nama_item_snapshot || barang?.nama_item){
        titipanItems.add(t.nama_item_snapshot || barang.nama_item)
      }
    }
  })

  // SIMPAN
  window.dashboardData = {
    checkoutTotal,
    checkoutCount,
    bulananTotal,
    bulananCount,
    stokIncomeTotal,
    stokExpenseTotal,
    stokIncomeItems: stokIncomeItems.size,
    stokExpenseItems: stokExpenseItems.size,
    titipanIncomeTotal,
    titipanExpenseTotal,
    titipanItems: titipanItems.size
  }

  console.log("Dashboard Data:", window.dashboardData)

  // RENDER
  document.getElementById("incomeTotal").innerText = rupiah(income)
  document.getElementById("expenseTotal").innerText = rupiah(expense)
  document.getElementById("grandTotal").innerText = rupiah(income - expense)

  if(typeof renderBreakdown === "function"){
    renderBreakdown()
  }

  if(typeof renderBreakdownDetail === "function"){
    renderBreakdownDetail()
  }
}

function refreshDashboard(){
  loadDashboard()
}

window.addEventListener("load", () => {
  loadDashboard()
})