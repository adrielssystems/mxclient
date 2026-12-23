import sql from "@/app/api/utils/sql";
import auctionsSql from "@/app/api/utils/auctions_sql";
import { resolveClientId } from "@/app/api/utils/impersonate";
import { calculateAuctionBuyFee, calculateClientMotorXFee } from "@/app/api/utils/bidFees";
import { getRequestInfo, logAudit } from "@/utils/auditLogger";
import { parseUserAgent } from "@/utils/deviceDetector";
import { logCustomerActivity } from "@/utils/activityLogger";
import {
    isSalvatoSource,
    extractSalvatoLotId,
    placeSalvatoBid,
} from "@/utils/salvatoClient";
import { isAdesaSource, placeAdesaBid } from "@/utils/adesaClient";

export const dynamic = "force-dynamic";

/**
 * POST /api/auctions/bids
 * Implements Section 2, 3, 4, 8 of Motor_X_Vehicle_Bidding.pdf:
 * - Maximum Proxy Bid placement
 * - Internal Motor X collision check (rejects if <= highest existing Motor X client proxy bid)
 * - Submission time tracking & priority arbitration
 * - Full audit trail in auction_bid_events
 * - Atomic state recalculation on motorx_auctions_db
 */
export async function POST(request) {
    try {
        const resolved = await resolveClientId(request);
        if (resolved.error) {
            return Response.json({ error: "Unauthorized. Please log in to submit a bid." }, { status: 401 });
        }

        const clientId = resolved.clientId;

        // Fetch client snapshot from primary database (auth_users)
        const userRows = await sql`
            SELECT id, name, email, role, can_access_auctions 
            FROM auth_users 
            WHERE id = ${clientId} 
            LIMIT 1
        `;

        if (userRows.length === 0) {
            return Response.json({ error: "Client account not found" }, { status: 404 });
        }

        const clientUser = userRows[0];

        // Ensure user has live auction access
        if (clientUser.role !== 'admin' && !clientUser.can_access_auctions) {
            return Response.json({ error: "Your account does not have active Live Auctions access." }, { status: 403 });
        }

        const body = await request.json();
        const {
            vin,
            year = null,
            make = null,
            model = null,
            lot_number,
            auction_source = 'ADESA',
            auction_location = null,
            max_proxy_bid = 0,
            bid_amount = null,
            freight_cost = 0,
            service_fee = 0,
            motorx_fee = 0,
            total_landed = 0,
            destination_id = null,
            destination_port = null,
            notes = null,
            raw_vehicle_details = {},
            client_device = null
        } = body;

        const cleanVin = String(vin || "").trim().toUpperCase();
        if (!cleanVin || cleanVin.length < 5 || cleanVin.length > 32) {
            return Response.json({ error: "Valid VIN is required" }, { status: 400 });
        }

        const proposedMaxBid = Number(max_proxy_bid || bid_amount);
        if (!Number.isFinite(proposedMaxBid) || proposedMaxBid <= 0 || proposedMaxBid > 10000000) {
            return Response.json({ error: "Please enter a valid Maximum Proxy Bid amount." }, { status: 400 });
        }

        const [{ calculatedFee: numServiceFee }, { totalMotorXFee: numMotorXFee }] = await Promise.all([
            calculateAuctionBuyFee(auction_source, proposedMaxBid),
            calculateClientMotorXFee(clientId, auction_source),
        ]);
        const numFreightCost = Math.max(0, parseFloat(freight_cost) || 0);
        const numTotalLanded = Math.round((proposedMaxBid + numFreightCost + numServiceFee + numMotorXFee) * 100) / 100;
        const resolvedYear = year ? parseInt(year) : (raw_vehicle_details?.year ? parseInt(raw_vehicle_details.year) : null);
        const resolvedMake = make || raw_vehicle_details?.make || null;
        const resolvedModel = model || raw_vehicle_details?.model || null;

        // Capture client device and IP info
        const reqInfo = getRequestInfo(request);
        const clientIp = reqInfo.ipAddress || reqInfo.ip || '127.0.0.1';
        const userAgentHeader = request.headers.get("user-agent") || reqInfo.userAgent || "";
        const deviceInfo = parseUserAgent(userAgentHeader, request.headers, client_device);

        const sanitizedDestinationId = (destination_id && !isNaN(parseInt(destination_id))) ? parseInt(destination_id) : null;

        // --- ATOMIC TRANSACTION ON motorx_auctions_db ---
        const result = await auctionsSql.begin(async (tx) => {
            // 1. Lock existing bids for this vehicle to prevent race conditions
            const existingVehicleBids = await tx`
                SELECT id, client_id, max_proxy_bid, submission_time, status, current_internal_priority
                FROM auction_proxy_bids
                WHERE UPPER(TRIM(vin)) = ${cleanVin}
                FOR UPDATE
            `;

            // 2. Check client's own previous bid (if any)
            const ownPreviousBid = existingVehicleBids.find(b => b.client_id === clientId);
            if (ownPreviousBid && proposedMaxBid <= Number(ownPreviousBid.max_proxy_bid)) {
                const errorMsg = `Your new Maximum Proxy Bid ($${proposedMaxBid.toLocaleString()}) must be strictly higher than your previous maximum ($${Number(ownPreviousBid.max_proxy_bid).toLocaleString()}).`;
                
                // Record failed audit event
                try {
                    await tx`
                        INSERT INTO auction_bid_events (
                            vin, lot_number, auction_source, action,
                            previous_max_bid, new_max_bid, client_id, client_name, client_email,
                            ip_address, user_agent, device_info, request_status, error_reason
                        ) VALUES (
                            ${cleanVin}, ${lot_number ? String(lot_number) : null}, ${auction_source || 'ADESA'}, 'INCREASE_BID',
                            ${ownPreviousBid.max_proxy_bid}, ${proposedMaxBid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                            ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, 'FAILED', ${errorMsg}
                        )
                    `;
                } catch (auditErr) {
                    console.warn("[Auction Audit Event Warning]:", auditErr.message);
                }

                return { error: errorMsg, status: 400 };
            }

            // 3. INTERNAL COMPETITOR CHECK: Find highest bid from OTHER Motor X clients
            const competitorBids = existingVehicleBids
                .filter(b => b.client_id !== clientId)
                .sort((a, b) => {
                    const diff = Number(b.max_proxy_bid) - Number(a.max_proxy_bid);
                    if (diff !== 0) return diff;
                    // Tie-breaker: earlier submission wins
                    return new Date(a.submission_time) - new Date(b.submission_time);
                });

            const highestCompetitor = competitorBids[0] || null;

            if (highestCompetitor && proposedMaxBid <= Number(highestCompetitor.max_proxy_bid)) {
                // Exact warning required by Section 2 of PDF
                const conflictWarning = "Another Motor X customer has already placed an equal or higher Maximum Proxy Bid. Increase your amount to continue, or cancel this request.";

                try {
                    await tx`
                        INSERT INTO auction_bid_events (
                            vin, lot_number, auction_source, action,
                            previous_max_bid, new_max_bid, client_id, client_name, client_email,
                            ip_address, user_agent, device_info, request_status, error_reason
                        ) VALUES (
                            ${cleanVin}, ${lot_number ? String(lot_number) : null}, ${auction_source || 'ADESA'}, ${ownPreviousBid ? 'INCREASE_BID' : 'PROXY_BID'},
                            ${ownPreviousBid?.max_proxy_bid || null}, ${proposedMaxBid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                            ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, 'REJECTED_LOWER_THAN_EXISTING', ${conflictWarning}
                        )
                    `;
                } catch (auditErr) {
                    console.warn("[Auction Audit Event Warning]:", auditErr.message);
                }

                return {
                    error: conflictWarning,
                    code: 'MX_OUTBID_COLLISION',
                    canIncrease: true,
                    status: 409
                };
            }

            // 4. LIVE AUCTION API BIDDING (Salvato & ADESA Partner API)
            const isSalvato = isSalvatoSource(auction_source, lot_number, raw_vehicle_details);
            const isAdesa = !isSalvato && isAdesaSource(auction_source, raw_vehicle_details);
            let salvatoLiveResult = null;
            let adesaLiveResult = null;
            let isSalvatoScheduled = false;
            let resolvedBidStatus = 'WINNING';

            if (isSalvato) {
                const salvatoLotId = extractSalvatoLotId(lot_number, raw_vehicle_details);
                if (!salvatoLotId) {
                    const missingLotErr = "Could not determine numeric Salvato Lot ID to transmit live bid.";
                    try {
                        await tx`
                            INSERT INTO auction_bid_events (
                                vin, lot_number, auction_source, action,
                                previous_max_bid, new_max_bid, client_id, client_name, client_email,
                                ip_address, user_agent, device_info, request_status, error_reason
                            ) VALUES (
                                ${cleanVin}, ${lot_number ? String(lot_number) : null}, 'Salvato', ${ownPreviousBid ? 'INCREASE_BID' : 'PROXY_BID'},
                                ${ownPreviousBid?.max_proxy_bid || null}, ${proposedMaxBid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                                ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, 'SALVATO_REJECTED', ${missingLotErr}
                            )
                        `;
                    } catch (auditErr) {
                        console.warn("[Auction Audit Event Warning]:", auditErr.message);
                    }
                    return { error: missingLotErr, code: 'MISSING_SALVATO_LOT_ID', status: 400 };
                }

                salvatoLiveResult = await placeSalvatoBid(salvatoLotId, {
                    maxBid: proposedMaxBid,
                });

                if (!salvatoLiveResult.ok) {
                    const isPreBidSchedule =
                        salvatoLiveResult.code === 'LOT_COMING_SOON' ||
                        salvatoLiveResult.code === 'LOT_NOT_SCHEDULED';

                    if (isPreBidSchedule) {
                        // Queue bid locally as SCHEDULED; Appmx2 scheduler will auto-submit when lot transitions to IN_PROGRESS
                        isSalvatoScheduled = true;
                        resolvedBidStatus = 'SCHEDULED';
                        salvatoLiveResult = {
                            ok: true,
                            scheduled: true,
                            environment: salvatoLiveResult.environment || ((process.env.VITE_SALVATO_API_URL || process.env.SALVATO_API_URL || '').includes('stage.') ? 'staging' : 'production'),
                            lotId: String(salvatoLotId),
                            lotStatus: salvatoLiveResult.lotStatus || 'COMING_SOON',
                            lotEndDate: salvatoLiveResult.lotEndDate || null,
                            state: {
                                currentPrice: salvatoLiveResult.currentPrice ?? 0,
                                maxBid: proposedMaxBid,
                                isWinning: null,
                            },
                        };
                    } else {
                        const salvatoErrMsg = salvatoLiveResult.error || "Salvato rejected the live bid.";
                        try {
                            await tx`
                                INSERT INTO auction_bid_events (
                                    vin, lot_number, auction_source, action,
                                    previous_max_bid, new_max_bid, client_id, client_name, client_email,
                                    ip_address, user_agent, device_info, request_status, error_reason
                                ) VALUES (
                                    ${cleanVin}, ${String(salvatoLotId)}, 'Salvato', ${ownPreviousBid ? 'INCREASE_BID' : 'PROXY_BID'},
                                    ${ownPreviousBid?.max_proxy_bid || null}, ${proposedMaxBid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                                    ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, 'SALVATO_REJECTED', ${salvatoErrMsg}
                                )
                            `;
                        } catch (auditErr) {
                            console.warn("[Auction Audit Event Warning]:", auditErr.message);
                        }

                        return {
                            error: salvatoErrMsg,
                            code: salvatoLiveResult.code || 'SALVATO_BID_REJECTED',
                            salvatoStatus: salvatoLiveResult.status || 400,
                            status: salvatoLiveResult.status >= 400 && salvatoLiveResult.status < 500 ? salvatoLiveResult.status : 400,
                        };
                    }
                }

                // If Salvato accepted the bid but another external bidder already holds a higher proxy bid
                if (!isSalvatoScheduled && salvatoLiveResult.state && salvatoLiveResult.state.isWinning === false) {
                    resolvedBidStatus = 'OUTBID';
                }
            } else if (isAdesa) {
                adesaLiveResult = await placeAdesaBid({
                    vin: cleanVin,
                    maxBidDollars: proposedMaxBid,
                    rawDetails: raw_vehicle_details,
                });

                if (!adesaLiveResult.ok) {
                    const adesaErrMsg = adesaLiveResult.error || "ADESA rejected the live bid.";
                    try {
                        await tx`
                            INSERT INTO auction_bid_events (
                                vin, lot_number, auction_source, action,
                                previous_max_bid, new_max_bid, client_id, client_name, client_email,
                                ip_address, user_agent, device_info, request_status, error_reason
                            ) VALUES (
                                ${cleanVin}, ${lot_number ? String(lot_number) : null}, 'ADESA', ${ownPreviousBid ? 'INCREASE_BID' : 'PROXY_BID'},
                                ${ownPreviousBid?.max_proxy_bid || null}, ${proposedMaxBid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                                ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, 'ADESA_REJECTED', ${adesaErrMsg}
                            )
                        `;
                    } catch (auditErr) {
                        console.warn("[Auction Audit Event Warning]:", auditErr.message);
                    }

                    return {
                        error: adesaErrMsg,
                        code: adesaLiveResult.code || 'ADESA_BID_REJECTED',
                        adesaStatus: adesaLiveResult.status || 400,
                        status: adesaLiveResult.status >= 400 && adesaLiveResult.status < 500 ? adesaLiveResult.status : 400,
                    };
                }
            }

            // 5. Client's bid is higher than all other Motor X clients!
            // Capture previously winning Motor X clients before demoting to MX_OUTBID
            const demotedClients = existingVehicleBids
                .filter((b) => b.client_id !== clientId && ['WINNING', 'SCHEDULED'].includes(String(b.status || '').toUpperCase()))
                .map((b) => ({
                    clientId: b.client_id,
                    previousMaxBid: Number(b.max_proxy_bid || 0),
                    bidId: b.id,
                }));

            // Demote any previously WINNING Motor X client for this vehicle to MX_OUTBID
            await tx`
                UPDATE auction_proxy_bids
                SET current_internal_priority = FALSE,
                    status = 'MX_OUTBID',
                    lost_reason = 'WON_BY_OTHER_MOTORX_CLIENT',
                    updated_at = NOW()
                WHERE UPPER(TRIM(vin)) = ${cleanVin} AND client_id != ${clientId}
            `;

            // 6. Upsert client's proxy bid as the new internal active bid
            const actionType = ownPreviousBid ? 'INCREASE_BID' : 'PROXY_BID';
            const prevAmount = ownPreviousBid ? ownPreviousBid.max_proxy_bid : null;

            const enrichedRawDetails = {
                ...(raw_vehicle_details || {}),
                ...(salvatoLiveResult ? {
                    lotId: salvatoLiveResult.lotId,
                    salvato_live: {
                        scheduled: isSalvatoScheduled,
                        environment: salvatoLiveResult.environment,
                        lotId: salvatoLiveResult.lotId,
                        lotStatus: salvatoLiveResult.lotStatus,
                        lotEndDate: salvatoLiveResult.lotEndDate,
                        sentPayload: salvatoLiveResult.sentPayload || null,
                        currentPrice: salvatoLiveResult.state?.currentPrice ?? null,
                        maxBid: salvatoLiveResult.state?.maxBid ?? proposedMaxBid,
                        isWinning: salvatoLiveResult.state?.isWinning ?? (isSalvatoScheduled ? null : true),
                        syncedAt: new Date().toISOString(),
                    }
                } : {}),
                ...(adesaLiveResult ? {
                    adesa_live: {
                        channel: adesaLiveResult.channel,
                        listingId: adesaLiveResult.listingId,
                        sentPayload: adesaLiveResult.sentPayload,
                        response: adesaLiveResult.response || null,
                        syncedAt: new Date().toISOString(),
                    }
                } : {})
            };

            const upsertRows = await tx`
                INSERT INTO auction_proxy_bids (
                    vin, lot_number, auction_source, auction_location,
                    client_id, client_name, client_email,
                    max_proxy_bid, current_internal_priority, status,
                    destination_id, destination_port, raw_vehicle_details,
                    submission_time, created_at, updated_at
                ) VALUES (
                    ${cleanVin}, ${lot_number ? String(lot_number) : null}, ${auction_source || 'ADESA'}, ${auction_location || null},
                    ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                    ${proposedMaxBid}, TRUE, ${resolvedBidStatus},
                    ${sanitizedDestinationId}, ${destination_port || null}, ${JSON.stringify(enrichedRawDetails)},
                    NOW(), NOW(), NOW()
                )
                ON CONFLICT (vin, client_id) DO UPDATE SET
                    lot_number = EXCLUDED.lot_number,
                    auction_source = EXCLUDED.auction_source,
                    auction_location = EXCLUDED.auction_location,
                    max_proxy_bid = EXCLUDED.max_proxy_bid,
                    current_internal_priority = TRUE,
                    status = ${resolvedBidStatus},
                    lost_reason = ${resolvedBidStatus === 'OUTBID' ? 'OUTBID_ON_SALVATO' : null},
                    destination_id = EXCLUDED.destination_id,
                    destination_port = EXCLUDED.destination_port,
                    raw_vehicle_details = EXCLUDED.raw_vehicle_details,
                    submission_time = NOW(),
                    updated_at = NOW()
                RETURNING id, vin, max_proxy_bid, status, submission_time
            `;

            const activeBid = upsertRows[0];

            // 7. Record successful audit event
            try {
                await tx`
                    INSERT INTO auction_bid_events (
                        proxy_bid_id, vin, lot_number, auction_source, action,
                        previous_max_bid, new_max_bid, client_id, client_name, client_email,
                        ip_address, user_agent, device_info, request_status
                    ) VALUES (
                        ${activeBid.id}, ${cleanVin}, ${lot_number ? String(lot_number) : null}, ${auction_source || 'ADESA'}, ${actionType},
                        ${prevAmount || null}, ${proposedMaxBid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                        ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, ${isSalvatoScheduled ? 'SALVATO_SCHEDULED' : (salvatoLiveResult ? 'SALVATO_ACCEPTED' : (adesaLiveResult ? 'ADESA_ACCEPTED' : 'ACCEPTED'))}
                    )
                `;
            } catch (auditErr) {
                console.warn("[Auction Bid Event Save Warning]:", auditErr.message);
            }

            const baseMsg = actionType === 'INCREASE_BID'
                ? `Your Maximum Proxy Bid has been increased to $${proposedMaxBid.toLocaleString()}.`
                : `Maximum Proxy Bid of $${proposedMaxBid.toLocaleString()} successfully placed.`;

            const liveMsg = salvatoLiveResult
                ? (isSalvatoScheduled
                    ? `Your bid of $${proposedMaxBid.toLocaleString()} is SCHEDULED and will be automatically submitted to Salvato as soon as this lot goes live (IN PROGRESS). You can cancel anytime before it starts.`
                    : resolvedBidStatus === 'OUTBID'
                        ? `Bid sent to Salvato, but another bidder holds a higher max bid (current price: $${(salvatoLiveResult.state?.currentPrice ?? 0).toLocaleString()}). Increase your max bid to take the lead.`
                        : `${baseMsg} Live on Salvato (${salvatoLiveResult.environment}) — current price: $${(salvatoLiveResult.state?.currentPrice ?? proposedMaxBid).toLocaleString()}.`)
                : baseMsg;

            return {
                success: true,
                scheduled: isSalvatoScheduled,
                actionType,
                bid: activeBid,
                demotedClients,
                salvatoLive: salvatoLiveResult ? {
                    scheduled: isSalvatoScheduled,
                    environment: salvatoLiveResult.environment,
                    lotId: salvatoLiveResult.lotId,
                    currentPrice: salvatoLiveResult.state?.currentPrice ?? null,
                    maxBid: salvatoLiveResult.state?.maxBid ?? proposedMaxBid,
                    isWinning: salvatoLiveResult.state?.isWinning ?? (isSalvatoScheduled ? null : true),
                    lotEndDate: salvatoLiveResult.lotEndDate,
                } : null,
                message: liveMsg,
            };
        });

        if (result.error) {
            return Response.json({
                error: result.error,
                code: result.code,
                canIncrease: result.canIncrease
            }, { status: result.status || 400 });
        }

        // --- SYNC TO PRIMARY DATABASE (auction_purchases) FOR ADMIN AUCTION BOARD ---
        // Bids Queue is exclusively for manual-execution auctions (e.g. Pipeline).
        // Automated auctions (ADESA, Salvato) are tracked in auction_proxy_bids & customer_activity_logs.
        const normalizedSourceForQueue = String(auction_source || '').trim().toUpperCase();
        const isManualQueueSource =
            !normalizedSourceForQueue.includes('ADESA') &&
            !normalizedSourceForQueue.includes('SALVATO');

        let syncedPurchaseId = null;
        if (isManualQueueSource) {
            try {
                await sql`ALTER TABLE auction_purchases ADD COLUMN IF NOT EXISTS motorx_fee NUMERIC(12, 2) DEFAULT 0.00`;
                await sql`ALTER TABLE auction_purchases ADD COLUMN IF NOT EXISTS offer_code VARCHAR(64)`;
                await sql`ALTER TABLE auction_purchases ADD COLUMN IF NOT EXISTS processed_by_type VARCHAR(32)`;
                await sql`ALTER TABLE auction_purchases ADD COLUMN IF NOT EXISTS processed_by_name VARCHAR(120)`;
                await sql`ALTER TABLE auction_purchases ADD COLUMN IF NOT EXISTS bid_error_message TEXT`;

            const rawSaleDate =
                raw_vehicle_details?.auction_end_date ||
                raw_vehicle_details?.saleDate ||
                raw_vehicle_details?.proxyBidEndsAt ||
                raw_vehicle_details?.buyNowEndAt ||
                raw_vehicle_details?.makeOfferEndAt ||
                raw_vehicle_details?.auctionEndTime ||
                raw_vehicle_details?.sale_date ||
                raw_vehicle_details?.auction_date ||
                raw_vehicle_details?.endDate ||
                raw_vehicle_details?.raw_data?.saleDate ||
                raw_vehicle_details?.raw_data?.proxyBidEndsAt ||
                null;
            const hasAuctionDate = Boolean(rawSaleDate && !Number.isNaN(new Date(rawSaleDate).getTime()));
            const initialQueueStatus = hasAuctionDate ? 'NEW' : 'PENDING';
            const generatedOfferCode = `MX-BID-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

            const existingPurchases = await sql`
                SELECT id, status 
                FROM auction_purchases 
                WHERE user_id = ${clientUser.id} AND vin = ${cleanVin}
                ORDER BY created_at DESC 
                LIMIT 1
            `;

            if (existingPurchases.length > 0 && ['NEW', 'PENDING'].includes(existingPurchases[0].status)) {
                syncedPurchaseId = existingPurchases[0].id;
                await sql`
                    UPDATE auction_purchases SET
                        offer_code = ${generatedOfferCode},
                        year = COALESCE(year, ${resolvedYear}),
                        make = COALESCE(make, ${resolvedMake}),
                        model = COALESCE(model, ${resolvedModel}),
                        lot_number = ${lot_number ? String(lot_number).trim() : null},
                        auction_source = ${auction_source || 'Pipeline'},
                        auction_location = ${auction_location || null},
                        bid_amount = ${proposedMaxBid},
                        freight_cost = ${numFreightCost},
                        service_fee = ${numServiceFee},
                        motorx_fee = ${numMotorXFee},
                        total_landed = ${numTotalLanded},
                        destination_id = ${sanitizedDestinationId},
                        destination_port = ${destination_port || null},
                        ip_address = ${clientIp},
                        user_agent = ${userAgentHeader},
                        device_info = ${JSON.stringify(deviceInfo)},
                        status = ${initialQueueStatus},
                        raw_details = ${JSON.stringify(raw_vehicle_details || {})},
                        updated_at = NOW()
                    WHERE id = ${existingPurchases[0].id}
                `;
            } else {
                const insertedPurchase = await sql`
                    INSERT INTO auction_purchases (
                        offer_code,
                        user_id, client_name, client_email,
                        vin, year, make, model, lot_number,
                        auction_source, auction_location,
                        bid_amount, freight_cost, service_fee, motorx_fee, total_landed,
                        destination_id, destination_port,
                        ip_address, user_agent, device_info,
                        status, notes, raw_details,
                        created_at, updated_at
                    ) VALUES (
                        ${generatedOfferCode},
                        ${clientUser.id},
                        ${clientUser.name || 'Client'},
                        ${clientUser.email || ''},
                        ${cleanVin},
                        ${resolvedYear},
                        ${resolvedMake},
                        ${resolvedModel},
                        ${lot_number ? String(lot_number).trim() : null},
                        ${auction_source || 'Pipeline'},
                        ${auction_location || null},
                        ${proposedMaxBid},
                        ${numFreightCost},
                        ${numServiceFee},
                        ${numMotorXFee},
                        ${numTotalLanded},
                        ${sanitizedDestinationId},
                        ${destination_port || null},
                        ${clientIp},
                        ${userAgentHeader},
                        ${JSON.stringify(deviceInfo)},
                        ${initialQueueStatus},
                        ${notes || null},
                        ${JSON.stringify(raw_vehicle_details || {})},
                        NOW(),
                        NOW()
                    )
                    RETURNING id
                `;
                syncedPurchaseId = insertedPurchase[0]?.id || null;
            }

            // Flag other clients' active queue bids on this VIN as outbid
            await sql`
                UPDATE auction_purchases 
                SET notes = CASE 
                    WHEN notes IS NULL OR notes = '' THEN 'Outbid by higher Motor X bid'
                    WHEN notes NOT LIKE '%Outbid by higher Motor X bid%' THEN CONCAT(notes, ' [Outbid by higher Motor X bid]')
                    ELSE notes 
                END
                WHERE vin = ${cleanVin} 
                  AND user_id != ${clientUser.id}
                  AND status IN ('NEW', 'PENDING')
            `;
        } catch (syncErr) {
            console.error("[Auction Purchases Sync Error]:", syncErr);
        }

        if (process.env.BOT_API_KEY) {
            const adminBaseUrl = (process.env.ADMIN_API_URL || process.env.APPMX_INTERNAL_URL || 'https://app.motorxcars.com').replace(/\/$/, '');
            const vehicleTitleForWa = `${resolvedYear || ''} ${resolvedMake || ''} ${resolvedModel || ''}`.trim() || cleanVin;
            const resolvedLotForWa = lot_number ? String(lot_number).trim() : (result.salvatoLive?.lotId || '');

            if (Array.isArray(result.demotedClients)) {
                for (const demoted of result.demotedClients) {
                    fetch(`${adminBaseUrl}/api/jobs/whatsapp-outbid`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'x-bot-api-key': process.env.BOT_API_KEY,
                        },
                        body: JSON.stringify({
                            clientId: demoted.clientId,
                            vin: cleanVin,
                            vehicle: vehicleTitleForWa,
                            lot: resolvedLotForWa,
                            yourBid: demoted.previousMaxBid,
                            currentBid: proposedMaxBid,
                            idempotencyKey: `outbid:${cleanVin}:${demoted.clientId}:${result.bid?.id || Date.now()}`,
                            auctionEnded: false,
                        }),
                    }).catch(() => {});
                }
            }

            if (result.bid?.status === 'OUTBID') {
                fetch(`${adminBaseUrl}/api/jobs/whatsapp-outbid`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-bot-api-key': process.env.BOT_API_KEY,
                    },
                    body: JSON.stringify({
                        clientId: clientUser.id,
                        vin: cleanVin,
                        vehicle: vehicleTitleForWa,
                        lot: resolvedLotForWa,
                        yourBid: proposedMaxBid,
                        currentBid: result.salvatoLive?.currentPrice ?? proposedMaxBid,
                        idempotencyKey: `outbid:${cleanVin}:${clientUser.id}:${result.bid?.id || Date.now()}`,
                        auctionEnded: false,
                    }),
                }).catch(() => {});
            }
        }

        if (syncedPurchaseId && process.env.BOT_API_KEY) {
            const adminBaseUrl = (process.env.ADMIN_API_URL || process.env.APPMX_INTERNAL_URL || 'https://app.motorxcars.com').replace(/\/$/, '');
            fetch(`${adminBaseUrl}/api/jobs/process-pipeline-bids`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-bot-api-key': process.env.BOT_API_KEY
                },
                body: JSON.stringify({ purchaseId: syncedPurchaseId, dryRun: true })
            }).catch(() => {});
        }
        }

        // Log Customer Activity for Admin Auction Monitor
        const vehicleTitle = `${resolvedYear || ''} ${resolvedMake || ''} ${resolvedModel || ''}`.trim() || cleanVin;
        const thumbUrl = raw_vehicle_details?.primaryImageUrl || raw_vehicle_details?.images?.[0] || raw_vehicle_details?.image || raw_vehicle_details?.thumbnail || null;
        logCustomerActivity({
            request,
            activity_type: result.actionType === 'INCREASE_BID' ? 'INCREASED_BID' : 'PLACED_BID',
            client_id: clientUser.id,
            placed_by_name: clientUser.name || 'Client',
            placed_by_email: clientUser.email || null,
            account_source: (auction_source || 'ADESA').toUpperCase(),
            account_identifier: clientUser.email || clientUser.id,
            target_type: 'BID',
            target_title: vehicleTitle,
            vin: cleanVin,
            lot_number: lot_number ? String(lot_number).trim() : null,
            thumbnail_url: thumbUrl,
            bid_amount: proposedMaxBid,
            metadata: {
                ...(syncedPurchaseId ? { auction_purchase_id: syncedPurchaseId } : {}),
                auction_location,
                total_landed: numTotalLanded,
                destination_port,
                client_device: client_device || null
            }
        }).catch(() => {});

        // Secondary audit in primary database (non-blocking)
        logAudit({
            userId: clientUser.id,
            userEmail: clientUser.email,
            userRole: clientUser.role,
            action: 'AUCTION_PROXY_BID_PLACED',
            resourceType: 'AUCTION_BID',
            resourceId: cleanVin,
            details: {
                vin: cleanVin,
                max_proxy_bid: proposedMaxBid,
                lot_number,
                auction_source
            },
            status: 'success',
            ipAddress: clientIp,
            userAgent: userAgentHeader
        }).catch(e => console.warn("[logAudit Non-blocking Error]:", e.message));

        return Response.json(result);
    } catch (err) {
        console.error("[Auction Proxy Bids Error]:", err);
        return Response.json({
            error: "Failed to place bid. Please try again."
        }, { status: 500 });
    }
}

/**
 * GET /api/auctions/bids
 * Fetch client's proxy bids with current auction status
 */
export async function GET(request) {
    try {
        const resolved = await resolveClientId(request);
        if (resolved.error) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        const clientId = resolved.clientId;
        const { searchParams } = new URL(request.url);
        const vin = searchParams.get("vin");

        if (vin) {
            const rows = await auctionsSql`
                SELECT * FROM auction_proxy_bids
                WHERE client_id = ${clientId} AND vin = ${vin}
                LIMIT 1
            `;
            return Response.json({ bid: rows[0] || null });
        }

        const status = searchParams.get("status") || "active"; // active | completed
        let query;

        if (status === "active") {
            query = auctionsSql`
                SELECT * FROM auction_proxy_bids
                WHERE client_id = ${clientId} 
                  AND status IN ('SCHEDULED', 'WINNING', 'MX_OUTBID', 'OUTBID', 'BID_PENDING', 'PURCHASE_PENDING', 'RESULT_PENDING')
                ORDER BY updated_at DESC
            `;
        } else {
            query = auctionsSql`
                SELECT * FROM auction_proxy_bids
                WHERE client_id = ${clientId} 
                  AND status IN ('WON', 'LOST', 'CANCELLED')
                ORDER BY updated_at DESC
            `;
        }

        const bids = await query;
        return Response.json({ bids });
    } catch (err) {
        console.error("[Auction Proxy Bids GET Error]:", err);
        return Response.json({ error: "Failed to fetch bids" }, { status: 500 });
    }
}

/**
 * DELETE /api/auctions/bids?id=... (or &vin=...)
 * Cancel a SCHEDULED proxy bid before it has been submitted to the live auction.
 */
export async function DELETE(request) {
    try {
        const resolved = await resolveClientId(request);
        if (resolved.error) {
            return Response.json({ error: resolved.error }, { status: resolved.status });
        }

        const clientId = resolved.clientId;
        const userRows = await sql`
            SELECT id, name, email, role
            FROM auth_users
            WHERE id = ${clientId}
            LIMIT 1
        `;
        if (userRows.length === 0) {
            return Response.json({ error: "Client account not found." }, { status: 404 });
        }
        const clientUser = userRows[0];
        const { searchParams } = new URL(request.url);
        const bidId = searchParams.get("id");
        const vinParam = searchParams.get("vin");

        if (!bidId && !vinParam) {
            return Response.json({ error: "Bid id or vin is required." }, { status: 400 });
        }

        const rows = bidId
            ? await auctionsSql`
                SELECT * FROM auction_proxy_bids
                WHERE id = ${parseInt(bidId, 10)} AND client_id = ${clientId}
                LIMIT 1
            `
            : await auctionsSql`
                SELECT * FROM auction_proxy_bids
                WHERE UPPER(vin) = ${String(vinParam).trim().toUpperCase()} AND client_id = ${clientId}
                LIMIT 1
            `;

        const bid = rows[0];
        if (!bid) {
            return Response.json({ error: "Bid not found." }, { status: 404 });
        }

        if (String(bid.status || "").toUpperCase() !== "SCHEDULED") {
            return Response.json({
                error: "Only scheduled bids that have not entered the live auction yet can be cancelled.",
                code: "CANNOT_CANCEL_LIVE_BID",
            }, { status: 409 });
        }

        await auctionsSql`
            UPDATE auction_proxy_bids
            SET status = 'CANCELLED',
                current_internal_priority = FALSE,
                lost_reason = 'CANCELLED_BY_CLIENT',
                updated_at = NOW()
            WHERE id = ${bid.id}
        `;

        const reqInfo = getRequestInfo(request);
        const clientIp = reqInfo.ipAddress || reqInfo.ip || '127.0.0.1';
        const userAgentHeader = request.headers.get("user-agent") || reqInfo.userAgent || "";
        const deviceInfo = parseUserAgent(userAgentHeader, request.headers);

        try {
            await auctionsSql`
                INSERT INTO auction_bid_events (
                    proxy_bid_id, vin, lot_number, auction_source, action,
                    previous_max_bid, new_max_bid, client_id, client_name, client_email,
                    ip_address, user_agent, device_info, request_status
                ) VALUES (
                    ${bid.id}, ${bid.vin}, ${bid.lot_number || null}, ${bid.auction_source || 'Salvato'}, 'CANCEL_SCHEDULED_BID',
                    ${bid.max_proxy_bid}, ${bid.max_proxy_bid}, ${clientId}, ${clientUser.name || null}, ${clientUser.email || null},
                    ${clientIp}, ${userAgentHeader || null}, ${JSON.stringify(deviceInfo)}, 'CANCELLED'
                )
            `;
        } catch (auditErr) {
            console.warn("[Cancel Bid Event Warning]:", auditErr.message);
        }

        // Cancel corresponding PENDING record in auction_purchases
        try {
            await sql`
                UPDATE auction_purchases
                SET status = 'CANCELLED',
                    notes = CONCAT(COALESCE(notes, ''), CASE WHEN COALESCE(notes, '') = '' THEN '' ELSE ' | ' END, 'Scheduled bid cancelled by client'),
                    updated_at = NOW()
                WHERE user_id = ${clientUser.id}
                  AND UPPER(vin) = ${String(bid.vin).toUpperCase()}
                  AND status = 'PENDING'
            `;
        } catch (syncErr) {
            console.warn("[Cancel Bid Purchase Sync Warning]:", syncErr.message);
        }

        logCustomerActivity({
            request,
            activity_type: 'BID_CANCELLED',
            client_id: clientUser.id,
            placed_by_name: clientUser.name || clientUser.email,
            placed_by_email: clientUser.email,
            account_source: (bid.auction_source || 'SALVATO').toUpperCase(),
            account_identifier: clientUser.email || clientUser.id,
            target_type: 'BID',
            vin: bid.vin,
            lot_number: bid.lot_number ? String(bid.lot_number) : null,
            bid_amount: Number(bid.max_proxy_bid || 0),
            metadata: {
                proxy_bid_id: bid.id,
                reason: 'Cancelled by client before live auction start',
                placed_by_role: resolved.isImpersonating ? 'ADMIN_IMPERSONATING' : 'CLIENT'
            }
        }).catch(() => {});

        return Response.json({
            success: true,
            message: "Scheduled bid cancelled successfully.",
            bidId: bid.id,
            vin: bid.vin,
        });
    } catch (err) {
        console.error("[Auction Proxy Bids DELETE Error]:", err);
        return Response.json({ error: "Failed to cancel bid. Please try again." }, { status: 500 });
    }
}
