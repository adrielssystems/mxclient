import auctionsSql from "@/app/api/utils/auctions_sql";

export const dynamic = "force-dynamic";

export async function GET(request) {
    try {
        const url = new URL(request.url);

        const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
        const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "50", 10)));
        const offset = (page - 1) * limit;

        const search = (url.searchParams.get("search") || "").trim();
        const make = (url.searchParams.get("make") || "").trim();
        const model = (url.searchParams.get("model") || "").trim();
        const bodyStyle = (url.searchParams.get("bodyStyle") || "").trim();
        const vehicleType = (url.searchParams.get("vehicleType") || "").trim();
        const fuelType = (url.searchParams.get("fuelType") || "").trim();
        const statesParam = (url.searchParams.get("states") || "").trim();
        const statesList = statesParam
            ? statesParam.split(",").map(s => s.trim().toUpperCase()).filter(Boolean)
            : [];
        const yearMin = url.searchParams.get("yearMin") ? parseInt(url.searchParams.get("yearMin"), 10) : null;
        const yearMax = url.searchParams.get("yearMax") ? parseInt(url.searchParams.get("yearMax"), 10) : null;
        const maxPrice = url.searchParams.get("maxPrice") ? parseFloat(url.searchParams.get("maxPrice")) : null;
        const buyNowOnly = url.searchParams.get("buyNow") === "true";
        const showTimed = url.searchParams.get("timed") !== "false";
        const showSimulcast = url.searchParams.get("simulcast") !== "false";

        // Query auctionsSql directly from motorx_auctions_db
        // Support multi-word Smart Search across VIN, make, model, series, trim, body style, vendor, city, state, and year
        const searchTokens = search
            ? search.split(/\s+/).map(t => t.trim()).filter(Boolean).slice(0, 6)
            : [];
        let searchCondition = auctionsSql``;
        for (const token of searchTokens) {
            const s = `%${token}%`;
            searchCondition = auctionsSql`${searchCondition} AND (
                v.vin ILIKE ${s}
                OR v.make_name ILIKE ${s}
                OR v.model_name ILIKE ${s}
                OR COALESCE(v.series_name, '') ILIKE ${s}
                OR COALESCE(v.trim, '') ILIKE ${s}
                OR COALESCE(v.body_style_name, '') ILIKE ${s}
                OR COALESCE(v.auction_vendor, '') ILIKE ${s}
                OR COALESCE(v.city, '') ILIKE ${s}
                OR COALESCE(v.state, '') ILIKE ${s}
                OR v.year::text ILIKE ${s}
            )`;
        }

        let makeCondition = make ? auctionsSql`AND UPPER(TRIM(v.make_name)) = UPPER(${make})` : auctionsSql``;
        let modelCondition = model ? auctionsSql`AND UPPER(TRIM(v.model_name)) = UPPER(${model})` : auctionsSql``;
        let bodyStyleCondition = bodyStyle ? auctionsSql`AND v.body_style_name ILIKE ${bodyStyle}` : auctionsSql``;

        // Normalized Vehicle Type filter: Sedan | SUV | Truck | Van | Others
        let vehicleTypeCondition = auctionsSql``;
        if (vehicleType === "Sedan") {
            vehicleTypeCondition = auctionsSql`AND (
                COALESCE(v.body_style_name, '') ~* '(sedan|coupe|hatchback|convertible|wagon|saloon|2dr|4dr)'
                AND COALESCE(v.body_style_name, '') !~* '(suv|mpv|crossover|truck|pickup|van|minivan|boat|wheel|mh|rv|bus|trailer|atv|motorcycle)'
            )`;
        } else if (vehicleType === "SUV") {
            vehicleTypeCondition = auctionsSql`AND COALESCE(v.body_style_name, '') ~* '(suv|mpv|crossover|sport utility|cuv)'`;
        } else if (vehicleType === "Truck") {
            vehicleTypeCondition = auctionsSql`AND (
                COALESCE(v.body_style_name, '') ~* '(truck|pickup|crew cab|extended cab|regular cab|cab chassis|flatbed|dump|semi|tractor)'
                AND COALESCE(v.body_style_name, '') !~* '(van|minivan|suv)'
            )`;
        } else if (vehicleType === "Van") {
            vehicleTypeCondition = auctionsSql`AND COALESCE(v.body_style_name, '') ~* '(van|minivan)'`;
        } else if (vehicleType === "Others") {
            vehicleTypeCondition = auctionsSql`AND NOT (
                (COALESCE(v.body_style_name, '') ~* '(sedan|coupe|hatchback|convertible|wagon|saloon|2dr|4dr)' AND COALESCE(v.body_style_name, '') !~* '(suv|mpv|crossover|truck|pickup|van|minivan|boat|wheel|mh|rv|bus|trailer|atv|motorcycle)')
                OR COALESCE(v.body_style_name, '') ~* '(suv|mpv|crossover|sport utility|cuv)'
                OR (COALESCE(v.body_style_name, '') ~* '(truck|pickup|crew cab|extended cab|regular cab|cab chassis|flatbed|dump|semi|tractor)' AND COALESCE(v.body_style_name, '') !~* '(van|minivan|suv)')
                OR COALESCE(v.body_style_name, '') ~* '(van|minivan)'
            )`;
        }

        // Normalized Fuel Type filter: Gas | Hybrid | Electric | Diesel
        let fuelTypeCondition = auctionsSql``;
        if (fuelType === "Gas") {
            fuelTypeCondition = auctionsSql`AND (
                COALESCE(v.fuel_type, '') ~* '(gas|petrol|flex|unleaded|regular)'
                AND COALESCE(v.fuel_type, '') !~* 'hybrid'
                AND COALESCE(v.engine_name, '') !~* 'hybrid'
            )`;
        } else if (fuelType === "Hybrid") {
            fuelTypeCondition = auctionsSql`AND (
                COALESCE(v.fuel_type, '') ~* '(hybrid|phev|plug-in)'
                OR COALESCE(v.engine_name, '') ~* '(hybrid|phev)'
            )`;
        } else if (fuelType === "Electric") {
            fuelTypeCondition = auctionsSql`AND (
                (COALESCE(v.fuel_type, '') ~* '(electric|bev|^ev$)' OR COALESCE(v.engine_name, '') ~* 'electric')
                AND COALESCE(v.fuel_type, '') !~* 'hybrid'
                AND COALESCE(v.engine_name, '') !~* 'hybrid'
            )`;
        } else if (fuelType === "Diesel") {
            fuelTypeCondition = auctionsSql`AND (
                COALESCE(v.fuel_type, '') ~* 'diesel'
                OR COALESCE(v.engine_name, '') ~* 'diesel'
            )`;
        }

        let statesCondition = statesList.length > 0
            ? auctionsSql`AND UPPER(TRIM(COALESCE(v.state, ''))) = ANY(${statesList})`
            : auctionsSql``;

        let yearMinCondition = yearMin ? auctionsSql`AND v.year >= ${yearMin}` : auctionsSql``;
        let yearMaxCondition = yearMax ? auctionsSql`AND v.year <= ${yearMax}` : auctionsSql``;
        let priceCondition = maxPrice ? auctionsSql`AND COALESCE(v.current_high_bid, v.starting_bid, v.buy_now_price, 0) <= ${maxPrice}` : auctionsSql``;
        let buyNowCondition = buyNowOnly ? auctionsSql`AND v.buy_now_price IS NOT NULL AND v.buy_now_price > 0` : auctionsSql``;

        let channelCondition = auctionsSql``;
        if (!showTimed && !showSimulcast) {
            channelCondition = auctionsSql`AND FALSE`;
        } else if (showTimed && !showSimulcast) {
            channelCondition = auctionsSql`AND (v.sale_channels::text ILIKE '%Timed%' OR v.sale_channels::text ILIKE '%Online%' OR v.sale_channels IS NULL)`;
        } else if (!showTimed && showSimulcast) {
            channelCondition = auctionsSql`AND v.sale_channels::text ILIKE '%Simulcast%'`;
        }

        const whereClause = auctionsSql`
            WHERE (v.status = 'active' OR v.status IS NULL)
              AND (v.auction_end_date IS NULL OR v.auction_end_date > CURRENT_TIMESTAMP)
              ${searchCondition}
              ${makeCondition}
              ${modelCondition}
              ${bodyStyleCondition}
              ${vehicleTypeCondition}
              ${fuelTypeCondition}
              ${statesCondition}
              ${yearMinCondition}
              ${yearMaxCondition}
              ${priceCondition}
              ${buyNowCondition}
              ${channelCondition}
        `;

        const [totalRes, items, makesRes, modelsRes, statesRes, yearsRes] = await Promise.all([
            auctionsSql`SELECT COUNT(*) as count FROM adesa_inventory v ${whereClause}`,
            auctionsSql`
                SELECT 
                    v.vehicle_id, v.vin, v.year, v.make_name, v.model_name, v.series_name, v.trim,
                    v.body_style_name, v.doors, v.engine_name, v.transmission, v.fuel_type,
                    v.exterior_color, v.interior_color, v.mileage, v.vehicle_grade, v.guarantee_light,
                    v.driveable, v.auction_vendor, v.city, v.state, v.lane, v.run_number, v.lot_number,
                    v.starting_bid, v.current_high_bid, v.buy_now_price, v.sale_channels,
                    v.auction_end_date, v.primary_image_url, v.additional_image_urls, v.created_at
                FROM adesa_inventory v
                ${whereClause}
                ORDER BY
                    (CASE WHEN COALESCE(v.current_high_bid, 0) > 0 THEN 0 ELSE 1 END) ASC,
                    v.auction_end_date ASC NULLS LAST,
                    COALESCE(v.current_high_bid, v.buy_now_price, v.starting_bid, 0) DESC,
                    v.created_at DESC
                LIMIT ${limit} OFFSET ${offset}
            `,
            auctionsSql`
                SELECT TRIM(make_name) as make_name, COUNT(*) as count
                FROM adesa_inventory
                WHERE (status = 'active' OR status IS NULL)
                  AND (auction_end_date IS NULL OR auction_end_date > CURRENT_TIMESTAMP)
                  AND make_name IS NOT NULL AND TRIM(make_name) <> ''
                GROUP BY TRIM(make_name)
                ORDER BY make_name ASC
            `,
            make
                ? auctionsSql`
                    SELECT TRIM(model_name) as model_name, COUNT(*) as count
                    FROM adesa_inventory
                    WHERE (status = 'active' OR status IS NULL)
                      AND (auction_end_date IS NULL OR auction_end_date > CURRENT_TIMESTAMP)
                      AND UPPER(TRIM(make_name)) = UPPER(${make})
                      AND model_name IS NOT NULL AND TRIM(model_name) <> ''
                    GROUP BY TRIM(model_name)
                    ORDER BY model_name ASC
                `
                : Promise.resolve([]),
            auctionsSql`
                SELECT UPPER(TRIM(state)) as state, COUNT(*) as count
                FROM adesa_inventory
                WHERE (status = 'active' OR status IS NULL)
                  AND (auction_end_date IS NULL OR auction_end_date > CURRENT_TIMESTAMP)
                  AND state IS NOT NULL AND TRIM(state) <> '' AND LENGTH(TRIM(state)) <= 3
                GROUP BY UPPER(TRIM(state))
                ORDER BY state ASC
            `,
            auctionsSql`
                SELECT MIN(year) as min_year, MAX(year) as max_year
                FROM adesa_inventory
                WHERE (status = 'active' OR status IS NULL)
                  AND (auction_end_date IS NULL OR auction_end_date > CURRENT_TIMESTAMP)
                  AND year BETWEEN 1980 AND 2030
            `
        ]);

        const total = parseInt(totalRes[0]?.count || 0, 10);
        const totalPages = Math.ceil(total / limit);

        return Response.json({
            vehicles: items,
            pagination: {
                page,
                limit,
                total,
                totalPages,
                hasMore: page < totalPages
            },
            facets: {
                makes: makesRes.map(r => r.make_name),
                models: modelsRes.map(r => r.model_name),
                states: statesRes.map(r => r.state),
                years: {
                    min: yearsRes[0]?.min_year ? parseInt(yearsRes[0].min_year, 10) : 1995,
                    max: yearsRes[0]?.max_year ? parseInt(yearsRes[0].max_year, 10) : new Date().getFullYear() + 1
                }
            }
        });
    } catch (err) {
        console.error("[MXCLIENT Inventory Route Error]:", err);
        return Response.json({ error: err.message, vehicles: [] }, { status: 500 });
    }
}
