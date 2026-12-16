import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAccount } from "@/lib/auth/session";
import { readContactPreferences } from "@/lib/contact-preferences";
import AccountFrame from "../../account-frame";
import ContactForm from "./contact-form";

export const metadata = { title: "Contact preferences | Aviate Supply" };

export default async function ContactPage() {
    const session = await currentAccount();
    if (!session) redirect("/sign-in?returnTo=%2Faccount%2Fcontact");
    const preferences = await readContactPreferences(session);
    return (
        <AccountFrame>
            <Link className="purchasing-link" href="/account">
                Back to Your Account
            </Link>
            <section className="account-intro">
                <h1>Contact preferences</h1>
            </section>
            <section className="account-card purchasing-card">
                <h2>Email preferences</h2>
                <p>
                    Verified account email <strong>{session.user.email}</strong>
                </p>
                <p>
                    Your preferences are saved to your account. Optional email
                    delivery will begin once it’s available. Sign-in and
                    security messages follow your Keycloak settings.
                </p>
                <ContactForm
                    key={session.user.id}
                    ownerId={session.user.id}
                    initial={preferences}
                />
            </section>
        </AccountFrame>
    );
}
