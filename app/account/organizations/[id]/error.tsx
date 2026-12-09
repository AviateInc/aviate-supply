"use client";

export default function WorkspaceError({ reset }: { reset: () => void }) {
    return (
        <section className="wrap account-main">
            <h1>Account information is unavailable</h1>
            <p>Please try again shortly.</p>

            <button className="button navy" onClick={() => reset()}>
                Try again
            </button>
        </section>
    );
}
