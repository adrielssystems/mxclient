import archiver from "archiver";
import { PassThrough } from "stream";

export const dynamic = "force-dynamic";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

function inferExtension(urlStr, contentType = "") {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";

  const clean = String(urlStr || "").split("?")[0].toLowerCase();
  if (clean.endsWith(".png")) return "png";
  if (clean.endsWith(".webp")) return "webp";
  if (clean.endsWith(".gif")) return "gif";
  return "jpg";
}

function sanitizeFileBase(name) {
  return String(name || "vehicle-photos")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "vehicle-photos";
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawImages = Array.isArray(body?.images) ? body.images : [];
    const fileBase = sanitizeFileBase(body?.filename || "vehicle-photos");

    const validUrls = Array.from(
      new Set(
        rawImages
          .map((u) => (typeof u === "string" ? u.trim() : ""))
          .filter((u) => /^https?:\/\//i.test(u) && !u.includes("via.placeholder.com"))
      )
    ).slice(0, 50);

    if (validUrls.length === 0) {
      return Response.json({ error: "No downloadable images available for this vehicle." }, { status: 400 });
    }

    const fetchedImages = [];
    const concurrency = 6;
    for (let i = 0; i < validUrls.length; i += concurrency) {
      const batch = validUrls.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map(async (url, idx) => {
          try {
            const res = await fetch(url, {
              headers: { "User-Agent": UA },
              signal: AbortSignal.timeout(12000),
            });
            if (!res.ok) return null;
            const buf = Buffer.from(await res.arrayBuffer());
            if (!buf || buf.length < 100) return null;
            const ext = inferExtension(url, res.headers.get("content-type"));
            return {
              index: i + idx + 1,
              buffer: buf,
              ext,
            };
          } catch {
            return null;
          }
        })
      );
      for (const r of results) {
        if (r) fetchedImages.push(r);
      }
    }

    if (fetchedImages.length === 0) {
      return Response.json({ error: "Failed to download vehicle images from source." }, { status: 502 });
    }

    const archive = archiver("zip", { zlib: { level: 6 } });
    const passThrough = new PassThrough();
    const chunks = [];

    const zipBufferPromise = new Promise((resolve, reject) => {
      passThrough.on("data", (chunk) => chunks.push(chunk));
      passThrough.on("end", () => resolve(Buffer.concat(chunks)));
      passThrough.on("error", reject);
      archive.on("error", reject);
    });

    archive.pipe(passThrough);

    fetchedImages.forEach((img, i) => {
      const num = String(i + 1).padStart(2, "0");
      archive.append(img.buffer, { name: `${fileBase}_${num}.${img.ext}` });
    });

    await archive.finalize();
    const zipBuffer = await zipBufferPromise;

    return new Response(zipBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileBase}.zip"`,
        "Content-Length": String(zipBuffer.length),
      },
    });
  } catch (err) {
    console.error("[Download Images ZIP] Error:", err);
    return Response.json({ error: err.message || "Failed to generate image archive" }, { status: 500 });
  }
}
