-- Keep legacy timestamp-without-time-zone stock timestamps in WIB.
-- Use a table-specific trigger so other tables keep their existing timestamp behavior.
create or replace function public.stok_barang_set_updated_at_wib()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at := clock_timestamp() at time zone 'Asia/Jakarta';
  return new;
end;
$function$;

drop trigger if exists trg_update_stok_barang on public.stok_barang;

create trigger trg_update_stok_barang
before update on public.stok_barang
for each row
execute function public.stok_barang_set_updated_at_wib();

-- Preserve titipan transaction history when a master item is deleted.
-- item_id is nullable and has no foreign key in the active schema.
create or replace function public.titipan_hapus_barang(p_item_id uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_archived integer := 0;
begin
  if not public.is_business_manager() then
    raise exception 'Tidak memiliki izin mengelola barang titipan';
  end if;
  if p_item_id is null then
    raise exception 'ID barang wajib diisi';
  end if;

  perform 1 from public.barang_titipan where id = p_item_id for update;
  if not found then
    raise exception 'Barang titipan tidak ditemukan';
  end if;

  update public.titipan_log set item_id = null where item_id = p_item_id;
  get diagnostics v_archived = row_count;

  delete from public.barang_titipan where id = p_item_id;

  return json_build_object(
    'success', true,
    'archived_logs', v_archived,
    'deleted_logs', 0
  );
end;
$function$;
