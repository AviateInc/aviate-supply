"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
    return (
        <main className="wrap" id="main">
            <section className="proc-intro">
                <span className="eyebrow dark">AVIATE SUPPLY</span>
                <h1>The catalog is taking a moment.</h1>

                <p>
                    We couldn{"’"}t load the current catalog. Please try again
                    shortly.
                </p>

                <button className="button gold" onClick={reset}>
                    Try again
                </button>
            </section>
        </main>
    );
}
