import { resolveClientId } from "@/app/api/utils/impersonate";
import { calculateClientMotorXFee } from "@/app/api/utils/bidFees";

export const dynamic = "force-dynamic";

/**
 * GET /api/client/op-rules?provider=SALVATO
 * Resolves the client's MotorX Fees from client_auction_rules (Op. Rules)
 * Fees: Broker Fee, Wire Fee, Markup Fee, Gate Fee.
 */
export async function GET(request) {
    try {
        const resolved = await resolveClientId(request);
        if (resolved.error) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        const clientId = resolved.clientId;
        const { searchParams } = new URL(request.url);
        const provider = (searchParams.get("provider") || "ADESA").trim();

        const result = await calculateClientMotorXFee(clientId, provider);

        return Response.json({
            client_id: clientId,
            provider: result.provider,
            has_rule: result.hasRule,
            fees: result.fees,
            total_motorx_fee: result.totalMotorXFee
        });
    } catch (err) {
        console.error("GET /api/client/op-rules Error:", err);
        return Response.json({ error: "Failed to resolve operational rules" }, { status: 500 });
    }
}

