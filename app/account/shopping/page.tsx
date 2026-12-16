import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import {
    catalogHref,
    pricingHref,
    readCatalogQuery,
} from "@/lib/catalog-query";
import { resolveOrganizationPricing } from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { readShoppingList, shoppingMode } from "@/lib/shopping-list";
import { readShoppingQuotes } from "@/lib/shopping-quotes";
import { sandboxOrdersEnabled } from "@/lib/sandbox-orders";
import { money } from "@/lib/products";
import AccountFrame from "../../account-frame";
import ShoppingWorkspace, { ConvertQuote } from "./workspace";

export const metadata = { title: "Shopping list and quotes | Aviate Supply" };
export const dynamic = "force-dynamic";
const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    dateStyle: "medium",
    timeStyle: "short",
});

export default async function ShoppingPage({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const query = await searchParams;
    const { filters } = readCatalogQuery(query);
    if (await punchoutSession()) redirect("/");
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount%2Fshopping");
    const { organizations, scope } = resolveOrganizationPricing(
        session,
        filters.organization,
    );
    if (filters.organization && filters.organization !== "public" && !scope)
        redirect(pricingHref("/account/shopping", "public"));
    const organization = scope?.organizationId ?? "public";
    const [saved, quotes] = await Promise.all([
        readShoppingList(session, scope),
        readShoppingQuotes(
            session,
            undefined,
            typeof query.quote === "string" ? query.quote : undefined,
        ),
    ]);
    const demo = shoppingMode() === "demo";
    const previous = quotes.find(
        (quote) =>
            quote.id === query.revise &&
            !quote.superseded &&
            (quote.organizationId ?? "public") === organization,
    );
    return (
        <AccountFrame>
            <article className="shopping-copy">
                <h1>Shopping list and quotes</h1>
                <p>
                    {organizations.find(({ id }) => id === organization)
                        ?.name ?? "Personal shopping"}
                    {demo && " · Sandbox pricing"}
                </p>
                {organizations.length > 0 && (
                    <nav aria-label="Buying context" className="shopping-links">
                        <Link
                            aria-current={
                                organization === "public" ? "page" : undefined
                            }
                            href={pricingHref("/account/shopping", "public")}
                        >
                            Personal
                        </Link>
                        {organizations.map(({ id, name }) => (
                            <Link
                                aria-current={
                                    organization === id ? "page" : undefined
                                }
                                key={id}
                                href={pricingHref("/account/shopping", id)}
                            >
                                {name}
                            </Link>
                        ))}
                    </nav>
                )}
                <ShoppingWorkspace
                    key={organization + (previous?.id ?? "")}
                    organization={organization}
                    saved={saved}
                    previous={
                        previous && {
                            id: previous.id,
                            version: previous.version,
                            note: previous.note,
                        }
                    }
                />
                <section aria-labelledby="quote-history">
                    <h2 id="quote-history">Quote history</h2>
                    {quotes.length === 0 && (
                        <p>Your requests will appear here.</p>
                    )}
                    <ul className="shopping-list shopping-review">
                        {quotes.map((quote) => {
                            const context = quote.organizationId ?? "public";
                            const revise = `/account/shopping?${new URLSearchParams({ organization: context, revise: quote.id })}#request-quote`;
                            return (
                                <li key={quote.id} id={`quote-${quote.id}`}>
                                    <h3>
                                        Quote{" "}
                                        {quote.seriesId
                                            .slice(0, 8)
                                            .toUpperCase()}{" "}
                                        · Version {quote.version}
                                    </h3>
                                    <p>
                                        {quote.organizationName ??
                                            "Personal shopping"}{" "}
                                        ·{" "}
                                        {quote.superseded
                                            ? "Superseded"
                                            : quote.expired
                                              ? "Expired"
                                              : "Available"}{" "}
                                        · Expires{" "}
                                        {date.format(new Date(quote.expiresAt))}{" "}
                                        PT
                                    </p>
                                    {quote.note && <p>{quote.note}</p>}
                                    <ul className="shopping-list">
                                        {quote.lines.map((line) => (
                                            <li key={line.id}>
                                                {line.quantity} × {line.name} ·{" "}
                                                {line.sku} ·{" "}
                                                {money(line.unitCents)} each
                                            </li>
                                        ))}
                                    </ul>
                                    <strong>
                                        Merchandise subtotal{" "}
                                        {money(Number(quote.subtotalCents))}
                                    </strong>
                                    {!quote.superseded && (
                                        <div className="shopping-links">
                                            <Link href={revise}>
                                                Request updated version
                                            </Link>
                                            {!quote.expired &&
                                                (!demo ||
                                                    sandboxOrdersEnabled()) && (
                                                    <ConvertQuote
                                                        quoteId={quote.id}
                                                        organization={context}
                                                    />
                                                )}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
                <Link
                    href={catalogHref({
                        ...readCatalogQuery({}).filters,
                        organization,
                    })}
                >
                    Browse products
                </Link>
            </article>
        </AccountFrame>
    );
}
