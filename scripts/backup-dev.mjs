import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const PROJECT_HOST = "vvfaeybdbgsvhifxfzsg.supabase.co";
const BUCKET = "titipan-images";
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
  const root = path.resolve("backup/storage", BUCKET);
  await mkdir(root, { recursive: true });
  const queue = [""];
  const visitedFolders = new Set([""]);
  const files = new Map();

  while (queue.length) {
    const prefix = queue.shift();
    let offset = 0;
    while (true) {
      const listUrl = new URL("/storage/v1/object/list/" + BUCKET, base.origin);
      const response = await fetchRetry(listUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          prefix,
          limit: 1000,
          offset,
          sortBy: { column: "name", order: "asc" }
        })
      }, "Storage listing");
      const entries = await response.json();
      if (!Array.isArray(entries)) {
        throw new Error("Unexpected Storage list response for prefix " + prefix);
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

  if (files.size === 0) {
    throw new Error("No Storage files found; refusing to create an archive that may omit photos.");
  }

  const manifest = [];
  let completed = 0;
  for (const [objectName, metadata] of files) {
    const objectUrl = new URL(
      "/storage/v1/object/authenticated/" + BUCKET + "/" + encodePath(objectName),
      base.origin
    );
    const response = await fetchRetry(objectUrl, { headers }, "Storage object download");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error("Empty Storage object: " + objectName);
    const target = path.resolve(root, objectName);
    if (!target.startsWith(root + path.sep)) {
      throw new Error("Unsafe Storage object path detected.");
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
    manifest.push({
      path: objectName,
      size_bytes: bytes.length,
      content_type: response.headers.get("content-type") || metadata.metadata?.mimetype || null,
      created_at: metadata.created_at || null,
      updated_at: metadata.updated_at || null,
      sha256: sha256(bytes)
    });
    completed++;
    if (completed % 25 === 0 || completed === files.size) {
      console.log("Downloaded Storage files: " + completed + "/" + files.size);
    }
  }

  manifest.sort((a, b) => a.path.localeCompare(b.path));
  await writeFile("backup/storage-manifest.json", JSON.stringify({
    project: "parkir_dev",
    bucket: BUCKET,
    object_count: manifest.length,
    total_bytes: manifest.reduce((sum, item) => sum + item.size_bytes, 0),
    files: manifest
  }, null, 2) + "\n");
  console.log("Storage backup complete: " + manifest.length + " files.");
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

    let delivered = false;
    for (let attempt = 0; attempt < 90; attempt++) {
      await sleep(5000);
      const statusResponse = await fetchRetry(
        "https://api.resend.com/emails/" + encodeURIComponent(sent.id),
        { headers: { Authorization: "Bearer " + resendKey } },
        "Resend delivery status"
      );
      const status = await statusResponse.json();
      if (status.last_event === "delivered") {
        delivered = true;
        results.push({ id: sent.id, filename, size_bytes: part.length, sha256: partHash, status: "delivered" });
        console.log("Email delivered: part " + (index + 1) + "/" + partCount);
        break;
      }
      if (["bounced", "complained", "failed"].includes(status.last_event)) {
        throw new Error("Email part " + (index + 1) + " was not delivered (status: " + status.last_event + ").");
      }
    }
    if (!delivered) {
      throw new Error("Delivery of email part " + (index + 1) + " was not confirmed within the allowed time. Retention cleanup must not run.");
    }
  }

  const summary = {
    project: "parkir_dev",
    recipient: RECIPIENT,
    archive: archiveName,
    archive_bytes: archive.length,
    archive_sha256: overallHash,
    parts: results,
    all_delivered: results.length === partCount
  };
  await writeFile("backup/email-delivery-receipt.json", JSON.stringify(summary, null, 2) + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(process.env.GITHUB_STEP_SUMMARY,
      "### Backup email delivered\n\n" +
      "- Project: parkir_dev (DEV only)\n" +
      "- Recipient: " + RECIPIENT + "\n" +
      "- Archive: " + archiveName + "\n" +
      "- Size: " + archive.length + " bytes\n" +
      "- SHA-256: " + overallHash + "\n" +
      "- Email parts delivered: " + results.length + "/" + partCount + "\n\n");
  }
  console.log("All backup email parts were confirmed delivered.");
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
