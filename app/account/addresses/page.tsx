import Link from "next/link";
import { redirect } from "next/navigation";
import AccountFrame from "../../account-frame";
import { currentAccount } from "@/lib/auth/session";
import { listAddresses } from "@/lib/addresses";
import { punchoutSession } from "@/lib/punchout";
import AddressBook from "./address-book";

export const metadata = {
    title: "Your addresses | Aviate Supply",
    robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function Addresses() {
    if (await punchoutSession())
        return (
            <AccountFrame>
                <section className="account-intro">
                    <h1>Delivery details for your purchasing session</h1>
                    <p>
                        Your purchasing system supplies its own delivery
                        details. Personal saved addresses are kept separate.
                    </p>
                    <Link href="/">Return to shopping</Link>
                </section>
            </AccountFrame>
        );

    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount%2Faddresses");
    const result = await listAddresses(session);

    return (
        <AccountFrame>
            <Link href="/account">Back to your account</Link>
            <section className="account-intro">
                <span className="eyebrow dark">YOUR ACCOUNT</span>
                <h1>Your addresses</h1>

                <p>
                    Save U.S. shipping and billing addresses for future
                    purchases. Formatting checks do not confirm deliverability;
                    postal-service validation and checkout selection are still
                    being prepared.
                </p>
            </section>

            <AddressBook
                ownerId={result.ownerId}
                initialAddresses={result.addresses}
                name={session.user.name}
            />
        </AccountFrame>
    );
}
