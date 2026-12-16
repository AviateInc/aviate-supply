import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { manageOrganizationDestinations } from "@/lib/organization-destinations";
import { punchoutSession } from "@/lib/punchout";
import AccountFrame from "../../../../../account-frame";
import DestinationForm from "./destination-form";

export const metadata = { title: "Organization destinations | Aviate Supply" };

export default async function DestinationsPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount");
    if (await punchoutSession()) redirect("/");
    const { id } = await params;
    let data;
    try {
        data = await manageOrganizationDestinations(session, id);
    } catch (error) {
        if (error instanceof AccessDenied) notFound();
        throw error;
    }
    return (
        <AccountFrame>
            <Link
                className="purchasing-link"
                href={`/account/organizations/${id}/purchasing`}
            >
                Back to purchasing
            </Link>
            <section className="account-intro">
                <h1>Approved checkout destinations</h1>
                <p>{data.name} · United States addresses</p>
            </section>
            <section className="account-card purchasing-card">
                <h2>Checkout policy</h2>
                <p>
                    Once required, buyers can use only active destinations
                    approved for shipping and billing. Add at least one
                    destination for each purpose before enabling this policy.
                </p>
                <DestinationForm
                    key={data.policy.revision}
                    organization={id}
                    policy={data.policy}
                />
            </section>
            <section className="account-card purchasing-card">
                <h2>Organization addresses</h2>
                {!data.destinations.length && (
                    <p>No organization destinations yet.</p>
                )}
                {data.destinations.map((destination) => (
                    <details key={`${destination.id}:${destination.revision}`}>
                        <summary>
                            {destination.address.label} ·{" "}
                            {destination.address.city},{" "}
                            {destination.address.region} ·{" "}
                            {destination.active
                                ? [
                                      destination.shipping && "Shipping",
                                      destination.billing && "Billing",
                                  ]
                                      .filter(Boolean)
                                      .join(" and ")
                                : "Archived"}
                        </summary>
                        <DestinationForm
                            organization={id}
                            destination={destination}
                        />
                    </details>
                ))}
                <details>
                    <summary>Add a destination</summary>
                    <DestinationForm organization={id} />
                </details>
            </section>
        </AccountFrame>
    );
}
