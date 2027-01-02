function escapeHistoryHtml(value){
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;",
    "<":"&lt;",
    ">":"&gt;",
    '"':"&quot;",
    "'":"&#39;"
  })[char])
}

window.dashboardHistoryOpen = false

function hideDashboardForHistory(){

  dashboardHistoryOpen = true

  document.querySelector(".slider").style.display = "none"
  document.getElementById("menuContainer").style.display = "none"

  document.getElementById("historyFullscreen")
  .style.display = "block"
}

function showDashboardAgain(){

  dashboardHistoryOpen = false

  document.querySelector(".slider").style.display = "block"
  document.getElementById("menuContainer").style.display = "flex"

  document.getElementById("historyFullscreen")
  .style.display = "none"

  document.getElementById("historyContent")
  .innerHTML = ""
}

async function showDashboardHistory(type){

  hideDashboardForHistory()

  const titleEl =
  document.getElementById("historyTitle")

  const content =
  document.getElementById("historyContent")

  content.innerHTML = "Loading..."

  const selected=window.isCustom&&window.selectedDates.length>0
  const startISO=window.dashboardShared.wibDateBoundary(selected?window.selectedDates[0]:new Date(),false,selected)
  const endISO=window.dashboardShared.wibDateBoundary(selected?(window.selectedDates[1]||window.selectedDates[0]):new Date(),true,selected)

  async function fetchHistoryPages(buildQuery){
    const rows=[]
    const pageSize=1000
    for(let offset=0;;offset+=pageSize){
      const {data,error}=await buildQuery().range(offset,offset+pageSize-1)
      if(error)return {data:null,error}
      rows.push(...(data||[]))
      if(!data||data.length<pageSize)break
    }
    return {data:rows,error:null}
  }

  let data = []

  /* ===== PARKIR ===== */

  if(type === "parkir"){

    titleEl.innerText = "Riwayat Parkir"

    const { data: parkir, error: parkirError } = await fetchHistoryPages(() =>
      window.supabaseClient.from("parkir_history")
        .select("kode,total_bayar,checkin_at,checkout_at")
        .gte("checkout_at",startISO)
        .lte("checkout_at",endISO)
        .order("checkout_at",{ascending:false})
    )

    if(parkirError){
      console.error("Gagal memuat riwayat parkir:",parkirError)
      content.innerHTML = "Gagal mengambil riwayat parkir"
      return
    }
    data = parkir || []

    renderHistoryTable({
      data,
      content,
      dateKey:"checkout_at",
      columns:[
        "Nama",
        "Masuk",
        "Waktu"
      ],
      row:item=>`
      <tr>
        <td>${escapeHistoryHtml(item.kode || "-")}</td>
        <td>Rp ${window.dashboardShared.formatRupiah(
          window.dashboardShared.calcParkirIncome(item)
        )}</td>
        <td>${window.dashboardShared.formatJam(item.checkout_at)}</td>
      </tr>
      `
    })

    return
  }

  /* ===== BULANAN ===== */

  if(type === "bulanan"){

    titleEl.innerText = "Riwayat Bulanan"

    const { data: bulanan, error: bulananError } =
    await window.supabaseClient
    .from("bulanan_log")
    .select(`
      nama,
      motor,
      nominal,
      paid_at,
      paid_until,
      source
    `)
    .gte("paid_at",startISO)
    .lte("paid_at",endISO)
    .order("paid_at",{
      ascending:false
    })

    if(bulananError){
      console.error("Gagal memuat riwayat pembayaran bulanan:",bulananError)
      content.innerHTML = "Gagal mengambil riwayat pembayaran"
      return
    }

    data = bulanan || []

    renderHistoryTable({
      data,
      content,
      dateKey:"paid_at",
      columns:[
        "Nama",
        "Motor",
        "Masuk",
        "Waktu"
      ],
      row:item=>`
      <tr>
        <td>${escapeHistoryHtml(item.nama || "-")}</td>
        <td>${escapeHistoryHtml(item.motor || "-")}</td>
        <td>
          Rp ${window.dashboardShared.formatRupiah(
            window.dashboardShared.calcBulananIncome(item)
          )}
        </td>
        <td>
          ${window.dashboardShared.formatJam(item.paid_at)}
        </td>
      </tr>
      `
    })

    return
  }

  /* ===== STOK ===== */

  if(type === "stok-income" ||
     type === "stok-expense"){

    let mode =
      type === "stok-income"
      ? "jual"
      : "pesan"

    titleEl.innerText =
      type === "stok-income"
      ? "Riwayat Penjualan Stok"
      : "Riwayat Pembelian Stok"

    const {
      data: stokLog,
      error: logError
    } = await window.supabaseClient
    .from("stok_log")
    .select(`
      item_id,
      qty,
      total,
      created_at,
      jenis,
      nama_item_snapshot
    `)
    .eq("jenis", mode)
    .or("undone.is.null,undone.eq.false")
    .gte("created_at",startISO)
    .lte("created_at",endISO)
    .order("created_at",{
      ascending:false
    })

    if(logError){
      console.log(logError)
      content.innerHTML = "Gagal mengambil data"
      return
    }

    if(!stokLog?.length){
      content.innerHTML = "<p>Tidak ada data</p>"
      return
    }

    const {
      data: stokBarang,
      error: barangError
    } = await window.supabaseClient
    .from("stok_barang")
    .select(`
      id,
      nama_item,
      harga_beli,
      harga_jual
    `)

    if(barangError){
      console.log(barangError)
      content.innerHTML = "Gagal mengambil data"
      return
    }

    const stokMap = window.dashboardShared.createMap(stokBarang)

    data = stokLog.map(log=>({
      ...log,
      barang: stokMap[log.item_id] || null
    }))

    renderHistoryTable({
      data,
      content,
      dateKey:"created_at",
      columns:[
        "Nama",
        type==="stok-income" ? "Terjual" : "Direstok",
        "Total",
        "Waktu"
      ],

      row:item=>`
      <tr>
        <td>
          ${escapeHistoryHtml(item.nama_item_snapshot || item.barang?.nama_item || "Barang tidak tersedia")}
        </td>

        <td>
          ${item.qty || 0}
        </td>

        <td>
          Rp ${window.dashboardShared.formatRupiah(
            type==="stok-income"
            ? window.dashboardShared.calcStokIncome(item, item.barang)
            : window.dashboardShared.calcStokExpense(item, item.barang)
          )}
        </td>

        <td>
          ${window.dashboardShared.formatJam(item.created_at)}
        </td>
      </tr>
      `
    })

    return
  }

  /* ===== TITIPAN ===== */

  if(type === "titipan-income" ||
     type === "titipan-expense"){

    titleEl.innerText =
      type === "titipan-income"
      ? "Riwayat Titipan Masuk"
      : "Riwayat Titipan Keluar"

    const {
      data: titipanLog,
      error: logError
    } = await window.supabaseClient
    .from("titipan_log")
    .select(`
      item_id,
      qty,
      total,
      created_at,
      jenis,
      harga_jual_snapshot,
      harga_penitip_snapshot,
      nama_item_snapshot,
      nama_penitip_snapshot
    `)
    .eq("jenis", type==="titipan-income" ? "masuk" : "ambil")
    .gte("created_at", startISO)
    .lte("created_at", endISO)
    .order("created_at",{
      ascending:false
    })

    if(logError){
      console.log(logError)
      content.innerHTML = "Gagal mengambil data"
      return
    }

    if(!titipanLog?.length){
      content.innerHTML = "<p>Tidak ada data</p>"
      return
    }

    const {
      data: barangTitipan,
      error: barangError
    } = await window.supabaseClient
    .from("barang_titipan")
    .select(`
      id,
      nama_item,
      nama_penitip,
      harga_jual,
      harga_penitip
    `)

    if(barangError){
      console.log(barangError)
      content.innerHTML = "Gagal mengambil data"
      return
    }

    const titipanMap = window.dashboardShared.createMap(barangTitipan)

    data = titipanLog.map(log=>({
      ...log,
      barang: titipanMap[log.item_id] || null
    }))

    renderHistoryTable({
      data,
      content,
      dateKey:"created_at",
      columns:[
        "Nama",
        "Penitip",
        type==="titipan-income" ? "Masuk" : "Keluar",
        "Waktu"
      ],

      row:item=>{

        const barang =
        item.barang || {}

        const masuk =
        window.dashboardShared.calcTitipanIncome(item, barang)

        const keluar =
        window.dashboardShared.calcTitipanExpense(item, barang)

        return `
        <tr>
          <td>
            ${escapeHistoryHtml(item.nama_item_snapshot || barang.nama_item || "Barang tidak tersedia")}
          </td>

          <td>
            ${escapeHistoryHtml(item.nama_penitip_snapshot || item.nama_penitip || barang.nama_penitip || "Penitip tidak tersedia")}
          </td>

          <td>
            Rp ${
              window.dashboardShared.formatRupiah(
                type==="titipan-income"
                ? masuk
                : keluar
              )
            }
          </td>

          <td>
            ${window.dashboardShared.formatJam(item.created_at)}
          </td>
        </tr>
        `
      }
    })

    return
  }
}

function renderHistoryTable({
  data,
  content,
  dateKey,
  columns,
  row
}){

  if(!data.length){
    content.innerHTML = "<p>Tidak ada data</p>"
    return
  }

  const grouped =
  window.dashboardShared.groupByTanggal(data,dateKey)

  let html = ""

  Object.keys(grouped)
  .sort((a,b)=>
    new Date(b) - new Date(a)
  )
  .forEach(date=>{

    html += `
    <div class="historyDate">
      ${escapeHistoryHtml(window.dashboardShared.formatTanggal(date))}
    </div>

    <table class="historyTable">
      <thead>
        <tr>
          ${columns.map(c=>`
          <th>${c}</th>
          `).join("")}
        </tr>
      </thead>
      <tbody>
        ${
          grouped[date]
          .map(row)
          .join("")
        }
      </tbody>
    </table>
    `
  })

  content.innerHTML = html
}