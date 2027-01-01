# Wayahe DEV backup restore guide

## Scope and safety

This archive is for the DEV project `parkir_dev` only. Restore only into a disposable, isolated recovery environment. Never use the production project as a restore target.

The archive contains:
- `roles.sql`: custom database roles and role settings.
- `schema.sql`: application/public schema dump. Supabase CLI excludes managed schemas by design.
- `data.sql`: data-only dump, including managed Auth/Storage rows where included by the CLI.
- `auth-storage-schema.sql`: diagnostic snapshot of managed schema definitions. **Do not apply this entire file over a Supabase-managed Auth/Storage installation.**
- Storage bucket configuration, object manifest, and downloaded object files.

## Important managed-schema rule

Supabase provisions and migrates `auth` and `storage` as part of its platform stack. The data-only dump expects compatible target tables to exist. The target's Auth, Storage, and Postgres service versions must be compatible with the source backup.

Use `auth-storage-schema.sql` to inspect differences and identify project customizations. Selectively restore only required custom policies, triggers, and functions after reviewing dependencies. Do not overwrite built-in managed tables, indexes, functions, or migration history blindly.

## Restore sequence

1. Verify the encrypted archive SHA-256 before decryption.
2. Decrypt and extract into a new isolated recovery environment.
3. Verify `SHA256SUMS`.
4. Provision a fresh Supabase stack/project with compatible Postgres, Auth, and Storage service versions.
5. Review `roles.sql` and restore only roles/settings appropriate to the isolated target.
6. Restore `schema.sql` into the empty application database.
7. Restore `data.sql` only after checking that the target managed schemas have all referenced tables and compatible columns.
8. Restore bucket configuration and object metadata/files using the supported Storage API or a version-matched Storage restore procedure; do not assume copying files directly into the Storage volume is sufficient.
9. Apply reviewed custom Auth/Storage policies and triggers.
10. Verify row counts, constraints, indexes, functions, triggers, RLS policies, login, public/private object reads, object byte sizes, SHA-256, and MIME types.

## Validation boundary

`scripts/validate-backup.mjs` checks dump structure, expected COPY blocks, Storage manifest consistency, file presence, byte sizes, and SHA-256. It does **not** prove that a database can be restored. A separate full restore test against a version-matched isolated Supabase stack is mandatory before declaring recovery readiness or enabling retention deletion.

No automatic deletion/retention cleanup is enabled by this workflow.
