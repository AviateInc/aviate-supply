export const supplierIntegrations = [
    {
        name: "Grainger",
        transport: "API",
        status: "Awaiting partner specification",
        scope: "Catalog, pricing and availability",
        requirements: [
            "API base URL and authentication grant",
            "Approved catalog usage and account identifiers",
            "Product schema, pagination, rate limits and customer pricing scope",
        ],
    },
    {
        name: "Staples",
        transport: "cXML file integration",
        status: "Test integration in development",
        scope: "Partner-approved catalog and transaction documents",
        requirements: [
            "Confirm catalog file format; cXML transaction files and catalog content may use different schemas",
            "Test PO endpoint, ASN delivery method and partner certification",
            "Account mapping, units, tax, acknowledgments and invoice workflow",
        ],
    },
] as const;

// Supplier endpoints are intentionally not guessed. Implement adapters against approved contracts.
export interface NormalizedSupplierItem {
    supplier: "Grainger" | "Staples";
    supplierSku: string;
    title: string;
    currency: "USD";
    unitOfMeasure: string;
    priceCents: number | null;
    sourceUpdatedAt: string;
}

export interface SupplierAdapter {
    readonly supplier: string;
    sync(
        cursor?: string,
    ): Promise<{ items: NormalizedSupplierItem[]; nextCursor?: string }>;
}
