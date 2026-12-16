import auctionsSql from "@/app/api/utils/auctions_sql";

const ADESA_API_URL = (process.env.ADESA_PARTNER_API_URL || "https://api.adesa.io").replace(/\/+$/, "");

function getAdesaAuthHeader() {
  const raw = (process.env.ADESA_PARTNER_BASIC_AUTH || "").trim();
  if (!raw) return "";
  return raw.toLowerCase().startsWith("basic ") ? raw : `Basic ${raw}`;
}

export function isAdesaSource(auctionSource, rawDetails = null) {
  const src = String(auctionSource || "").toUpperCase();
  if (src.includes("SALVATO") || src.includes("PIPELINE") || src.includes("COPART") || src.includes("IAA")) {
    return false;
  }
  if (src.includes("ADESA")) return true;
  const vId = String(rawDetails?.vehicleId || "");
  return vId.length > 0 && !vId.toUpperCase().startsWith("SALVATO") && !vId.toUpperCase().startsWith("PIPELINE");
}

function resolveAdesaChannel(saleChannels) {
  const channelsStr = Array.isArray(saleChannels)
    ? saleChannels.join(" ").toLowerCase()
    : String(saleChannels || "").toLowerCase();

  if (channelsStr.includes("clear") || channelsStr.includes("timed")) {
    return "clear";
  }
  if (channelsStr.includes("simulcast") || channelsStr.includes("in-lane") || channelsStr.includes("in lane")) {
    return "simulcast";
  }
  return "clear";
}

export async function placeAdesaBid({
  vin,
  maxBidDollars,
  rawDetails = null,
} = {}) {
  const authHeader = getAdesaAuthHeader();
  const dealerAuctionAccessId = (process.env.ADESA_DEALER_AUCTION_ACCESS_ID || "5509877").trim();
  const representativeId = (process.env.ADESA_REPRESENTATIVE_ID || "4926f963-f55f-41b7-a9dc-cddd3e9148d1").trim();

  if (!authHeader) {
    return {
      ok: false,
      status: 500,
      code: "ADESA_NOT_CONFIGURED",
      error: "ADESA Partner API credentials (ADESA_PARTNER_BASIC_AUTH) are not configured on the server.",
    };
  }

  let listingId = rawDetails?.vehicleId ? String(rawDetails.vehicleId).trim() : null;
  let saleChannels = rawDetails?.saleChannels || null;

  if ((!listingId || !saleChannels) && vin) {
    try {
      const rows = await auctionsSql`
        SELECT vehicle_id, sale_channels
        FROM adesa_inventory
        WHERE UPPER(TRIM(vin)) = UPPER(TRIM(${vin}))
        ORDER BY updated_at DESC
        LIMIT 1
      `;
      if (rows.length > 0) {
        if (!listingId && rows[0].vehicle_id) listingId = String(rows[0].vehicle_id).trim();
        if (!saleChannels && rows[0].sale_channels) saleChannels = rows[0].sale_channels;
      }
    } catch (err) {
      console.warn("[ADESA Client] Inventory lookup warning:", err.message);
    }
  }

  if (!listingId) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_ADESA_LISTING_ID",
      error: "Could not resolve ADESA listingId (vehicleId) for this vehicle.",
    };
  }

  const amountDollars = Number(maxBidDollars);
  if (!Number.isFinite(amountDollars) || amountDollars <= 0) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_BID_AMOUNT",
      error: "Bid amount must be greater than $0.",
    };
  }

  const channel = resolveAdesaChannel(saleChannels);
  const bidType =
    channel === "simulcast"
      ? (process.env.ADESA_SIMULCAST_BID_TYPE || "PROXY").trim()
      : (process.env.ADESA_CLEAR_BID_TYPE || "PROXY").trim();

  const endpointPath =
    channel === "simulcast"
      ? `/v1/listings/simulcast/${encodeURIComponent(listingId)}/bids`
      : `/v1/listings/clear/${encodeURIComponent(listingId)}/bids`;

  const payload = {
    amountInCents: Math.round(amountDollars * 100),
    bidType,
    dealerAuctionAccessId,
    representativeId,
  };

  let res;
  let data = null;
  try {
    res = await fetch(`${ADESA_API_URL}${endpointPath}`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const text = await res.text().catch(() => "");
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { message: text };
      }
    }
  } catch (netErr) {
    return {
      ok: false,
      status: 502,
      code: "ADESA_NETWORK_ERROR",
      error: `Failed to reach ADESA Partner API: ${netErr.message}`,
      channel,
      listingId,
      sentPayload: payload,
    };
  }

  if (!res.ok) {
    const errMsg =
      data?.message ||
      data?.error ||
      data?.detail ||
      (Array.isArray(data?.errors) ? data.errors.map((e) => e.message || e).join("; ") : null) ||
      `ADESA rejected the bid (HTTP ${res.status}).`;

    return {
      ok: false,
      status: res.status,
      code: data?.code || "ADESA_BID_REJECTED",
      error: errMsg,
      channel,
      listingId,
      sentPayload: payload,
      raw: data,
    };
  }

  return {
    ok: true,
    status: res.status,
    channel,
    listingId,
    sentPayload: payload,
    response: data,
  };
}
