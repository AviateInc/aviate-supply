"use client";

import { useState } from "react";
import { LockKeyhole } from "lucide-react";

export default function SignInForm({
    enabled,
    returnTo,
}: {
    enabled: boolean;
    returnTo: string;
}) {
    const [pending, setPending] = useState(false);
    return (
        <form
            action="/api/auth/login"
            method="post"
            onSubmit={(event) => {
                const theme = event.currentTarget.elements.namedItem(
                    "theme",
                ) as HTMLInputElement;
                theme.value =
                    document.documentElement.dataset.theme === "dark"
                        ? "dark"
                        : "light";
                setPending(true);
            }}
        >
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="theme" defaultValue="light" />
            <button
                className="button gold full"
                type="submit"
                disabled={!enabled || pending}
            >
                <LockKeyhole size={17} aria-hidden="true" />
                {pending
                    ? "Opening secure sign-in…"
                    : "Continue to secure sign-in"}
            </button>
            <p className="sign-in-footnote">
                Your password stays with our secure sign-in service.
            </p>
        </form>
    );
}
