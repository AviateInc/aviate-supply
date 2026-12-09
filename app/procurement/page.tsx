import Link from "next/link";
import Image from "next/image";
import ThemeToggle from "../theme-toggle";
import SupplierBrand from "../supplier-brand";
import AccountLink from "../account-link";
import { Building2, Cable, FileCheck2, Package } from "lucide-react";
import { supplierIntegrations } from "@/lib/suppliers";

export const metadata = { title: "Procurement & Punchout | Aviate Supply" };

export default function Procurement() {
    return (
        <div className="proc-page">
            <header>
                <div className="wrap proc-header">
                    <Link className="brand" href="/">
                        <Image
                            src="/Aviate_gold.png"
                            alt="Aviate"
                            width={185}
                            height={122}
                            preload
                        />
                        <span>SUPPLY</span>
                    </Link>

                    <div className="proc-header-actions">
                        <AccountLink />
                        <ThemeToggle />
                        <Link className="button navy" href="/">
                            Back to storefront
                        </Link>
                    </div>
                </div>
            </header>

            <main className="wrap" id="main">
                <section className="proc-intro">
                    <span className="eyebrow dark">A CONNECTED WAY TO BUY</span>

                    <h1>
                        A familiar storefront.
                        <br />
                        Your purchasing workflow.
                    </h1>

                    <p>
                        Conventional eCommerce for everyday shopping, with a
                        separate punchout path for organizational purchasing.
                        Built as an independent Aviate Supply platform.
                    </p>

                    <span className="proc-tag">
                        Development foundation · integrations pending
                    </span>
                </section>

                <div className="proc-grid">
                    <section className="proc-card">
                        <Building2 />

                        <h2>Department of Energy</h2>
                        <p>
                            Intended buyer integration. The DOE office,
                            purchasing system, account identity and approved
                            return destinations need to be confirmed before
                            onboarding.
                        </p>

                        <span className="proc-tag">
                            Buyer configuration pending
                        </span>
                    </section>

                    <section className="proc-card">
                        <Cable />
                        <h2>NASA Jet Propulsion Laboratory</h2>
                        <p>
                            Intended buyer integration. Confirm the contracting
                            entity, purchasing system and service location with
                            the buyer. No active connection or customer
                            relationship is represented here.
                        </p>

                        <span className="proc-tag">
                            Buyer configuration pending
                        </span>
                    </section>
                </div>

                <section className="proc-section">
                    <span className="eyebrow dark">THE PROCUREMENT PATH</span>
                    <h2>From shopping to an approved purchase.</h2>

                    <div className="workflow">
                        <div>
                            <Cable />
                            <h3>Connect</h3>
                            <p>
                                The purchasing system authenticates a cXML setup
                                request and opens a scoped shopping session.
                            </p>
                        </div>

                        <div>
                            <Package />
                            <h3>Build a cart</h3>
                            <p>
                                The buyer shops the catalog in their
                                organization{"’"}s procurement session.
                            </p>
                        </div>

                        <div>
                            <FileCheck2 />
                            <h3>Return for approval</h3>
                            <p>
                                The cart returns as a requisition through a
                                PunchOutOrderMessage. No order is placed.
                            </p>
                        </div>

                        <div>
                            <Building2 />
                            <h3>Receive a purchase order</h3>
                            <p>
                                A separate authenticated PO workflow must be
                                configured and accepted before fulfillment.
                            </p>
                        </div>
                    </div>
                </section>

                <section className="proc-section" id="integrations">
                    <span className="eyebrow dark">
                        THE SUPPLIER FOUNDATION
                    </span>

                    <h2>Two suppliers. One catalog experience.</h2>
                    <div className="proc-grid">
                        {supplierIntegrations.map((s) => (
                            <article className="proc-card" key={s.name}>
                                <span className="proc-tag">{s.transport}</span>

                                <h2>
                                    <SupplierBrand name={s.name} prominent />
                                </h2>
                                <p>{s.scope}</p>

                                <h3>{s.status}</h3>
                                <ul>
                                    {s.requirements.map((r) => (
                                        <li key={r}>{r}</li>
                                    ))}
                                </ul>
                            </article>
                        ))}
                    </div>
                </section>

                <div className="notice">
                    <strong>Sandbox implementation only</strong>
                    <p>
                        The code includes cXML setup, authenticated session
                        launch and cart return for partner testing. It is
                        disabled by default. Live payments, supplier ordering,
                        buyer certification, production accounts, taxes,
                        shipping and PO acceptance remain launch requirements.
                    </p>
                </div>
            </main>

            <footer>
                <div className="wrap">
                    <Link href="/">Aviate Supply · For the work ahead.</Link>
                </div>
            </footer>
        </div>
    );
}
