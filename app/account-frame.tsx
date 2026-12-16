import Image from "next/image";
import Link from "next/link";
import ThemeToggle from "./theme-toggle";
import HeaderNavigation, { type NavigationLink } from "./header-navigation";

export default function AccountFrame({
    children,
    staffNavigation,
}: {
    children: React.ReactNode;
    staffNavigation?: NavigationLink[];
}) {
    return (
        <>
            <div className="utility">
                <span>THE AVIATE FAMILY / For the work ahead.</span>
                <Link href="/procurement">For your organization</Link>
            </div>

            <header>
                <div className="wrap proc-header">
                    <Link
                        className="brand"
                        href="/"
                        aria-label="Aviate Supply home"
                    >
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
                        <ThemeToggle />

                        <Link className="account-store-link" href="/">
                            Continue shopping
                        </Link>
                        <HeaderNavigation
                            staff={staffNavigation}
                            links={[
                                { href: "/", label: "Storefront" },
                                {
                                    href: "/catalog",
                                    label: "Categories & brands",
                                },
                                { href: "/quick-order", label: "Quick order" },
                                {
                                    href: "/procurement",
                                    label: "For your organization",
                                },
                                { href: "/account", label: "Your account" },
                            ]}
                        />
                    </div>
                </div>
            </header>

            <main id="main" className="wrap account-main">
                {children}
            </main>

            <footer className="account-footer">
                <div className="wrap footer-bottom">
                    <span>Aviate Supply · For the work ahead.</span>
                    <Link href="/procurement">Business purchasing</Link>
                </div>
            </footer>
        </>
    );
}
