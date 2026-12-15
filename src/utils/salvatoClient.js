/**
 * Salvato Auction Public API v1.0.0 Client
 * Implements:
 * - POST /auth/token (OAuth 2.0 Client Credentials -> 24h JWT)
 * - GET  /lots/:lotId
 * - GET  /lots/:lotId/bids/state
 * - POST /lots/:lotId/bids (with Opening Bid Rules & IN_PROGRESS guard)
 */

const SALVATO_API_URL = (
  process.env.VITE_SALVATO_API_URL ||
  process.env.SALVATO_API_URL ||
  "https://stage.api.salvatoauctions.com/auction-public-api"
).replace(/\/+$/, "");

const SALVATO_CLIENT_ID =
  process.env.VITE_SALVATO_CLIENT_ID ||
  process.env.SALVATO_CLIENT_ID ||
  "client_zpdepzyz9ig";

const SALVATO_CLIENT_SECRET =
  process.env.VITE_SALVATO_CLIENT_SECRET ||
  process.env.SALVATO_CLIENT_SECRET ||
  "secret_tbobtmpysm_ypgxcvjln3b";

if (process.env.NODE_ENV === "production" && SALVATO_API_URL.includes("stage.")) {
  console.warn("[SalvatoClient] WARNING: NODE_ENV=production but SALVATO_API_URL points to STAGING. Set VITE_SALVATO_API_URL, VITE_SALVATO_CLIENT_ID and VITE_SALVATO_CLIENT_SECRET for live production.");
}

let tokenCache = null;
let tokenExpiryMs = 0;

export function getSalvatoEnvironment() {
  return SALVATO_API_URL.includes("stage.") ? "staging" : "production";
}

export function isSalvatoSource(auctionSource, lotNumber, rawDetails = {}) {
  const src = String(auctionSource || "").trim().toUpperCase();
  const lot = String(lotNumber || "").trim().toUpperCase();
  const vehId = String(rawDetails?.vehicleId || "").trim().toUpperCase();
  return (
    src.includes("SALVATO") ||
    lot.startsWith("SALVATO-") ||
    vehId.startsWith("SALVATO-") ||
    rawDetails?.isRealSalvato === true
  );
}

export function extractSalvatoLotId(lotNumber, rawDetails = {}) {
  const candidates = [
    rawDetails?.lotId,
    rawDetails?.lot_id,
    lotNumber,
    rawDetails?.lotNumber,
    rawDetails?.vehicleId,
  ];

  for (const cand of candidates) {
    if (cand === null || cand === undefined) continue;
    const str = String(cand).trim();
    if (!str) continue;
    const stripped = str.replace(/^SALVATO-/i, "").trim();
    if (/^\d+$/.test(stripped)) {
      return stripped;
    }
  }
  return null;
}

export async function getSalvatoToken(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && tokenCache && now < tokenExpiryMs) {
    return tokenCache;
  }

  const res = await fetch(`${SALVATO_API_URL}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: SALVATO_CLIENT_ID,
      clientSecret: SALVATO_CLIENT_SECRET,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Salvato auth failed (HTTP ${res.status}): ${errText}`);
  }

  const data = await res.json();
  if (!data?.token) {
    throw new Error("Salvato auth response did not include a token");
  }

  tokenCache = data.token;
  const ttlSeconds = Math.max(60, Number(data.expiresIn || 86400) - 300);
  tokenExpiryMs = now + ttlSeconds * 1000;
  return tokenCache;
}

async function salvatoFetch(path, options = {}, retried = false) {
  const token = await getSalvatoToken(retried);
  const res = await fetch(`${SALVATO_API_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });

  if (res.status === 401 && !retried) {
    tokenCache = null;
    tokenExpiryMs = 0;
    return salvatoFetch(path, options, true);
  }

  let payload = null;
  const text = await res.text().catch(() => "");
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
  }

  return { ok: res.ok, status: res.status, data: payload };
}

const centsToDollars = (val) => {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Number((n / 100).toFixed(2)) : 0;
};

const dollarsToCents = (val) => {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

export async function getSalvatoLot(lotId) {
  if (!lotId) {
    return { ok: false, status: 400, error: "Missing Salvato lotId", code: "MISSING_LOT_ID" };
  }
  const res = await salvatoFetch(`/lots/${encodeURIComponent(String(lotId))}`, {
    method: "GET",
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: res.data?.message || `Failed to fetch Salvato lot ${lotId} (HTTP ${res.status})`,
      code: res.data?.code || "SALVATO_LOT_FETCH_ERROR",
      raw: res.data,
    };
  }
  const rawLot = res.data?.data ?? res.data;
  const normalizedLot = rawLot && typeof rawLot === "object"
    ? {
        ...rawLot,
        currentPrice: centsToDollars(rawLot.currentPrice),
        ...(rawLot.startingBid != null ? { startingBid: centsToDollars(rawLot.startingBid) } : {}),
        ...(rawLot.buyNowPrice != null ? { buyNowPrice: centsToDollars(rawLot.buyNowPrice) } : {}),
      }
    : rawLot;
  return { ok: true, status: res.status, data: normalizedLot };
}

export async function getSalvatoBidState(lotId) {
  if (!lotId) {
    return { ok: false, status: 400, error: "Missing Salvato lotId", code: "MISSING_LOT_ID" };
  }
  const res = await salvatoFetch(`/lots/${encodeURIComponent(String(lotId))}/bids/state`, {
    method: "GET",
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: res.data?.message || `Failed to fetch Salvato bid state for lot ${lotId} (HTTP ${res.status})`,
      code: res.data?.code || "SALVATO_BID_STATE_ERROR",
      raw: res.data,
    };
  }
  const state = res.data?.data ?? res.data;
  return {
    ok: true,
    status: res.status,
    data: {
      id: state?.id ?? lotId,
      currentPrice: centsToDollars(state?.currentPrice),
      maxBid: state?.maxBid != null ? centsToDollars(state.maxBid) : null,
      currentBidderUserId: state?.currentBidderUserId ?? null,
      isWinning: Boolean(state?.currentBidderUserId),
      createdAt: state?.createdAt || null,
      updatedAt: state?.updatedAt || null,
      raw: state,
    },
  };
}

/**
 * Place a live proxy bid on Salvato Public API v1.0.0.
 * Enforces Salvato rules:
 * - Lot must be IN_PROGRESS (COMING_SOON and SOLD reject bids).
 * - Opening Bid Rule: when currentPrice === 0, both `amount` (>= $100) and `maxBid` are required.
 */
export async function placeSalvatoBid(lotId, { maxBid, openingAmount = null } = {}) {
  if (!lotId) {
    return {
      ok: false,
      status: 400,
      error: "Salvato lot ID could not be resolved for live bidding.",
      code: "MISSING_LOT_ID",
    };
  }

  const numericMaxBid = Math.round(Number(maxBid) || 0);
  if (numericMaxBid < 100) {
    return {
      ok: false,
      status: 400,
      error: "Minimum bid on Salvato is $100.",
      code: "MIN_OPENING_BID",
    };
  }

  // 1. Pre-check lot status and live currentPrice to obey Salvato Opening Bid Rules
  let currentPrice = 0;
  let lotStatus = null;
  let lotEndDate = null;

  const [lotRes, stateRes] = await Promise.all([
    getSalvatoLot(lotId).catch(() => null),
    getSalvatoBidState(lotId).catch(() => null),
  ]);

  if (lotRes?.ok && lotRes.data) {
    lotStatus = lotRes.data.status || null;
    lotEndDate = lotRes.data.endDate || null;
    currentPrice = Number(lotRes.data.currentPrice ?? 0);
  }
  if (stateRes?.ok && stateRes.data) {
    currentPrice = Number(stateRes.data.currentPrice ?? currentPrice);
  }

  if (lotStatus && lotStatus !== "IN_PROGRESS") {
    const statusMessage =
      lotStatus === "COMING_SOON"
        ? "This Salvato lot has not started yet (COMING_SOON). Live bids are accepted only while IN_PROGRESS."
        : `This Salvato lot is no longer accepting bids (status: ${lotStatus}).`;
    return {
      ok: false,
      status: 409,
      error: statusMessage,
      code: `LOT_${lotStatus}`,
      lotStatus,
      lotEndDate,
      currentPrice,
    };
  }

  // 2. Build Salvato bid payload in integer cents (e.g. $500 -> 50000)
  const bidBody = { maxBid: dollarsToCents(numericMaxBid) };
  if (currentPrice <= 0) {
    const openAmt = openingAmount
      ? Math.max(100, Math.min(Math.round(Number(openingAmount)), numericMaxBid))
      : Math.min(100, numericMaxBid);
    bidBody.amount = dollarsToCents(openAmt);
  }

  // 3. Submit live bid to Salvato
  const res = await salvatoFetch(`/lots/${encodeURIComponent(String(lotId))}/bids`, {
    method: "POST",
    body: JSON.stringify(bidBody),
  });

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error:
        res.data?.message ||
        res.data?.error ||
        `Salvato rejected the bid (HTTP ${res.status}).`,
      code: res.data?.code || "SALVATO_BID_REJECTED",
      lotStatus,
      lotEndDate,
      currentPrice,
      raw: res.data,
    };
  }

  // 4. Read back authoritative live bid state (best-effort)
  const freshState = await getSalvatoBidState(lotId).catch(() => null);

  return {
    ok: true,
    status: res.status,
    environment: getSalvatoEnvironment(),
    lotId: String(lotId),
    lotStatus: lotStatus || "IN_PROGRESS",
    lotEndDate,
    sentPayload: bidBody,
    bidResponse: res.data,
    state: freshState?.ok ? freshState.data : null,
  };
}
