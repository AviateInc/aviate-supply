import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import AccountFrame from "../account-frame";

export const metadata = { title: "Signed out | Aviate Supply" };

export default async function SignedOut({
    searchParams,
}: {
    searchParams: Promise<{ provider?: string }>;
}) {
    const { provider } = await searchParams;

    return (
        <AccountFrame>
            <section className="signed-out-card">
                <ShieldCheck size={38} />

                <span className="eyebrow dark">UNTIL NEXT TIME</span>
                <h1>You{"’"}re signed out.</h1>
                <p>Your Aviate Supply account session has ended.</p>

                {provider === "unavailable" && (
                    <div className="notice">
                        The secure sign-in service could not be reached. To end
                        its other active sessions, use your account security
                        settings when the service is available.
                    </div>
                )}

                <div className="hero-actions">
                    <Link className="button gold" href="/">
                        Continue shopping
                    </Link>

                    <Link className="button navy" href="/sign-in">
                        Sign in again
                    </Link>
                </div>
            </section>
        </AccountFrame>
    );
}
