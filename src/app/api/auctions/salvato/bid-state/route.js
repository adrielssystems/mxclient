import { resolveClientId } from "@/app/api/utils/impersonate";
import {
  extractSalvatoLotId,
  getSalvatoBidState,
  getSalvatoLot,
  getSalvatoEnvironment,
} from "@/utils/salvatoClient";

export const dynamic = "force-dynamic";

/**
 * GET /api/auctions/salvato/bid-state?lotId=242
 * Real-time polling endpoint for Salvato lots (price, winning state, and anti-sniping endDate).
 */
export async function GET(request) {
  try {
    const resolved = await resolveClientId(request);
    if (resolved.error) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawLotId = searchParams.get("lotId") || searchParams.get("lot_number");
    const lotId = extractSalvatoLotId(rawLotId);

    if (!lotId) {
      return Response.json({ error: "Valid numeric Salvato lotId is required" }, { status: 400 });
    }

    const [stateRes, lotRes] = await Promise.all([
      getSalvatoBidState(lotId),
      getSalvatoLot(lotId).catch(() => null),
    ]);

    if (!stateRes.ok && !lotRes?.ok) {
      return Response.json(
        {
          error: stateRes.error || lotRes?.error || "Failed to fetch live Salvato state",
          code: stateRes.code || lotRes?.code || "SALVATO_STATE_ERROR",
        },
        { status: stateRes.status || 502 }
      );
    }

    const state = stateRes.ok ? stateRes.data : null;
    const lot = lotRes?.ok ? lotRes.data : null;

    return Response.json({
      success: true,
      environment: getSalvatoEnvironment(),
      lotId,
      status: lot?.status || "IN_PROGRESS",
      currentPrice: state?.currentPrice ?? Number(lot?.currentPrice ?? 0),
      maxBid: state?.maxBid ?? null,
      isWinning: state?.isWinning ?? false,
      endDate: lot?.endDate || null,
      updatedAt: state?.updatedAt || new Date().toISOString(),
    });
  } catch (err) {
    console.error("[Salvato Bid State GET Error]:", err);
    return Response.json(
      { error: err.message || "Failed to retrieve Salvato live bid state" },
      { status: 500 }
    );
  }
}
