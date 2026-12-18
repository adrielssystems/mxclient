import { calculateAuctionBuyFee } from "@/app/api/utils/bidFees";

export const dynamic = "force-dynamic";

/**
 * GET /api/client/auction-fees?provider=SALVATO&amount=12000
 * Returns the fee tiers for the specified auction provider and calculates fee if amount is supplied.
 */
export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const provider = (searchParams.get("provider") || "ADESA").trim();
        const amountStr = searchParams.get("amount");
        const hasAmount = amountStr !== null && amountStr !== undefined && amountStr !== "";
        const amount = hasAmount ? (parseFloat(amountStr) || 0) : 0;

        const result = await calculateAuctionBuyFee(provider, amount);

        return Response.json({
            provider: result.provider,
            tiers: result.tiers,
            calculated_fee: result.calculatedFee,
            matched_tier: result.matchedTier
        });
    } catch (err) {
        console.error("GET /api/client/auction-fees Error:", err);
        return Response.json({ error: "Failed to resolve auction fees" }, { status: 500 });
    }
}

