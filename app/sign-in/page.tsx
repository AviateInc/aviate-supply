import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PackageCheck, ShieldCheck, Building2 } from "lucide-react";
import AccountFrame from "../account-frame";
import SignInForm from "./sign-in-form";
import {
    authConfigured,
    authSettings,
    safeReturnTo,
} from "@/lib/auth/settings";

export const metadata = { title: "Sign in | Aviate Supply" };
export const dynamic = "force-dynamic";

export default async function SignIn({
    searchParams,
}: {
    searchParams: Promise<{ error?: string; returnTo?: string }>;
}) {
    const params = await searchParams;
    const configured = authConfigured();
    const settings = configured ? authSettings() : null;

    if (
        settings &&
        (await headers()).get("host") !== new URL(settings.origin).host
    ) {
        const canonical = new URL("/sign-in", settings.origin);
        canonical.searchParams.set("returnTo", safeReturnTo(params.returnTo));

        if (params.error) canonical.searchParams.set("error", params.error);
        redirect(canonical.href);
    }

    const message =
        params.error === "unavailable"
            ? "Secure sign-in is temporarily unavailable. Please try again shortly."
            : params.error === "signin_failed"
              ? "We couldn’t complete sign-in. Try again and make sure your email address is verified."
              : null;

    return (
        <AccountFrame>
            <section className="sign-in-grid">
                <div className="sign-in-intro">
                    <span className="eyebrow dark">
                        YOUR WORKDAY, CONNECTED
                    </span>

                    <h1>
                        Your essentials.
                        <br />
                        Your account.
                        <br />
                        <em className="sign-in-aviate-line">One Aviate.</em>
                    </h1>

                    <p>
                        A secure place to manage your Aviate Supply identity and
                        the business accounts connected to you.
                    </p>

                    <ul className="sign-in-benefits">
                        <li>
                            <ShieldCheck size={22} />
                            <span>
                                Secure access
                                <small>
                                    A single sign-in, protected from the start.
                                </small>
                            </span>
                        </li>

                        <li>
                            <Building2 size={22} />
                            <span>
                                Made for your organization
                                <small>
                                    Access follows your account permissions.
                                </small>
                            </span>
                        </li>

                        <li>
                            <PackageCheck size={22} />
                            <span>
                                Ready for the work ahead
                                <small>
                                    Shop workplace and facility essentials.
                                </small>
                            </span>
                        </li>
                    </ul>
                </div>

                <div className="sign-in-card">
                    <span className="eyebrow dark">
                        WELCOME TO AVIATE SUPPLY
                    </span>

                    <h2>Good to have you here.</h2>
                    <p>Continue to sign in with your Aviate Supply account.</p>

                    {message && (
                        <div className="notice" role="alert">
                            {message}
                        </div>
                    )}

                    {!configured && (
                        <div className="notice" role="status">
                            Account access is being set up. You can continue
                            exploring the shopping preview.
                        </div>
                    )}

                    <SignInForm
                        enabled={configured}
                        returnTo={safeReturnTo(params.returnTo)}
                    />

                    <div className="sign-in-security">
                        <ShieldCheck size={17} />
                        <span>
                            Protected account access · Your privacy matters
                        </span>
                    </div>
                </div>
            </section>
        </AccountFrame>
    );
}
