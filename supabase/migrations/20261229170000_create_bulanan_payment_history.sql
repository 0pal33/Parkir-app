create table if not exists public.bulanan_log (
  id uuid primary key default gen_random_uuid(),
  bulanan_id uuid,
  nama text not null,
  motor text,
  nominal numeric not null check (nominal >= 0),
  paid_at timestamptz not null,
  paid_until date,
  source text not null default 'payment',
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists bulanan_log_paid_at_idx
  on public.bulanan_log (paid_at desc);
create index if not exists bulanan_log_bulanan_id_idx
  on public.bulanan_log (bulanan_id);

alter table public.bulanan_log enable row level security;
drop policy if exists "Read bulanan payment history" on public.bulanan_log;
create policy "Read bulanan payment history"
  on public.bulanan_log for select to anon, authenticated
  using (true);
grant select on public.bulanan_log to anon, authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.bulanan_log from anon, authenticated;

insert into public.bulanan_log
  (bulanan_id,nama,motor,nominal,paid_at,paid_until,source)
select id,nama,motor,coalesce(last_paid_amount,0),last_paid_at,paid_until,'legacy_backfill'
from public.bulanan
where last_paid_at is not null;

create or replace function public.capture_bulanan_payment_history()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.last_paid_at is not null
     and new.last_paid_amount is not null
     and (
       old.last_paid_at is distinct from new.last_paid_at
       or old.last_paid_amount is distinct from new.last_paid_amount
     ) then
    insert into public.bulanan_log
      (bulanan_id,nama,motor,nominal,paid_at,paid_until,source)
    values
      (new.id,new.nama,new.motor,new.last_paid_amount,new.last_paid_at,new.paid_until,'payment');
  end if;
  return new;
end;
$$;

revoke all on function public.capture_bulanan_payment_history() from public, anon, authenticated;

drop trigger if exists trg_capture_bulanan_payment_history on public.bulanan;
create trigger trg_capture_bulanan_payment_history
after update of last_paid_at,last_paid_amount on public.bulanan
for each row execute function public.capture_bulanan_payment_history();
