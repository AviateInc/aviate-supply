"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import ProfileAvatar from "./profile-avatar";

export default function AccountLink() {
    const pathname = usePathname();
    const [name, setName] = useState<string | null>(null);
    const [photo, setPhoto] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        let sequence = 0;

        async function refresh() {
            const request = ++sequence;
            try {
                const response = await fetch("/api/auth/session", {
                    cache: "no-store",
                    credentials: "same-origin",
                    signal: controller.signal,
                });
                const session = await response.json();
                if (controller.signal.aborted || request !== sequence) return;

                const fullName =
                    response.ok &&
                    session.authenticated &&
                    typeof session.user?.name === "string"
                        ? session.user.name.trim()
                        : "";
                setName(fullName || null);
                setPhoto(
                    fullName && typeof session.user.photoVersion === "string"
                        ? session.user.photoVersion
                        : null,
                );
            } catch {
                if (!controller.signal.aborted && request === sequence) {
                    setName(null);
                    setPhoto(null);
                }
            }
        }

        function visible() {
            if (document.visibilityState === "visible") void refresh();
        }

        void refresh();
        window.addEventListener("focus", visible);
        document.addEventListener("visibilitychange", visible);

        return () => {
            controller.abort();
            window.removeEventListener("focus", visible);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [pathname]);

    return (
        <Link
            className={
                name ? "account-link account-link-signed-in" : "account-link"
            }
            href="/account"
            aria-label={
                name ? "Your account, " + name : "Your account and sign in"
            }
            title={name || "Account"}
        >
            <ProfileAvatar key={photo} version={photo} size={21} />
            <span>{name || "Account"}</span>
        </Link>
    );
}
