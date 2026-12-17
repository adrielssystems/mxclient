import auctionsSql from "@/app/api/utils/auctions_sql";

export const dynamic = "force-dynamic";

const BASE_URL = "https://www.edgepipeline.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

let hasEnsuredColumn = false;
let sessionCookieHeader = null;
let sessionExpiryMs = 0;
const SESSION_TTL_MS = 20 * 60 * 1000;

async function ensurePipelineImagesColumn() {
  if (hasEnsuredColumn) return;
  try {
    await auctionsSql`
      ALTER TABLE pipeline_inventory
      ADD COLUMN IF NOT EXISTS additional_image_urls JSONB DEFAULT '[]'::jsonb
    `;
    hasEnsuredColumn = true;
  } catch (err) {
    console.warn("[Pipeline Images] Column ensure warning:", err.message);
  }
}

function parseCookiesFromHeaders(headers, cookieMap) {
  const arr = headers.getSetCookie ? headers.getSetCookie() : [headers.get("set-cookie")];
  for (const c of arr || []) {
    if (!c) continue;
    const pair = c.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) {
      cookieMap.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
}

async function loginPipeline(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && sessionCookieHeader && now < sessionExpiryMs) {
    return sessionCookieHeader;
  }

  const username = (process.env.EDGE_PIPELINE_USERNAME || "").trim();
  const password = process.env.EDGE_PIPELINE_PASSWORD || "";
  if (!username || !password) {
    throw new Error("Missing EDGE_PIPELINE_USERNAME or EDGE_PIPELINE_PASSWORD");
  }

  const cookieMap = new Map();
  const r1 = await fetch(`${BASE_URL}/components/login`, {
    headers: { "User-Agent": UA },
  });
  parseCookiesFromHeaders(r1.headers, cookieMap);
  const html = await r1.text();
  const tokenMatch =
    html.match(/name="authenticity_token"[^>]*value="([^"]+)"/i) ||
    html.match(/name="csrf-token"\s+content="([^"]+)"/i);

  if (!tokenMatch) {
    throw new Error("Could not extract EDGE Pipeline authenticity_token");
  }

  const body = new URLSearchParams({
    authenticity_token: tokenMatch[1],
    username,
    password,
    button_action: "Sign In",
  });

  const cookieStr1 = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

  const r2 = await fetch(`${BASE_URL}/components/login/attempt`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookieStr1,
      Referer: `${BASE_URL}/components/login`,
    },
    body: body.toString(),
  });
  parseCookiesFromHeaders(r2.headers, cookieMap);

  const location = r2.headers.get("location") || "";
  if (r2.status !== 302 || location.includes("/login")) {
    throw new Error(`EDGE Pipeline login failed (HTTP ${r2.status})`);
  }

  sessionCookieHeader = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  sessionExpiryMs = now + SESSION_TTL_MS;
  return sessionCookieHeader;
}

function isLikelyVehiclePhoto(urlStr) {
  if (!urlStr || typeof urlStr !== "string") return false;
  const clean = urlStr.trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (
    lower.includes("logo") ||
    lower.includes("favicon") ||
    lower.includes("avatar") ||
    lower.includes("icon") ||
    lower.includes("sprite") ||
    lower.includes("placeholder") ||
    lower.endsWith(".svg") ||
    lower.endsWith(".css") ||
    lower.endsWith(".js")
  ) {
    return false;
  }
  return (
    /\.(jpe?g|png|webp)(\?|$)/i.test(lower) ||
    lower.includes("cloudfront.net") ||
    lower.includes("amazonaws.com") ||
    lower.includes("edgepipeline") ||
    lower.includes("/photos/") ||
    lower.includes("/images/")
  );
}

function extractImageUrlsFromHtml(html, primaryUrl = null) {
  const found = new Set();
  const normalizedPrimary = primaryUrl ? primaryUrl.trim() : "";

  // 1. Decode escaped JSON URLs (e.g. https:\/\/... or \/\/...)
  const unescaped = html.replace(/\\\//g, "/").replace(/&amp;/g, "&");

  // 2. Match explicit JSON image arrays/fields or img src URLs
  const urlRegex = /https?:\/\/[^\s"'<>\\)]+/gi;
  const matches = unescaped.match(urlRegex) || [];

  for (const raw of matches) {
    const clean = raw.replace(/[,;}\]]+$/, "");
    if (clean === normalizedPrimary) continue;
    if (isLikelyVehiclePhoto(clean)) {
      found.add(clean);
    }
  }

  return Array.from(found).slice(0, 40);
}

async function fetchDetailHtml(targetPath, retried = false) {
  const cookie = await loginPipeline(retried);
  const res = await fetch(`${BASE_URL}${targetPath}`, {
    headers: {
      "User-Agent": UA,
      Cookie: cookie,
      Accept: "text/html,application/xhtml+xml,application/json",
    },
  });

  if ((res.status === 401 || res.status === 403 || res.url?.includes("/login")) && !retried) {
    sessionCookieHeader = null;
    sessionExpiryMs = 0;
    return fetchDetailHtml(targetPath, true);
  }

  if (!res.ok) return "";
  return await res.text();
}

async function fetchVdpApiPhotos(slug, primaryUrl = null, retried = false) {
  if (!slug) return [];
  const cookie = await loginPipeline(retried);
  const res = await fetch(`${BASE_URL}/components/vehicle/vdp_api_details/${encodeURIComponent(slug)}`, {
    headers: {
      "User-Agent": UA,
      Cookie: cookie,
      Accept: "application/json",
      Referer: `${BASE_URL}/components/vehicle/detail/${encodeURIComponent(slug)}`,
    },
  });

  if ((res.status === 401 || res.status === 403 || res.url?.includes("/login")) && !retried) {
    sessionCookieHeader = null;
    sessionExpiryMs = 0;
    return fetchVdpApiPhotos(slug, primaryUrl, true);
  }

  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || !contentType.includes("application/json")) {
    return [];
  }

  const data = await res.json().catch(() => null);
  const rawPhotos = Array.isArray(data?.vehicle?.vehicle_photos) ? data.vehicle.vehicle_photos : [];
  const normalizedPrimary = (primaryUrl || "").trim();
  const seen = new Set();
  const result = [];

  for (const p of rawPhotos) {
    if (!p || typeof p !== "string") continue;
    const url = p.startsWith("//") ? `https:${p}` : p;
    if (!/^https?:\/\//i.test(url)) continue;
    if (url === normalizedPrimary || seen.has(url)) continue;
    seen.add(url);
    result.push(url);
  }

  return result;
}

export async function GET(request) {
  try {
    await ensurePipelineImagesColumn();

    const { searchParams } = new URL(request.url);
    const rawVehicleId = (searchParams.get("vehicleId") || "").replace(/^PIPELINE-/i, "").trim();
    const edgeSlugParam = (searchParams.get("edgeSlug") || "").trim();

    if (!rawVehicleId && !edgeSlugParam) {
      return Response.json({ images: [] });
    }

    const rows = rawVehicleId
      ? await auctionsSql`
          SELECT vehicle_id, edge_slug, primary_image_url, additional_image_urls
          FROM pipeline_inventory
          WHERE vehicle_id = ${rawVehicleId}
          LIMIT 1
        `
      : [];

    const row = rows[0] || null;
    const cachedImages = Array.isArray(row?.additional_image_urls) ? row.additional_image_urls : [];
    if (cachedImages.length > 0) {
      return Response.json({ images: cachedImages, cached: true });
    }

    const slug = edgeSlugParam || row?.edge_slug || "";
    let extracted = await fetchVdpApiPhotos(slug, row?.primary_image_url);

    if (extracted.length === 0 && slug) {
      const targetPath = `/components/vehicle/detail/${encodeURIComponent(slug)}`;
      const html = await fetchDetailHtml(targetPath);
      extracted = html ? extractImageUrlsFromHtml(html, row?.primary_image_url) : [];
    }

    if (extracted.length > 0 && rawVehicleId) {
      await auctionsSql`
        UPDATE pipeline_inventory
        SET additional_image_urls = ${JSON.stringify(extracted)}::jsonb,
            updated_at = NOW()
        WHERE vehicle_id = ${rawVehicleId}
      `.catch(() => {});
    }

    return Response.json({ images: extracted, cached: false });
  } catch (err) {
    console.warn("[Pipeline Images] On-demand fetch warning:", err.message);
    return Response.json({ images: [] });
  }
}
