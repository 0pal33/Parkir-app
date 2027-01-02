window.StokCore = {

saveOrder(){
localStorage.setItem("STOK.LAST_ORDER",JSON.stringify(STOK.LAST_ORDER))
if(STOK.LAST_ORDER_ID) localStorage.setItem("STOK.LAST_ORDER_ID",STOK.LAST_ORDER_ID)
},

loadOrder(){
let x=localStorage.getItem("STOK.LAST_ORDER")

if(x){
try{
STOK.LAST_ORDER=JSON.parse(x)||[]
STOK.LAST_ORDER_ID=localStorage.getItem("STOK.LAST_ORDER_ID")
}catch(e){
STOK.LAST_ORDER=[]
}
}
},

clearOrder(){
STOK.LAST_ORDER=[]
STOK.LAST_ORDER_ID=null
localStorage.removeItem("STOK.LAST_ORDER")
localStorage.removeItem("STOK.LAST_ORDER_ID")
},

rupiah(n){
return "Rp " + Number(n||0).toLocaleString("id-ID")
},

nowWIB(){return new Date()},

sameDay(a,b){
return a.getFullYear()===b.getFullYear() &&
a.getMonth()===b.getMonth() &&
a.getDate()===b.getDate()
},

async loadData(skipNonStokReset=false){

this.loadOrder()

const {data,error}=await window.supabaseClient
.from("stok_barang")
.select("*")
.order("urutan",{ascending:true})
.order("nama_item",{ascending:true})

if(error){
alert(error.message)
return
}

STOK.DATA = data || []

if(!skipNonStokReset){
  await this.resetNonStokHarian()
}

StokUI.renderList()
this.loadDashboard()
},

async loadDashboard(){

const now=this.nowWIB()
const todayKey=StokShared.wibDateKey(now)
const startISO=new Date(`${todayKey}T00:00:00+07:00`).toISOString()
const endISO=new Date(Date.parse(startISO)+86400000).toISOString()

const {data}=await window.supabaseClient
.from("stok_log")
.select("*")
.or("undone.is.null,undone.eq.false")
.gte("created_at",startISO)
.lt("created_at",endISO)
.order("created_at",{ascending:false})

let masuk=0
let keluar=0

;(data||[]).forEach(i=>{
let t=new Date(i.created_at)

if(!this.sameDay(now,new Date(t.toLocaleString("en-US",{timeZone:"Asia/Jakarta"})))) return

if(i.jenis==="jual") masuk+=Number(i.total||0)
if(i.jenis==="pesan") keluar+=Number(i.total||0)
})

STOK.LOG_HARI_INI = (data||[]).filter(i=>{
  let t = new Date(i.created_at)
  return this.sameDay(
    now,
    new Date(t.toLocaleString("en-US",{timeZone:"Asia/Jakarta"}))
  )
})

pendapatan.innerText=this.rupiah(masuk)
pengeluaran.innerText=this.rupiah(keluar)
},

setFilter(mode){
STOK.FILTER_MODE = mode
StokUI.renderList()
},

initSortable(){

let el = document.getElementById("listArea")

if(STOK.sortableInstance){
STOK.sortableInstance.destroy()
}

STOK.sortableInstance = Sortable.create(el,{
animation:150,
handle:".menuDots",
delay:300,
delayOnTouchOnly:true,
ghostClass:"dragging",
fallbackOnBody: true,
swapThreshold: 0.65,
forceFallback: true,
touchStartThreshold: 5,

onStart: function(){
  STOK.isDragging = true
},

onEnd: function () {

  setTimeout(()=> STOK.isDragging = false, 100)

  clearTimeout(STOK.dragSaveTimeout)

STOK.dragSaveTimeout = setTimeout(async ()=>{

    let items = [...document.querySelectorAll(".item")]
    let newOrder = items.map(el => el.dataset.id)

    STOK.DATA.sort((a,b)=>{
      return newOrder.indexOf(a.id) - newOrder.indexOf(b.id)
    })

    let updates = STOK.DATA.map((item, index) => ({
      id: item.id,
      urutan: index + 1
    }))

    const {data,error} = await window.supabaseClient.rpc(
      "stok_simpan_urutan",
      {p_items:updates}
    )
    if(error) {
      console.error("Gagal menyimpan urutan stok:",error)
      alert("Gagal menyimpan urutan: "+error.message)
      return
    }
    if(!data?.success) throw new Error("Urutan stok gagal disimpan")

    await StokCore.loadData()

  },300) // delay 300ms
}
})
},

async editNama(id,nama){

let baru=prompt("Nama item:",nama)
if(!baru) return

await window.supabaseClient
.from("stok_barang")
.update({
nama_item:baru,
updated_at:StokShared.formatDbTimestampWIB()
})
.eq("id",id)

StokCore.loadData()
},

async editJual(id,harga){

let baru=prompt("Harga jual:",harga)
if(baru===null){
  window.loadingAction = false
  return
}

baru=parseInt(baru||0)

await window.supabaseClient
.from("stok_barang")
.update({
harga_jual:baru,
updated_at:StokShared.formatDbTimestampWIB()
})
.eq("id",id)

StokCore.loadData()
},

async editQty(id,qtyLama,hargaJual,dihitung){

if(window.loadingAction) return
window.loadingAction = true

try {
  const teks = dihitung ? "Stok baru:" : "Jumlah terjual:"
  const raw = prompt(teks,qtyLama)

  if(raw === null) return

  const baru = Number.parseInt(raw,10)
  if(!Number.isInteger(baru) || baru < 0){
    alert("Input tidak valid")
    return
  }

  const item = (STOK.DATA || []).find(x=>x.id===id)
  if(!item){
    alert("Item tidak ditemukan")
    return
  }

  if(dihitung && baru > Number(item.qty || 0)){
    alert("Barang stok tidak boleh melebihi stok saat ini")
    return
  }

  const qtyJual = dihitung
    ? Number(item.qty || 0) - baru
    : baru

  if(qtyJual <= 0){
    if(dihitung){
      alert("Tidak ada penjualan untuk dicatat")
      return
    }
    alert("Jumlah penjualan harus lebih dari 0")
    return
  }

  const { data, error } = await window.supabaseClient.rpc(
    "stok_catat_penjualan",
    {
      p_item_id: id,
      p_qty: qtyJual
    }
  )

  if(error) throw error
  if(!data?.success) throw new Error("Transaksi stok gagal")

  STOK.LAST_UNDO = null
  await StokCore.loadData()
} catch(err) {
  console.error("Gagal mencatat penjualan stok:",err)
  alert("Gagal mencatat penjualan: " + (err?.message || "Kesalahan tidak diketahui"))
} finally {
  window.loadingAction = false
}
},

async undoItem(){
  alert("Undo stok sementara dinonaktifkan. Transaksi stok harus dibalik melalui prosedur audit agar riwayat tetap konsisten.")
},

klikDots(e,el){

  if(STOK.isDragging) return

  clearTimeout(STOK.clickTimeout)

STOK.clickTimeout = setTimeout(()=>{
    this.hapusItem(
      el.dataset.id,
      el.dataset.nama
    )
  },150) // delay kecil
},

async hapusItem(id,nama){
 if(STOK.isDeleting) return
 STOK.isDeleting=true
 try{
   if(!confirm("Hapus item:\\n"+nama+" ?")) return
   const {data,error}=await window.supabaseClient.rpc("stok_hapus_barang",{p_item_id:id})
   if(error) throw error
   if(!data?.success) throw new Error("Penghapusan barang gagal")
   await StokCore.loadData()
 }catch(err){
   console.error("Gagal menghapus barang stok:",err)
   alert("Gagal menghapus barang: "+(err?.message||"Kesalahan tidak diketahui"))
 }finally{STOK.isDeleting=false}
},

formTambah(){

judul.style.display="none"
searchBox.style.display="none"
listArea.style.display="none"
pesanArea.style.display="none"
auditArea.style.display="none"
formArea.style.display="block"

formArea.innerHTML=`

<div class="box">

<h3>Tambah Barang</h3>

<input id="f_nama" placeholder="Nama barang">

<div id="wrapBeli">
  <input id="f_beli" type="number" placeholder="Harga beli">
</div>

<div id="wrapAwal">
  <input id="f_awal" type="number" placeholder="Masukkan stok barang saat ini">
</div>

<div class="checkLine">
  <input type="checkbox" id="f_dihitung" checked onchange="StokCore.toggleHitung()">
  <span>Barang dihitung</span>
</div>

<div id="wrapJual">
  <input id="f_jual" type="number" placeholder="Harga jual">
</div>

<div id="wrapQtypesan">
  <input id="f_qtypesan" type="number" placeholder="Jumlah tiap restok">
</div>

<div class="rowBtn">
  <button class="green" onclick="StokCore.simpanBarang()">Simpan</button>
  <button class="red" onclick="StokUI.renderList()">Batal</button>
</div>

</div>
`

StokCore.toggleHitung()
},

toggleHitung(){

  const check = document.getElementById("f_dihitung")
  const wrapBeli = document.getElementById("wrapBeli")
  const wrapAwal = document.getElementById("wrapAwal")
  const wrapJual = document.getElementById("wrapJual")
  const wrapQtypesan = document.getElementById("wrapQtypesan")

  if(!check || !wrapBeli || !wrapAwal || !wrapJual || !wrapQtypesan){
    return
  }

  const dihitung = check.checked

  wrapBeli.style.display = dihitung ? "block" : "none"
  wrapAwal.style.display = dihitung ? "block" : "none"
  wrapQtypesan.style.display = dihitung ? "block" : "none"

  wrapJual.style.display = "block"
},

async simpanBarang(){
  
if(window.loadingSimpan) return
window.loadingSimpan = true

try{

  const nama = document.getElementById("f_nama").value.trim()
  const dihitung = document.getElementById("f_dihitung").checked

  const beli = parseInt(document.getElementById("f_beli").value || 0)
  const awal = parseInt(document.getElementById("f_awal").value || 0)
  const jual = parseInt(document.getElementById("f_jual").value || 0)
  const qtypesan = parseInt(document.getElementById("f_qtypesan").value || 1)

  if(!nama){
    alert("Nama wajib")
    return
  }

  if(jual < 0){
    alert("Harga jual tidak valid")
    return
  }

  if(dihitung){
    if(beli < 0 || awal < 0 || qtypesan <= 0){
      alert("Data stok tidak valid")
      return
    }
  }

  const payload = {
  nama_item: nama,
  urutan: STOK.DATA.length + 1,
  qty: dihitung ? awal : 0,
  harga_beli: dihitung ? beli : null,
  harga_jual: jual,
  qty_pesan: dihitung ? qtypesan : null,
  barang_dihitung: dihitung,
  updated_at: StokShared.formatDbTimestampWIB()
}

  const {data,error} = await window.supabaseClient.rpc(
    "stok_tambah_barang",
    {
      p_nama_item: payload.nama_item,
      p_qty: payload.qty,
      p_harga_beli: payload.harga_beli,
      p_harga_jual: payload.harga_jual,
      p_qty_pesan: payload.qty_pesan,
      p_barang_dihitung: payload.barang_dihitung,
      p_urutan: payload.urutan
    }
  )

  if(error) throw error
  if(!data?.success) throw new Error("Tambah barang stok gagal")

  await StokCore.loadData(true)

}catch(err){
  alert("Gagal simpan: " + err.message)
  console.log(err)
}finally{
  window.loadingSimpan = false
}
},

async resetQtyStok(){

  const ok=confirm("Reset qty semua barang stok menjadi 0?\n\nAksi ini akan dicatat di riwayat stok.")
  if(!ok) return

  try{
    const {data,error}=await window.supabaseClient.rpc("stok_reset_semua_qty")
    if(error) throw error
    if(!data?.success) throw new Error("Reset qty stok gagal")

    STOK.LAST_UNDO=null
    this.clearOrder()
    await this.loadData(true)
    alert("Qty stok berhasil direset ke 0")
  }catch(err){
    console.error("resetQtyStok error:",err)
    alert("Gagal reset qty stok: "+(err?.message||"Kesalahan tidak diketahui"))
  }
},

openPesan(){

judul.style.display="none"
searchBox.style.display="none"
listArea.style.display="none"
formArea.style.display="none"
auditArea.style.display="none"
pesanArea.style.display="block"

let html=`<div class="box">
<h3>Pesan Barang</h3>

<div class="tableWrap">
<table class="tbl">
<tr>
<th>✔</th>
<th>Nama Barang</th>
<th>Harga Beli</th>
<th>Tambah</th>
<th>Stok</th>
</tr>
`

STOK.DATA.forEach((i,idx)=>{

if(i.barang_dihitung!==true) return

html+=`
<tr>
<td>
<input type="checkbox" data-index="${idx}" ${i.qty <= 4 ? "checked" : ""}>
</td>

<td style="text-align:left">
${StokShared.escapeHtml(i.nama_item)}
</td>

<td>
<input inputmode="numeric" id="beli_${idx}" value="${i.harga_beli||0}">
</td>

<td>
<input inputmode="numeric" id="qty_${idx}" value="${i.qty_pesan||1}">
</td>

<td>${i.qty}</td>
</tr>
`
})

html+=`
</table>
</div>

<div class="rowBtn">
<button class="blue" onclick="StokCore.tambahManual()">Tambah</button>
<button class="green" onclick="StokCore.kirimPesan()">Kirim WA</button>
<button class="red" onclick="StokUI.renderList()">Batal</button>
</div>

</div>
`

pesanArea.innerHTML=html
},

async kirimPesan(){

if(window.loadingPesan) return
window.loadingPesan = true
try{
  const checks = pesanArea.querySelectorAll("input[type=checkbox]")
  const textLines = ["Pesan barang:"]
  const items = []
  for(const el of checks){
    if(!el.checked) continue
    const idx = Number(el.dataset.index), item = STOK.DATA[idx]
    if(!item) throw new Error("Barang pesanan tidak ditemukan")
    const beli = Number.parseInt(document.getElementById("beli_"+idx)?.value || "0",10)
    const qty = Number.parseInt(document.getElementById("qty_"+idx)?.value || "0",10)
    const dasar = Math.max(1,Number.parseInt(item.qty_pesan || "1",10))
    if(!Number.isInteger(beli)||beli<0||!Number.isInteger(qty)||qty<=0) throw new Error("Harga beli atau jumlah pesanan tidak valid")
    items.push({item_id:item.id,qty,harga_beli:beli,dasar})
    textLines.push("- "+item.nama_item)
  }
  if(!items.length){alert("Pilih barang dulu");return}
  let pending = null
  try { pending = JSON.parse(localStorage.getItem("STOK.PENDING_ORDER") || "null") } catch(e) {}
  const samePending=pending && JSON.stringify(pending.items||[])===JSON.stringify(items)
  const orderId=samePending?pending.id:((window.crypto&&crypto.randomUUID)?crypto.randomUUID():TitipanShared.uid())
  const requestItems=items
  const requestText=textLines
  localStorage.setItem("STOK.PENDING_ORDER",JSON.stringify({id:orderId,items:requestItems,textLines:requestText}))
  const {data,error}=await window.supabaseClient.rpc("stok_proses_pesanan",{p_order_id:orderId,p_items:requestItems})
  if(error) throw error
  if(!data?.success) throw new Error("Pesanan stok gagal diproses")
  localStorage.removeItem("STOK.PENDING_ORDER")
  STOK.LAST_ORDER_ID=orderId
  STOK.LAST_ORDER=requestItems.map(x=>({id:x.item_id,nama:STOK.DATA.find(y=>y.id===x.item_id)?.nama_item||"",qty:x.qty,beli:x.harga_beli,dasar:x.dasar}))
  this.saveOrder()
  await this.loadData()
  window.open("https://wa.me/6282132517947?text="+encodeURIComponent(requestText.join("\n")),"_blank")
}catch(err){
  console.error("kirimPesan error:",err)
  alert("Gagal memproses pesanan: "+(err?.message||"Kesalahan tidak diketahui"))
}finally{window.loadingPesan=false}
},

async tambahManual(){

if(window.loadingTambah) return
window.loadingTambah=true
try{
  const checks=pesanArea.querySelectorAll("input[type=checkbox]"),items=[]
  for(const el of checks){
    if(!el.checked) continue
    const idx=Number(el.dataset.index),item=STOK.DATA[idx]
    if(!item) throw new Error("Barang restok tidak ditemukan")
    const beli=Number.parseInt(document.getElementById("beli_"+idx)?.value||"0",10)
    const qty=Number.parseInt(document.getElementById("qty_"+idx)?.value||"0",10)
    const dasar=Math.max(1,Number.parseInt(item.qty_pesan||"1",10))
    if(!Number.isInteger(beli)||beli<0||!Number.isInteger(qty)||qty<=0) throw new Error("Harga beli atau jumlah restok tidak valid")
    items.push({item_id:item.id,qty,harga_beli:beli,dasar})
  }
  if(!items.length){alert("Pilih barang dulu");return}
  let pending = null
  try { pending = JSON.parse(localStorage.getItem("STOK.PENDING_RESTOCK") || "null") } catch(e) {}
  const samePending=pending && JSON.stringify(pending.items||[])===JSON.stringify(items)
  const batchId=samePending?pending.id:((window.crypto&&crypto.randomUUID)?crypto.randomUUID():TitipanShared.uid())
  const requestItems=items
  localStorage.setItem("STOK.PENDING_RESTOCK",JSON.stringify({id:batchId,items:requestItems}))
  const {data,error}=await window.supabaseClient.rpc("stok_tambah_manual_batch",{p_batch_id:batchId,p_items:requestItems})
  if(error) throw error
  if(!data?.success) throw new Error("Restok gagal disimpan")
  localStorage.removeItem("STOK.PENDING_RESTOCK")
  await this.loadData()
  StokUI.renderList()
  alert(data.duplicate?"Batch restok ini sudah pernah disimpan":"Stok berhasil ditambah")
}catch(err){
  console.error("tambahManual error:",err)
  alert("Gagal menambah stok: "+(err?.message||"Kesalahan tidak diketahui"))
}finally{window.loadingTambah=false}
},

showAuditRestok(){

judul.style.display="none"
searchBox.style.display="none"
listArea.style.display="none"
formArea.style.display="none"
pesanArea.style.display="none"
auditArea.style.display="block"

let html=`<div class="box"><h3>Audit Restok</h3>`

if(STOK.LAST_ORDER.length===0){
html+=`Tidak ada pesanan terakhir`
}else{

STOK.LAST_ORDER.forEach((i,idx)=>{

html+=`
<div class="item">

<div style="flex:1">
<div class="nama">${StokShared.escapeHtml(i.nama)}</div>
</div>

<input class="smallInput" id="restok_${idx}" value="${i.qty}">
<button class="red" onclick="StokCore.stokKosong(${idx})">✖</button>

</div>
`
})

html+=`
<button class="green" onclick="StokCore.simpanAuditRestok()">Simpan Audit</button>
`
}

html+=`
<button class="gray" onclick="StokUI.renderList()">Kembali</button>
</div>
`

auditArea.innerHTML=html
},

stokKosong(idx){

let ok=confirm("Yakin stok datang = 0 ?")

if(!ok) return

document.getElementById("restok_"+idx).value=0
},

async simpanAuditRestok(){

if(!STOK.LAST_ORDER_ID){alert("ID pesanan tidak ditemukan. Muat ulang daftar pesanan sebelum audit.");return}
try{
  const {data:logs,error:logError}=await window.supabaseClient.from("stok_log").select("id,item_id,qty").eq("order_id",STOK.LAST_ORDER_ID).eq("jenis","pesan")
  if(logError) throw logError
  const items=(logs||[]).map(log=>{
    const idx=STOK.LAST_ORDER.findIndex(x=>x.id===log.item_id)
    const input=idx>=0?document.getElementById("restok_"+idx):null
    const qtyReal=Number.parseInt(input?.value??String(log.qty),10)
    if(!Number.isInteger(qtyReal)||qtyReal<0) throw new Error("Qty hasil audit tidak valid")
    return {log_id:log.id,qty_real:qtyReal}
  })
  if(!items.length) throw new Error("Log pesanan tidak ditemukan")
  const {data,error}=await window.supabaseClient.rpc("stok_audit_pesanan",{p_order_id:STOK.LAST_ORDER_ID,p_items:items})
  if(error) throw error
  if(!data?.success) throw new Error("Audit pesanan gagal")
  this.clearOrder()
  await this.loadData()
  StokUI.renderList()
  alert("Audit restok berhasil disimpan")
}catch(err){
  console.error("simpanAuditRestok error:",err)
  alert("Gagal menyimpan audit: "+(err?.message||"Kesalahan tidak diketahui"))
}
},

async batalPesanan(){

if(!STOK.LAST_ORDER_ID||STOK.LAST_ORDER.length===0){alert("ID pesanan terakhir tidak ditemukan");return}
if(!confirm("Batalkan pesanan terakhir?")) return
try{
  const {data,error}=await window.supabaseClient.rpc("stok_batalkan_pesanan",{p_order_id:STOK.LAST_ORDER_ID})
  if(error) throw error
  if(!data?.success) throw new Error("Pembatalan pesanan gagal")
  this.clearOrder()
  await this.loadData()
  StokUI.renderList()
  alert("Pesanan terakhir berhasil dibatalkan")
}catch(err){
  console.error("batalPesanan error:",err)
  alert("Gagal membatalkan pesanan: "+(err?.message||"Kesalahan tidak diketahui"))
}
},

async resetNonStokHarian(){

  const today=StokShared.wibDateKey(StokShared.nowWIB())
  if(localStorage.getItem("STOK.LAST_RESET")===today) return
  const {data,error}=await window.supabaseClient.rpc("stok_reset_nonstok_harian",{p_reset_date:today})
  if(error) throw error
  if(!data?.success) throw new Error("Reset stok nonstok gagal")
  localStorage.setItem("STOK.LAST_RESET",today)
}


}