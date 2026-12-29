-- Applied to parkir_dev on 2026-12-29.
-- Preserve the sale and payout prices used when a titipan arrival is confirmed.
alter table public.titipan_log
  add column if not exists harga_jual_snapshot integer,
  add column if not exists harga_penitip_snapshot integer;

create or replace function public.proses_kedatangan_titipan(
  p_item_id uuid,
  p_qty_terjual integer,
  p_qty_titip_baru integer,
  p_session_id uuid,
  p_nama_penitip text,
  p_foto_bukti_path text default null
) returns json
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_item public.barang_titipan%rowtype;
  v_now timestamptz := clock_timestamp();
  v_total numeric;
begin
  if p_item_id is null then raise exception 'ID barang wajib diisi'; end if;
  if p_qty_terjual is null or p_qty_terjual < 0 then raise exception 'Qty terjual tidak valid'; end if;
  if p_qty_titip_baru is null or p_qty_titip_baru < 0 then raise exception 'Qty titip baru tidak valid'; end if;
  if p_session_id is null then raise exception 'Session ID wajib diisi'; end if;
  if nullif(trim(p_nama_penitip), '') is null then raise exception 'Nama penitip wajib diisi'; end if;

  select * into v_item
  from public.barang_titipan
  where id = p_item_id
  for update;

  if not found then raise exception 'Barang titipan tidak ditemukan'; end if;
  if p_qty_terjual > coalesce(v_item.qty, 0) then raise exception 'Qty terjual melebihi stok'; end if;
  if lower(trim(v_item.nama_penitip)) <> lower(trim(p_nama_penitip)) then
    raise exception 'Barang yang dipilih harus milik penitip yang sama';
  end if;

  v_total := coalesce(v_item.harga_penitip, 0) * p_qty_terjual;

  update public.barang_titipan
  set qty = p_qty_titip_baru,
      updated_at = v_now at time zone 'Asia/Jakarta',
      session_id = p_session_id
  where id = p_item_id;

  insert into public.titipan_log (
    session_id,item_id,jenis,qty,total,nama_penitip,
    foto_penitip_path,foto_bukti_path,foto_penitip,foto_bukti,created_at,
    harga_jual_snapshot,harga_penitip_snapshot
  ) values (
    p_session_id,p_item_id,'ambil',p_qty_terjual,v_total,trim(p_nama_penitip),
    v_item.foto_penitip_path,p_foto_bukti_path,null,null,v_now,
    v_item.harga_jual,v_item.harga_penitip
  );

  if p_qty_titip_baru > 0 then
    insert into public.titipan_log (
      session_id,item_id,jenis,qty,total,nama_penitip,
      foto_penitip_path,foto_bukti_path,foto_penitip,foto_bukti,created_at,
      harga_jual_snapshot,harga_penitip_snapshot
    ) values (
      p_session_id,p_item_id,'masuk',p_qty_titip_baru,0,trim(p_nama_penitip),
      v_item.foto_penitip_path,p_foto_bukti_path,null,null,v_now,
      v_item.harga_jual,v_item.harga_penitip
    );
  end if;

  return json_build_object(
    'success',true,
    'item_id',p_item_id,
    'qty_terjual',p_qty_terjual,
    'qty_titip_baru',p_qty_titip_baru,
    'total_bayar',v_total
  );
end;
$function$;
