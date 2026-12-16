import type { AuthDatabase } from "./auth/session";
import type { CatalogMode } from "./saved-cart";

export async function organizationOrderApproval(
    database: Pick<AuthDatabase, "query">,
    organizationId: string,
    buyerId: string,
    mode: CatalogMode,
    priceHash: string,
    requestedId?: string,
) {
    const {
        rows: [policy],
    } = await database.query<{ id: string | null }>(
        `SELECT (
            SELECT r.id FROM organization_requisitions r
            JOIN organization_requisition_events e ON e.requisition_id=r.id AND e.action='approved'
            WHERE r.organization_id=p.organization_id AND r.submitted_by=$2 AND r.catalog_mode=$3
              AND r.price_hash=$4 AND r.subtotal_cents<=p.limit_cents AND ($5::uuid IS NULL OR r.id=$5)
              AND NOT EXISTS (SELECT 1 FROM organization_requisition_orders linked WHERE linked.requisition_id=r.id)
            ORDER BY e.sequence DESC LIMIT 1
         ) AS id FROM organization_purchasing_policies p WHERE p.organization_id=$1`,
        [organizationId, buyerId, mode, priceHash, requestedId ?? null],
    );
    return policy
        ? { required: true, id: policy.id }
        : { required: false, id: null };
}
