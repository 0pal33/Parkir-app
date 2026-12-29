-- Manager-only RPCs must not be callable with the public anon key.
-- Petugas-facing titipan creation/arrival and read-only latest-arrival remain
-- available to anon as required by the existing operational flow.
revoke execute on function public.stok_tambah_barang(text,integer,integer,integer,integer,boolean,bigint) from anon;
revoke execute on function public.stok_hapus_barang(uuid) from anon;
revoke execute on function public.stok_simpan_urutan(jsonb) from anon;
revoke execute on function public.titipan_hapus_barang(uuid) from anon;
