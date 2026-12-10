import AccountFrame from "../account-frame";
import InvitationAcceptance from "./invitation-acceptance";

export const metadata = {
    title: "Accept invitation | Aviate Supply",
    referrer: "no-referrer" as const,
    robots: { index: false, follow: false },
};

export default function Invite() {
    return (
        <AccountFrame>
            <section className="account-intro">
                <span className="eyebrow dark">YOUR BUSINESS ACCOUNT</span>
                <h1>You have been invited.</h1>
                <p>
                    Sign in with the email address your invitation was created
                    for, then accept to connect your business account.
                </p>
            </section>
            <InvitationAcceptance />
        </AccountFrame>
    );
}
