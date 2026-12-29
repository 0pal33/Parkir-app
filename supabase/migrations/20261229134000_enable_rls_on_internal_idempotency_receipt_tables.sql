-- Internal idempotency/receipt tables are accessed only inside trusted
-- SECURITY DEFINER RPCs owned by postgres. No direct Data API access is needed.
-- Keep RLS enabled and intentionally create no policies.
alter table public.titipan_batch_receipts enable row level security;
alter table public.stok_order_batches enable row level security;
alter table public.stok_reset_receipts enable row level security;
