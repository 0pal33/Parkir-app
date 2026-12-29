
create or replace function public.stok_proses_pesanan(p_order_id uuid, p_items jsonb)
returns json
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v jsonb;
  v_id uuid;
  v_qty integer;
  v_beli integer;
  v_dasar integer;
  v_item public.stok_barang%rowtype;
  v_count integer:=0;
  v_inserted integer;
  v_hash text;
begin
  if not public.is_business_manager() then
    raise exception 'Tidak memiliki izin mengelola stok';
  end if;

  if p_order_id is null
     or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items)<1
     or jsonb_array_length(p_items)>100 then
    raise exception 'Data pesanan tidak valid';
  end if;

  -- Prevent ambiguous before/after price history for the same item.
  if (
    select count(*) <> count(distinct value->>'item_id')
    from jsonb_array_elements(p_items)
  ) then
    raise exception 'Barang yang sama tidak boleh muncul lebih dari sekali dalam satu pesanan';
  end if;

  v_hash:=md5(p_items::text);
  insert into public.stok_order_batches(order_id,item_count,request_hash)
  values(p_order_id,jsonb_array_length(p_items),v_hash)
  on conflict do nothing;
  get diagnostics v_inserted=row_count;

  if v_inserted=0 then
    if exists(
      select 1 from public.stok_order_batches
      where order_id=p_order_id
        and item_count=jsonb_array_length(p_items)
        and request_hash=v_hash
        and status='ordered'
    ) then
      return json_build_object('success',true,'duplicate',true,'order_id',p_order_id);
    end if;
    raise exception 'ID pesanan sudah pernah digunakan untuk isi transaksi berbeda atau statusnya sudah berubah';
  end if;

  for v in select value from jsonb_array_elements(p_items) loop
    begin
      v_id:=(v->>'item_id')::uuid;
      v_qty:=(v->>'qty')::integer;
      v_beli:=(v->>'harga_beli')::integer;
      v_dasar:=greatest(coalesce((v->>'dasar')::integer,1),1);
    exception when others then
      raise exception 'Format salah satu item pesanan tidak valid';
    end;

    if v_qty is null or v_qty<=0 or v_beli is null or v_beli<0 then
      raise exception 'Qty atau harga beli tidak valid';
    end if;

    select * into v_item
    from public.stok_barang
    where id=v_id
    for update;

    if not found or v_item.barang_dihitung is distinct from true then
      raise exception 'Barang stok tidak ditemukan atau bukan barang stok';
    end if;

    update public.stok_barang
    set qty=coalesce(qty,0)+v_qty,
        harga_beli=v_beli,
        updated_at=clock_timestamp()
    where id=v_id;

    insert into public.stok_log(
      item_id,jenis,qty,total,action_type,before_qty,after_qty,
      before_harga_beli,after_harga_beli,order_id
    )
    values(
      v_id,'pesan',v_qty,
      round((v_beli::numeric/v_dasar)*v_qty)::integer,
      'order',v_item.qty,coalesce(v_item.qty,0)+v_qty,
      v_item.harga_beli,v_beli,p_order_id
    );
    v_count:=v_count+1;
  end loop;

  return json_build_object(
    'success',true,'duplicate',false,
    'order_id',p_order_id,'item_count',v_count
  );
end;
$function$;

create or replace function public.stok_batalkan_pesanan(p_order_id uuid)
returns json
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_log public.stok_log%rowtype;
  v_item public.stok_barang%rowtype;
  v_count integer:=0;
  v_price_restored integer:=0;
  v_price_preserved integer:=0;
begin
  if not public.is_business_manager() then
    raise exception 'Tidak memiliki izin mengelola stok';
  end if;

  if p_order_id is null then
    raise exception 'ID pesanan wajib diisi';
  end if;

  perform 1
  from public.stok_order_batches
  where order_id=p_order_id and status='ordered'
  for update;

  if not found then
    raise exception 'Pesanan tidak ditemukan atau sudah diaudit/dibatalkan';
  end if;

  for v_log in
    select *
    from public.stok_log
    where order_id=p_order_id
      and jenis='pesan'
      and not coalesce(undone,false)
    for update
  loop
    select * into v_item
    from public.stok_barang
    where id=v_log.item_id
    for update;

    if not found or coalesce(v_item.qty,0)<v_log.qty then
      raise exception 'Stok berubah; pembatalan tidak aman untuk %',v_item.nama_item;
    end if;

    -- Restore the price only if no later transaction has replaced this order's price.
    if v_log.before_harga_beli is not null
       and v_log.after_harga_beli is not null
       and v_item.harga_beli is not distinct from v_log.after_harga_beli then
      update public.stok_barang
      set qty=coalesce(qty,0)-v_log.qty,
          harga_beli=v_log.before_harga_beli,
          updated_at=clock_timestamp()
      where id=v_log.item_id;
      v_price_restored:=v_price_restored+1;
    else
      update public.stok_barang
      set qty=coalesce(qty,0)-v_log.qty,
          updated_at=clock_timestamp()
      where id=v_log.item_id;

      if v_log.before_harga_beli is not null
         and v_log.after_harga_beli is not null then
        v_price_preserved:=v_price_preserved+1;
      end if;
    end if;

    update public.stok_log
    set undone=true,action_type='order_cancelled'
    where id=v_log.id;

    v_count:=v_count+1;
  end loop;

  update public.stok_order_batches
  set status='cancelled',updated_at=clock_timestamp()
  where order_id=p_order_id;

  return json_build_object(
    'success',true,
    'item_count',v_count,
    'price_restored',v_price_restored,
    'price_preserved_due_to_later_change',v_price_preserved
  );
end;
$function$;
