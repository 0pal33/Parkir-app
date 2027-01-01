import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const PROJECT_HOST = "vvfaeybdbgsvhifxfzsg.supabase.co";
const RECIPIENT = "afrupradana2@gmail.com";
const MAX_PART_BYTES = 10 * 1024 * 1024;

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error("GitHub Actions secret/variable is missing: " + name);
  return value;
}
function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}
function encodePath(value) {
  return value.split("/").map(encodeURIComponent).join("/");
}
async function fetchRetry(url, options = {}, label = "request") {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(url, options);
      if (response.ok) return response;
      const body = await response.text();
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) {
        throw new Error(label + " failed (" + response.status + "): " + body.slice(0, 500));
      }
      lastError = new Error(label + " temporary failure (" + response.status + ")");
    } catch (error) {
      lastError = error;
    }
    await sleep(Math.min(1000 * (2 ** attempt), 12000));
  }
  throw lastError || new Error(label + " failed after retries");
}
function config() {
  const base = new URL(required("SUPABASE_URL"));
  if (base.hostname !== PROJECT_HOST || base.protocol !== "https:") {
    throw new Error("Refusing backup: SUPABASE_URL is not the approved DEV project host.");
  }
  return {
    base,
    serviceKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    resendKey: required("RESEND_API_KEY"),
    from: required("ARCHIVE_FROM_EMAIL")
  };
}
async function downloadStorage() {
  const { base, serviceKey } = config();
  const headers = {
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    "Content-Type": "application/json"
  };
  const bucketUrl = new URL("/storage/v1/bucket", base.origin);
  const bucketResponse = await fetchRetry(bucketUrl, { headers }, "Storage bucket listing");
  const buckets = await bucketResponse.json();
  if (!Array.isArray(buckets) || buckets.length === 0) {
    throw new Error("No Storage buckets found; refusing to create an incomplete backup.");
  }
  for (const bucket of buckets) {
    if (!bucket || typeof bucket.id !== "string" || !bucket.id ||
        bucket.id.includes("/") || bucket.id.includes("\\") || bucket.id === "." || bucket.id === "..") {
      throw new Error("Unsafe or invalid Storage bucket ID detected.");
    }
  }
  await writeFile("backup/storage-buckets.json", JSON.stringify({
    project: "parkir_dev",
    bucket_count: buckets.length,
    buckets
  }, null, 2) + "\n");

  const allFiles = [];
  for (const bucket of buckets) {
    const bucketId = bucket.id;
    const root = path.resolve("backup/storage", bucketId);
    await mkdir(root, { recursive: true });
    const queue = [""];
    const visitedFolders = new Set([""]);
    const files = new Map();

    while (queue.length) {
      const prefix = queue.shift();
      let offset = 0;
      while (true) {
        const listUrl = new URL("/storage/v1/object/list/" + encodeURIComponent(bucketId), base.origin);
        const response = await fetchRetry(listUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            prefix,
            limit: 1000,
            offset,
            sortBy: { column: "name", order: "asc" }
          })
        }, "Storage listing for bucket " + bucketId);
        const entries = await response.json();
        if (!Array.isArray(entries)) {
          throw new Error("Unexpected Storage list response for bucket " + bucketId + ", prefix " + prefix);
        }
        for (const entry of entries) {
          if (!entry || typeof entry.name !== "string" || !entry.name) continue;
          if (entry.id == null) {
            const folder = prefix + entry.name + "/";
            if (!visitedFolders.has(folder)) {
              visitedFolders.add(folder);
              queue.push(folder);
            }
          } else {
            files.set(prefix + entry.name, entry);
          }
        }
        if (entries.length < 1000) break;
        offset += entries.length;
      }
    }

    for (const [objectName, metadata] of files) {
      const objectUrl = new URL(
        "/storage/v1/object/authenticated/" + encodeURIComponent(bucketId) + "/" + encodePath(objectName),
        base.origin
      );
      const response = await fetchRetry(objectUrl, { headers }, "Storage object download from " + bucketId);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length) throw new Error("Empty Storage object: " + bucketId + "/" + objectName);
      const target = path.resolve(root, objectName);
      if (!target.startsWith(root + path.sep)) {
        throw new Error("Unsafe Storage object path detected in bucket " + bucketId);
      }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes);
      allFiles.push({
        bucket: bucketId,
        path: objectName,
        id: metadata.id || null,
        owner: metadata.owner || null,
        owner_id: metadata.owner_id || null,
        user_metadata: metadata.user_metadata || null,
        metadata: metadata.metadata || null,
        size_bytes: bytes.length,
        content_type: response.headers.get("content-type") || metadata.metadata?.mimetype || null,
        created_at: metadata.created_at || null,
        updated_at: metadata.updated_at || null,
        sha256: sha256(bytes)
      });
    }
    console.log("Storage bucket " + bucketId + ": " + files.size + " files downloaded.");
  }

  if (allFiles.length === 0 && buckets.some(bucket => bucket.id !== "db-backups")) {
    console.log("Warning: Storage buckets exist but no objects were found.");
  }
  allFiles.sort((a, b) => (a.bucket + "/" + a.path).localeCompare(b.bucket + "/" + b.path));
  await writeFile("backup/storage-manifest.json", JSON.stringify({
    project: "parkir_dev",
    bucket_count: buckets.length,
    object_count: allFiles.length,
    total_bytes: allFiles.reduce((sum, item) => sum + item.size_bytes, 0),
    files: allFiles
  }, null, 2) + "\n");
  console.log("Storage backup complete: " + buckets.length + " buckets, " + allFiles.length + " files.");
}

async function sendArchive(archivePath) {
  const { resendKey, from } = config();
  const archive = await readFile(archivePath);
  const archiveName = path.basename(archivePath);
  const overallHash = sha256(archive);
  const partCount = Math.ceil(archive.length / MAX_PART_BYTES);
  if (partCount < 1 || partCount > 90) {
    throw new Error("Archive size requires an unsupported number of email parts: " + partCount);
  }
  const runId = process.env.GITHUB_RUN_ID || "manual";
  const runAttempt = process.env.GITHUB_RUN_ATTEMPT || "1";
  const results = [];

  for (let index = 0; index < partCount; index++) {
    const start = index * MAX_PART_BYTES;
    const part = archive.subarray(start, Math.min(start + MAX_PART_BYTES, archive.length));
    const partNumber = String(index + 1).padStart(3, "0");
    const totalParts = String(partCount).padStart(3, "0");
    const filename = archiveName + ".part" + partNumber + "-of-" + totalParts;
    const partHash = sha256(part);
    const payload = {
      from,
      to: [RECIPIENT],
      subject: "Backup Wayahe parkir_dev " + new Date().toISOString().slice(0, 10) +
        " | Bagian " + (index + 1) + "/" + partCount,
      text:
        "Arsip backup terenkripsi Wayahe / parkir_dev.\n\n" +
        "Lampiran ini adalah bagian " + (index + 1) + " dari " + partCount + ".\n" +
        "Nama arsip: " + archiveName + "\n" +
        "SHA-256 arsip lengkap: " + overallHash + "\n" +
        "SHA-256 bagian ini: " + partHash + "\n\n" +
        "Simpan semua email backup dengan subjek tanggal yang sama. Untuk pemulihan, gabungkan lampiran sesuai urutan bagian menjadi satu file bernama " + archiveName +
        ", cocokkan SHA-256 arsip lengkap, lalu dekripsi menggunakan BACKUP_ENCRYPTION_PASSPHRASE yang disimpan pemilik. Jangan membagikan arsip atau kata sandi enkripsi.",
      attachments: [{
        filename,
        content: part.toString("base64"),
        content_type: "application/octet-stream"
      }]
    };
    const sendResponse = await fetchRetry("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + resendKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "parkir-dev-" + runId + "-" + runAttempt + "-part-" + (index + 1)
      },
      body: JSON.stringify(payload)
    }, "Resend send email");
    const sent = await sendResponse.json();
    if (!sent.id) throw new Error("Resend did not return an email ID for part " + (index + 1));
    console.log("Email submitted: part " + (index + 1) + "/" + partCount + " (ID " + sent.id + ")");

    // A send-only Resend API key cannot read email status. A successful
    // POST confirms submission to Resend, not final inbox delivery.
    results.push({ id: sent.id, filename, size_bytes: part.length, sha256: partHash, status: "submitted" });
    console.log("Email accepted by Resend: part " + (index + 1) + "/" + partCount);
  }

  const summary = {
    project: "parkir_dev",
    recipient: RECIPIENT,
    archive: archiveName,
    archive_bytes: archive.length,
    archive_sha256: overallHash,
    parts: results,
    all_submitted: results.length === partCount
  };
  await writeFile("backup/email-delivery-receipt.json", JSON.stringify(summary, null, 2) + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      "### Backup email submitted\n\n" +
      "- Project: parkir_dev (DEV only)\n" +
      "- Recipient: " + RECIPIENT + "\n" +
      "- Archive: " + archiveName + "\n" +
      "- Size: " + archive.length + " bytes\n" +
      "- SHA-256: " + overallHash + "\n" +
      "- Email parts accepted by Resend: " + results.length + "/" + partCount + "\n\n");
  }
  console.log("All backup email parts were accepted by Resend; final delivery must be checked separately.");
}

const mode = process.argv[2];
if (mode === "download-storage") {
  await downloadStorage();
} else if (mode === "send-email") {
  const archivePath = process.argv[3];
  if (!archivePath) throw new Error("Usage: node scripts/backup-dev.mjs send-email <encrypted-archive>");
  await sendArchive(archivePath);
} else {
  throw new Error("Usage: node scripts/backup-dev.mjs <download-storage|send-email>");
}
