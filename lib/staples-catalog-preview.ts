import { AccessDenied, requirePermission } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";

export const staplesCatalogPreviewPath = "/admin/staples-catalog";
const pageSize = 24;

type ExhibitProduct = {
    sourceRow: number;
    sku: string;
    name: string;
    brand: string | null;
    orderUnit: string;
    packQuantity: number;
    duplicate: boolean;
    image: string | null;
    partnerCost: string | null;
};

export function staplesPreviewImage(value: string | null) {
    if (!value || value.length > 2048) return null;
    try {
        const url = new URL(value);
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.port
        )
            return null;
        const staples =
            url.hostname === "ac-order.staplesadvantage.com" &&
            url.pathname.startsWith("/is/image/Staples/");
        const etilize =
            url.hostname === "content.etilize.com" &&
            /^\/\d+\/[^/]+\.(?:jpg|jpeg|png|webp)$/i.test(url.pathname) &&
            !url.search;
        return staples || etilize ? url.href : null;
    } catch {
        return null;
    }
}

export async function readStaplesCatalogPreview(
    session: AccountSession | null,
    input: { search?: string | string[]; page?: string | string[] },
    database?: Pick<AuthDatabase, "query">,
) {
    requirePermission(session, "catalog:read");
    const connection = database ?? db();
    const {
        rows: [actor],
    } = await connection.query(
        "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified",
        [session?.user.id],
    );
    if (!actor) throw new AccessDenied();

    const search =
        typeof input.search === "string"
            ? input.search.replaceAll("\0", "").trim().slice(0, 100)
            : "";
    const requested = typeof input.page === "string" ? Number(input.page) : 1;
    const page =
        Number.isSafeInteger(requested) && requested > 0
            ? Math.min(requested, 10000)
            : 1;
    const {
        rows: [batch],
    } = await connection.query<{ id: string; effectiveOn: string }>(
        `SELECT id,effective_on::text AS "effectiveOn"
         FROM staples_catalog_private.import_batches
         ORDER BY effective_on DESC,staged_at DESC,id DESC LIMIT 1`,
    );
    if (!batch)
        return { batch: null, products: [], search, page, hasNext: false };

    const { rows } = await connection.query<ExhibitProduct>(
        `SELECT source_row AS "sourceRow",sku,source_fields->>'DESCRIPTION' AS name,
               source_fields->>'MFR NAME' AS brand,order_uom AS "orderUnit",
               pack_quantity AS "packQuantity",duplicate_sku AS duplicate,
               source_fields->>'IMAGE LINK' AS image,
               CASE WHEN action<>'no_price' AND partner_cost>0
                    THEN round(partner_cost,2)::text END AS "partnerCost"
         FROM staples_catalog_private.exhibit_rows
         WHERE batch_id=$1 AND action<>'delete' AND (
             $2='' OR starts_with(sku,upper($2)) OR strpos(lower(source_fields->>'DESCRIPTION'),lower($2))>0
         )
         ORDER BY source_row LIMIT $3 OFFSET $4`,
        [batch.id, search, pageSize + 1, (page - 1) * pageSize],
    );
    return {
        batch,
        products: rows
            .slice(0, pageSize)
            .map((row) => ({ ...row, image: staplesPreviewImage(row.image) })),
        search,
        page,
        hasNext: page < 10000 && rows.length > pageSize,
    };
}
