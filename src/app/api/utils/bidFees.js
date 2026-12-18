import sql from "@/app/api/utils/sql";

/**
 * Resolves the active Auction Buy Fee tiers for a provider and calculates the fee for a bid amount.
 * Falls back to ADESA tiers when no provider-specific active tiers exist.
 */
export async function calculateAuctionBuyFee(provider = "ADESA", amount = 0) {
    const normalizedProvider = String(provider || "ADESA").trim() || "ADESA";

    let rows = await sql`
        SELECT * FROM auction_fee_tariffs
        WHERE auction_provider ILIKE ${normalizedProvider} AND is_active = TRUE
        ORDER BY min_amount ASC
    `;

    if (rows.length === 0) {
        rows = await sql`
            SELECT * FROM auction_fee_tariffs
            WHERE auction_provider ILIKE 'ADESA' AND is_active = TRUE
            ORDER BY min_amount ASC
        `;
    }

    let calculatedFee = 0;
    let matchedTier = null;
    const numericAmount = parseFloat(amount) || 0;

    if (numericAmount > 0 && rows.length > 0) {
        matchedTier = rows.find((t) => {
            const min = parseFloat(t.min_amount) || 0;
            const max = (t.max_amount !== null && t.max_amount !== undefined && t.max_amount !== "")
                ? parseFloat(t.max_amount)
                : Infinity;
            return numericAmount >= min && numericAmount <= max;
        });

        const tier = matchedTier || rows[rows.length - 1];
        const baseFee = parseFloat(tier.fee_amount) || 0;
        const pct = parseFloat(tier.fee_percent) || 0;
        calculatedFee = baseFee + (numericAmount * (pct / 100));
    }

    return {
        provider: normalizedProvider,
        tiers: rows,
        calculatedFee: Math.round(calculatedFee * 100) / 100,
        matchedTier,
    };
}

/**
 * Resolves a client's MotorX operational fees from client_auction_rules for a given provider.
 */
export async function calculateClientMotorXFee(clientId, provider = "ADESA") {
    const normalizedProvider = String(provider || "ADESA").trim() || "ADESA";

    let rules = await sql`
        SELECT * FROM client_auction_rules
        WHERE client_id = ${clientId} AND auction_provider ILIKE ${normalizedProvider}
        LIMIT 1
    `;

    if (rules.length === 0) {
        rules = await sql`
            SELECT * FROM client_auction_rules
            WHERE client_id = ${clientId}
            ORDER BY created_at DESC
            LIMIT 1
        `;
    }

    const rule = rules[0] || null;
    const brokerFee = rule ? parseFloat(rule.broker_fee) || 0 : 0;
    const wireFee = rule ? parseFloat(rule.wire_fee) || 0 : 0;
    const markupFee = rule ? parseFloat(rule.client_markup_fee) || 0 : 0;
    const gateFee = rule ? parseFloat(rule.gate_fee) || 0 : 0;
    const totalMotorXFee = Math.round((brokerFee + wireFee + markupFee + gateFee) * 100) / 100;

    return {
        provider: normalizedProvider,
        hasRule: !!rule,
        fees: {
            broker_fee: brokerFee,
            wire_fee: wireFee,
            client_markup_fee: markupFee,
            gate_fee: gateFee,
        },
        totalMotorXFee,
    };
}
