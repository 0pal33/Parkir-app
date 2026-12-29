alter table public.stok_log
  add column if not exists nama_item_snapshot text;

alter table public.titipan_log
  add column if not exists nama_item_snapshot text,
  add column if not exists nama_penitip_snapshot text;

update public.stok_log l
set nama_item_snapshot = b.nama_item
from public.stok_barang b
where l.item_id = b.id
  and l.nama_item_snapshot is null;

update public.titipan_log l
set nama_item_snapshot = b.nama_item,
    nama_penitip_snapshot = coalesce(l.nama_penitip,b.nama_penitip)
from public.barang_titipan b
where l.item_id = b.id
  and (l.nama_item_snapshot is null or l.nama_penitip_snapshot is null);

create or replace function public.capture_stok_log_name_snapshot()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.nama_item_snapshot is null then
    select b.nama_item into new.nama_item_snapshot
    from public.stok_barang b
    where b.id = new.item_id;
  end if;
  return new;
end;
$$;

create or replace function public.capture_titipan_log_name_snapshot()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.nama_item_snapshot is null or new.nama_penitip_snapshot is null then
    select
      coalesce(new.nama_item_snapshot,b.nama_item),
      coalesce(new.nama_penitip_snapshot,new.nama_penitip,b.nama_penitip)
    into new.nama_item_snapshot,new.nama_penitip_snapshot
    from public.barang_titipan b
    where b.id = new.item_id;
  end if;
  return new;
end;
$$;

revoke all on function public.capture_stok_log_name_snapshot() from public, anon, authenticated;
revoke all on function public.capture_titipan_log_name_snapshot() from public, anon, authenticated;

drop trigger if exists trg_capture_stok_log_name_snapshot on public.stok_log;
create trigger trg_capture_stok_log_name_snapshot
before insert on public.stok_log
for each row execute function public.capture_stok_log_name_snapshot();

drop trigger if exists trg_capture_titipan_log_name_snapshot on public.titipan_log;
create trigger trg_capture_titipan_log_name_snapshot
before insert on public.titipan_log
for each row execute function public.capture_titipan_log_name_snapshot();
