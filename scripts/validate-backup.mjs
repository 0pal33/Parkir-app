import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("backup");
const fail = (message) => {
  console.error("BACKUP VALIDATION FAILED: " + message);
  process.exitCode = 1;
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function readJson(file) {
  return JSON.parse(await readFile(path.join(root, file), "utf8"));
}
function copyBlocks(sql) {
  const lines = sql.split(/\r?\n/);
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(/^COPY\s+"([^"]+)"\."([^"]+)"\s+\(.*\)\s+FROM stdin;$/);
    if (match) {
      if (current) throw new Error("Nested COPY block detected.");
      current = { schema: match[1], table: match[2], rows: 0, terminated: false };
      continue;
    }
    if (current && line === "\\.") {
      current.terminated = true;
      blocks.push(current);
      current = null;
      continue;
    }
    if (current) current.rows++;
  }
  if (current) throw new Error("Unterminated COPY block: " + current.schema + "." + current.table);
  return blocks;
}

const requiredFiles = [
  "roles.sql", "schema.sql", "data.sql",
  "auth-storage-schema.sql", "storage-buckets.json", "storage-manifest.json"
];
for (const file of requiredFiles) {
  try {
    const info = await stat(path.join(root, file));
    if (!info.isFile() || info.size === 0) fail(file + " is missing or empty.");
  } catch {
    fail(file + " is missing.");
  }
}
if (process.exitCode) process.exit(1);

const schemaSql = await readFile(path.join(root, "schema.sql"), "utf8");
const dataSql = await readFile(path.join(root, "data.sql"), "utf8");
const managedSql = await readFile(path.join(root, "auth-storage-schema.sql"), "utf8");
const dataBlocks = copyBlocks(dataSql);
const schemaBlocks = copyBlocks(schemaSql);
if (!schemaSql.includes('"public"."')) fail("schema.sql contains no public schema definitions.");
if (!managedSql.includes('"auth"') || !managedSql.includes('"storage"')) {
  fail("auth-storage-schema.sql does not appear to contain both managed schemas.");
}
const dataKeys = new Set(dataBlocks.map((b) => b.schema + "." + b.table));
for (const key of [
  "auth.users", "auth.identities",
  "public.profiles", "public.parkir", "public.barang_titipan",
  "public.stok_barang", "public.titipan_log",
  "storage.buckets", "storage.objects"
]) {
  if (!dataKeys.has(key)) fail("data.sql is missing expected COPY block " + key);
}
if (schemaBlocks.some((b) => b.schema === "auth" || b.schema === "storage")) {
  console.log("Note: default schema dump contains managed schema blocks; verify CLI behavior.");
}

const bucketsDoc = await readJson("storage-buckets.json");
const manifest = await readJson("storage-manifest.json");
if (!Array.isArray(bucketsDoc.buckets) || bucketsDoc.bucket_count !== bucketsDoc.buckets.length) {
  fail("storage-buckets.json bucket_count does not match its buckets array.");
}
if (!Array.isArray(manifest.files) || manifest.object_count !== manifest.files.length) {
  fail("storage-manifest.json object_count does not match its files array.");
}
const bucketIds = new Set((bucketsDoc.buckets || []).map((b) => b.id));
let totalBytes = 0;
for (const item of manifest.files || []) {
  if (!bucketIds.has(item.bucket)) {
    fail("Manifest references an unknown bucket: " + item.bucket);
    continue;
  }
  if (!item.path || item.path.includes("\\") || item.path.split("/").some((p) => p === "." || p === "..")) {
    fail("Unsafe Storage object path in manifest.");
    continue;
  }
  const bucketRoot = path.resolve(root, "storage", item.bucket);
  const filePath = path.resolve(bucketRoot, item.path);
  if (!filePath.startsWith(bucketRoot + path.sep)) {
    fail("Storage path escapes its bucket directory: " + item.bucket + "/" + item.path);
    continue;
  }
  try {
    const bytes = await readFile(filePath);
    if (bytes.length !== item.size_bytes) fail("Size mismatch: " + item.bucket + "/" + item.path);
    if (sha256(bytes) !== item.sha256) fail("SHA-256 mismatch: " + item.bucket + "/" + item.path);
    totalBytes += bytes.length;
  } catch {
    fail("Storage object file is missing: " + item.bucket + "/" + item.path);
  }
}
if (totalBytes !== manifest.total_bytes) fail("Manifest total_bytes does not match downloaded files.");

if (process.exitCode) process.exit(1);
console.log("Backup preflight passed.");
console.log("COPY blocks: " + dataBlocks.length + "; rows recorded in dump: " + dataBlocks.reduce((n, b) => n + b.rows, 0));
console.log("Storage buckets: " + bucketsDoc.bucket_count + "; objects: " + manifest.object_count + "; bytes: " + totalBytes);
console.log("Note: this is a structural/checksum preflight, NOT a database restore test.");
