import { pricingHref } from "@/lib/catalog-query";

export async function updateShopping(input: unknown, organization?: string) {
    const response = await fetch(
        pricingHref("/api/account/shopping", organization),
        {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
        },
    );
    const result = await response.json();
    if (!response.ok)
        throw Error(result.error ?? "Unable to complete your request.");
    return result;
}

export function viewCartHref(organization?: string) {
    return `/?${new URLSearchParams({
        cart: "open",
        ...(organization ? { organization } : {}),
    })}`;
}
