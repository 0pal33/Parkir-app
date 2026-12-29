-- Applied to parkir_dev on 2026-12-29.
-- Keep this migration in version control so fresh environments can reproduce the DEV schema.
-- The three internal receipt tables intentionally remain RLS-disabled pending a reviewed
-- private-schema/access-policy migration; do not expose them via the Data API.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['admin','owner','petugas']::text[]));

create or replace function public.titipan_tambah_batch(
  p_session_id uuid, p_foto_penitip_path text, p_items jsonb
) returns json language plpgsql security definer set search_path = '' as $$
declare
  v jsonb; v_id uuid; v_now timestamp without time zone; v_count integer := 0;
  v_inserted integer; v_hash text; v_nama text; v_penitip text;
  v_qty integer; v_jual integer; v_penitip_harga integer; v_foto_barang text;
begin
  if p_session_id is null then raise exception 'Session ID wajib diisi'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>100 then
    raise exception 'Daftar barang tidak valid (1-100 item)';
  end if;
  v_hash := md5(coalesce(p_foto_penitip_path,'') || '|' || p_items::text);
  insert into public.titipan_batch_receipts(session_id,item_count,request_hash)
  values(p_session_id,jsonb_array_length(p_items),v_hash) on conflict(session_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    if exists(select 1 from public.titipan_batch_receipts where session_id=p_session_id and item_count=jsonb_array_length(p_items) and request_hash=v_hash) then
      return json_build_object('success',true,'duplicate',true,'item_count',jsonb_array_length(p_items));
    end if;
    raise exception 'Session ID sudah digunakan untuk isi transaksi berbeda';
  end if;
  if exists(select 1 from public.titipan_log where session_id=p_session_id) then
    raise exception 'Session ID sudah memiliki log; periksa transaksi sebelum mengulang';
  end if;
  v_now := clock_timestamp() at time zone 'Asia/Jakarta';
  for v in select value from jsonb_array_elements(p_items) loop
    v_nama := nullif(trim(v->>'nama_item'),'');
    v_penitip := nullif(trim(v->>'nama_penitip'),'');
    v_qty := (v->>'qty')::integer; v_jual := (v->>'harga_jual')::integer;
    v_penitip_harga := (v->>'harga_penitip')::integer;
    v_foto_barang := nullif(v->>'foto_barang_path','');
    if v_nama is null or v_penitip is null or v_qty is null or v_qty<=0 or v_jual is null or v_jual<0 or v_penitip_harga is null or v_penitip_harga<=0 then
      raise exception 'Data salah satu barang titipan tidak valid';
    end if;
    insert into public.barang_titipan(nama_item,nama_penitip,qty,harga_jual,harga_penitip,foto_penitip_path,foto_barang_path,foto_penitip,foto_barang,session_id,created_at,updated_at)
    values(v_nama,v_penitip,v_qty,v_jual,v_penitip_harga,p_foto_penitip_path,v_foto_barang,null,null,p_session_id,v_now,v_now)
    returning id into v_id;
    insert into public.titipan_log(session_id,item_id,jenis,qty,total,nama_penitip,foto_penitip_path,foto_bukti_path,foto_penitip,foto_bukti,created_at)
    values(p_session_id,v_id,'masuk',v_qty,0,v_penitip,p_foto_penitip_path,coalesce(v_foto_barang,p_foto_penitip_path),null,null,v_now);
    v_count := v_count + 1;
  end loop;
  return json_build_object('success',true,'duplicate',false,'item_count',v_count);
end; $$;
revoke all on function public.titipan_tambah_batch(uuid,text,jsonb) from public;
grant execute on function public.titipan_tambah_batch(uuid,text,jsonb) to anon, authenticated;

create or replace function public.titipan_hapus_barang(p_item_id uuid)
returns json language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if not public.is_business_manager() then raise exception 'Tidak memiliki izin mengelola barang titipan'; end if;
  if p_item_id is null then raise exception 'ID barang wajib diisi'; end if;
  perform 1 from public.barang_titipan where id=p_item_id for update;
  if not found then raise exception 'Barang titipan tidak ditemukan'; end if;
  delete from public.titipan_log where item_id=p_item_id;
  get diagnostics v_count=row_count;
  delete from public.barang_titipan where id=p_item_id;
  return json_build_object('success',true,'deleted_logs',v_count);
end; $$;
revoke all on function public.titipan_hapus_barang(uuid) from public;
grant execute on function public.titipan_hapus_barang(uuid) to authenticated;

create or replace function public.titipan_last_masuk()
returns setof public.titipan_log language sql stable security invoker set search_path = '' as $$
  select distinct on (l.item_id) l.* from public.titipan_log l
  where l.jenis='masuk' and l.item_id is not null
  order by l.item_id,l.created_at desc,l.id desc;
$$;
revoke all on function public.titipan_last_masuk() from public;
grant execute on function public.titipan_last_masuk() to anon, authenticated;

create or replace function public.stok_tambah_barang(
  p_nama_item text,p_qty integer,p_harga_beli integer,p_harga_jual integer,
  p_qty_pesan integer,p_barang_dihitung boolean,p_urutan bigint
) returns json language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_business_manager() then raise exception 'Tidak memiliki izin mengelola stok'; end if;
  if nullif(trim(coalesce(p_nama_item,'')),'') is null or p_qty is null or p_qty<0 or p_harga_jual is null or p_harga_jual<0 or p_barang_dihitung is null
    or (p_barang_dihitung and (p_harga_beli is null or p_harga_beli<0 or p_qty_pesan is null or p_qty_pesan<=0)) then
    raise exception 'Data barang stok tidak valid';
  end if;
  insert into public.stok_barang(nama_item,qty,harga_beli,harga_jual,qty_pesan,barang_dihitung,urutan,updated_at)
  values(trim(p_nama_item),case when p_barang_dihitung then p_qty else 0 end,case when p_barang_dihitung then p_harga_beli else null end,p_harga_jual,case when p_barang_dihitung then p_qty_pesan else null end,p_barang_dihitung,greatest(coalesce(p_urutan,0),0),clock_timestamp() at time zone 'Asia/Jakarta')
  returning id into v_id;
  return json_build_object('success',true,'id',v_id);
end; $$;
revoke all on function public.stok_tambah_barang(text,integer,integer,integer,integer,boolean,bigint) from public;
grant execute on function public.stok_tambah_barang(text,integer,integer,integer,integer,boolean,bigint) to authenticated;

create or replace function public.stok_hapus_barang(p_item_id uuid)
returns json language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_business_manager() then raise exception 'Tidak memiliki izin mengelola stok'; end if;
  if p_item_id is null then raise exception 'ID barang wajib diisi'; end if;
  perform 1 from public.stok_barang where id=p_item_id for update;
  if not found then raise exception 'Barang stok tidak ditemukan'; end if;
  delete from public.stok_barang where id=p_item_id;
  return json_build_object('success',true);
end; $$;
revoke all on function public.stok_hapus_barang(uuid) from public;
grant execute on function public.stok_hapus_barang(uuid) to authenticated;

create or replace function public.stok_simpan_urutan(p_items jsonb)
returns json language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_id uuid; v_order bigint; v_count integer:=0;
begin
  if not public.is_business_manager() then raise exception 'Tidak memiliki izin mengelola stok'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>500 then raise exception 'Urutan stok tidak valid'; end if;
  for v in select value from jsonb_array_elements(p_items) loop
    v_id := (v->>'id')::uuid; v_order := (v->>'urutan')::bigint;
    if v_id is null or v_order is null or v_order<1 then raise exception 'Data urutan tidak valid'; end if;
    update public.stok_barang set urutan=v_order,updated_at=clock_timestamp() where id=v_id;
    if not found then raise exception 'Item urutan tidak ditemukan'; end if;
    v_count:=v_count+1;
  end loop;
  return json_build_object('success',true,'updated',v_count);
end; $$;
revoke all on function public.stok_simpan_urutan(jsonb) from public;
grant execute on function public.stok_simpan_urutan(jsonb) to authenticated;
