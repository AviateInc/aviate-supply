import Link from "next/link";
import { redirect } from "next/navigation";
import {
    ShieldCheck,
    UserRound,
    Building2,
    LogOut,
    MapPin,
    Package,
} from "lucide-react";
import AccountFrame from "../account-frame";
import { currentAccount } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { authSettings } from "@/lib/auth/settings";

export const metadata = { title: "Your account | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function Account() {
    let session;

    try {
        session = await currentAccount();
    } catch {
        return (
            <AccountFrame>
                <section className="account-intro">
                    <span className="eyebrow dark">YOUR ACCOUNT</span>
                    <h1>We{"’"}ll be right back.</h1>
                    <p>
                        Account access is temporarily unavailable. Please try
                        again shortly.
                    </p>

                    <Link className="button navy" href="/sign-in">
                        Return to sign in
                    </Link>
                </section>
            </AccountFrame>
        );
    }

    if (!session) redirect("/sign-in?returnTo=%2Faccount");
    const settings = authSettings()!;

    return (
        <AccountFrame>
            <section className="account-intro">
                <span className="eyebrow dark">YOUR ACCOUNT</span>
                <h1>Welcome, {session.user.name}.</h1>
                <p>
                    Your Aviate Supply profile and connected business accounts.
                </p>
            </section>

            <div className="account-grid">
                <section className="account-card">
                    <Package size={25} />
                    <h2>Shopping list and quotes</h2>
                    <p>
                        Open saved products and request a quote from your cart.
                    </p>
                    <Link className="button navy" href="/account/shopping">
                        Open shopping workspace
                    </Link>
                </section>
                <section className="account-card">
                    <Package size={25} />
                    <h2>Your orders</h2>
                    <p>
                        Review sandbox order details and simulated fulfillment
                        updates.
                    </p>
                    <Link className="button navy" href="/account/orders">
                        View orders
                    </Link>
                </section>
                <section className="account-card">
                    <MapPin size={25} />
                    <h2>Your addresses</h2>
                    <p>
                        Save shipping and billing addresses, choose defaults and
                        keep delivery instructions ready.
                    </p>
                    <Link className="button navy" href="/account/addresses">
                        Manage addresses
                    </Link>
                </section>
                <section className="account-card">
                    <UserRound size={25} />
                    <h2>Your profile</h2>

                    <dl>
                        <dt>Name</dt>
                        <dd>{session.user.name}</dd>
                        <dt>Email</dt>
                        <dd>{session.user.email}</dd>
                    </dl>

                    <span className="account-verified">
                        <ShieldCheck size={15} />
                        Email verified
                    </span>
                </section>

                <section className="account-card">
                    <ShieldCheck size={25} />
                    <h2>Sign-in & security</h2>
                    <p>
                        Manage your password, Microsoft Authenticator and active
                        sign-in sessions in your secure account settings.
                    </p>
                    <a
                        className="button navy"
                        href={`${settings.issuer}/account/`}
                    >
                        Manage security settings
                    </a>
                </section>

                <section className="account-card">
                    <Building2 size={25} />
                    <h2>Business accounts</h2>
                    {session.organizations.length ? (
                        <ul className="membership-list">
                            {session.organizations.map((organization) => (
                                <li
                                    key={`${organization.id}:${organization.role}`}
                                >
                                    <Link
                                        href={
                                            "/account/organizations/" +
                                            organization.id
                                        }
                                    >
                                        <strong>{organization.name}</strong>
                                    </Link>

                                    <span>
                                        {organization.role ===
                                        "organization-admin"
                                            ? "Organization administrator"
                                            : organization.role === "approver"
                                              ? "Purchasing approver"
                                              : "Buyer"}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p>
                            No business account is connected to this profile
                            yet. Your organization administrator can arrange
                            access.
                        </p>
                    )}
                </section>
            </div>

            <div className="account-actions">
                {can(session, "workspace:view") && (
                    <Link className="button navy" href="/admin">
                        Staff workspace
                    </Link>
                )}

                <Link className="button gold" href="/">
                    Explore the catalog
                </Link>

                <form method="post" action="/api/auth/logout">
                    <button type="submit" className="account-sign-out">
                        <LogOut size={17} />
                        Sign out
                    </button>
                </form>
            </div>
        </AccountFrame>
    );
}
