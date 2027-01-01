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
  // pg_dump may quote identifiers or leave ordinary lowercase identifiers unquoted.
  const identifier = '("[^"]+"|[a-z_][a-z0-9_$]*)';
  const copyPattern = new RegExp("^COPY\\s+" + identifier + "\\." + identifier + "\\s+\\(.*\\)\\s+FROM stdin;$");
  const unquote = (value) => value.startsWith('"') ? value.slice(1, -1).replace(/""/g, '"') : value;

  for (const line of lines) {
    const match = line.match(copyPattern);
    if (match) {
      if (current) throw new Error("Nested COPY block detected.");
      current = { schema: unquote(match[1]), table: unquote(match[2]), rows: 0 };
      continue;
    }
    if (current && line === "\\.") {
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
const schemaHasPublicTables = /CREATE TABLE\s+(?:"public"|public)\.(?:"[^"]+"|[a-z_][a-z0-9_$]*)/i.test(schemaSql);
if (!schemaHasPublicTables) fail("schema.sql contains no public table definitions.");
if (!/CREATE SCHEMA\s+(?:"auth"|auth)\b/i.test(managedSql) ||
    !/CREATE SCHEMA\s+(?:"storage"|storage)\b/i.test(managedSql)) {
  fail("auth-storage-schema.sql does not appear to define both managed schemas.");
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
