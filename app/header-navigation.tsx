"use client";

import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";

export type NavigationLink = { href: string; label: string };

export default function HeaderNavigation({
    links,
    staff = [],
    label = "Main navigation",
}: {
    links: NavigationLink[];
    staff?: NavigationLink[];
    label?: string;
}) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    const pathname = usePathname();

    useEffect(() => {
        if (!open) return;
        function outside(event: PointerEvent) {
            if (
                event.target instanceof Node &&
                !root.current?.contains(event.target)
            )
                setOpen(false);
        }
        document.addEventListener("pointerdown", outside);
        return () => document.removeEventListener("pointerdown", outside);
    }, [open]);

    function renderLinks(items: NavigationLink[]) {
        return (
            <ul>
                {items.map(({ href, label }) => (
                    <li key={href}>
                        <Link
                            href={href}
                            aria-current={
                                href === pathname ? "page" : undefined
                            }
                            onClick={() => setOpen(false)}
                        >
                            {label}
                        </Link>
                    </li>
                ))}
            </ul>
        );
    }

    return (
        <div
            className="header-navigation"
            ref={root}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                    setOpen(false);
            }}
            onKeyDown={(event) => {
                if (open && event.key === "Escape") {
                    event.preventDefault();
                    setOpen(false);
                    button.current?.focus();
                }
            }}
        >
            <button
                type="button"
                className="icon-button header-navigation-toggle"
                aria-label="Toggle navigation"
                ref={button}
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen(!open)}
            >
                <Menu
                    className="header-menu-icon"
                    size={22}
                    aria-hidden="true"
                />
                <X className="header-close-icon" size={22} aria-hidden="true" />
            </button>
            <nav
                id={id}
                aria-label={label}
                inert={!open}
                data-open={open}
                className="header-navigation-panel"
            >
                {renderLinks(links)}
                {staff.length > 0 && (
                    <div className="header-navigation-staff">
                        <p>Staff workspace</p>
                        {renderLinks(staff)}
                    </div>
                )}
            </nav>
        </div>
    );
}
