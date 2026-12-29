-- Use an absolute server timestamp for timestamptz columns, and explicitly
-- convert to WIB only for the legacy timestamp-without-time-zone columns.
create or replace function public.titipan_tambah_batch(
  p_session_id uuid, p_foto_penitip_path text, p_items jsonb
) returns json language plpgsql security definer set search_path = '' as $$
declare
  v jsonb; v_id uuid; v_now timestamptz := clock_timestamp();
  v_count integer:=0; v_inserted integer; v_hash text;
  v_nama text; v_penitip text; v_qty integer; v_jual integer;
  v_penitip_harga integer; v_foto_barang text;
begin
  if p_session_id is null then raise exception 'Session ID wajib diisi'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>100 then
    raise exception 'Daftar barang tidak valid (1-100 item)';
  end if;
  v_hash:=md5(coalesce(p_foto_penitip_path,'')||'|'||p_items::text);
  insert into public.titipan_batch_receipts(session_id,item_count,request_hash)
  values(p_session_id,jsonb_array_length(p_items),v_hash) on conflict(session_id) do nothing;
  get diagnostics v_inserted=row_count;
  if v_inserted=0 then
    if exists(select 1 from public.titipan_batch_receipts where session_id=p_session_id and item_count=jsonb_array_length(p_items) and request_hash=v_hash) then
      return json_build_object('success',true,'duplicate',true,'item_count',jsonb_array_length(p_items));
    end if;
    raise exception 'Session ID sudah digunakan untuk isi transaksi berbeda';
  end if;
  if exists(select 1 from public.titipan_log where session_id=p_session_id) then
    raise exception 'Session ID sudah memiliki log; periksa transaksi sebelum mengulang';
  end if;
  for v in select value from jsonb_array_elements(p_items) loop
    v_nama:=nullif(trim(v->>'nama_item'),'');
    v_penitip:=nullif(trim(v->>'nama_penitip'),'');
    v_qty:=(v->>'qty')::integer; v_jual:=(v->>'harga_jual')::integer;
    v_penitip_harga:=(v->>'harga_penitip')::integer;
    v_foto_barang:=nullif(v->>'foto_barang_path','');
    if v_nama is null or v_penitip is null or v_qty is null or v_qty<=0 or v_jual is null or v_jual<0 or v_penitip_harga is null or v_penitip_harga<=0 then
      raise exception 'Data salah satu barang titipan tidak valid';
    end if;
    insert into public.barang_titipan(nama_item,nama_penitip,qty,harga_jual,harga_penitip,foto_penitip_path,foto_barang_path,foto_penitip,foto_barang,session_id,created_at,updated_at)
    values(v_nama,v_penitip,v_qty,v_jual,v_penitip_harga,p_foto_penitip_path,v_foto_barang,null,null,p_session_id,v_now,v_now at time zone 'Asia/Jakarta')
    returning id into v_id;
    insert into public.titipan_log(session_id,item_id,jenis,qty,total,nama_penitip,foto_penitip_path,foto_bukti_path,foto_penitip,foto_bukti,created_at)
    values(p_session_id,v_id,'masuk',v_qty,0,v_penitip,p_foto_penitip_path,coalesce(v_foto_barang,p_foto_penitip_path),null,null,v_now at time zone 'Asia/Jakarta');
    v_count:=v_count+1;
  end loop;
  return json_build_object('success',true,'duplicate',false,'item_count',v_count);
end; $$;
revoke all on function public.titipan_tambah_batch(uuid,text,jsonb) from public;
grant execute on function public.titipan_tambah_batch(uuid,text,jsonb) to anon, authenticated;
