"use client";

export default function AddressError({ reset }: { reset: () => void }) {
    return (
        <section className="wrap account-main">
            <h1>Your addresses are temporarily unavailable</h1>
            <p>Please try again shortly.</p>
            <button className="button navy" onClick={() => reset()}>
                Try again
            </button>
        </section>
    );
}
