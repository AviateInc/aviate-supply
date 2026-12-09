"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

const storageKey = "aviate-supply-theme";
type Theme = "light" | "dark";

export default function ThemeToggle() {
    const [theme, setTheme] = useState<Theme>("light");

    useEffect(() => {
        const system = window.matchMedia("(prefers-color-scheme: dark)");
        function sync() {
            let saved: string | null = null;

            try {
                saved = localStorage.getItem(storageKey);
            } catch {
                /* System mode works without storage. */
            }

            const next =
                saved === "light" || saved === "dark"
                    ? saved
                    : system.matches
                      ? "dark"
                      : "light";
            document.documentElement.dataset.theme = next;
            setTheme(next);
        }

        function onStorage(event: StorageEvent) {
            if (event.key === storageKey || event.key === null) sync();
        }

        sync();
        system.addEventListener("change", sync);
        window.addEventListener("storage", onStorage);

        return () => {
            system.removeEventListener("change", sync);
            window.removeEventListener("storage", onStorage);
        };
    }, []);

    function toggle() {
        const next: Theme =
            document.documentElement.dataset.theme === "dark"
                ? "light"
                : "dark";
        document.documentElement.dataset.theme = next;
        setTheme(next);

        try {
            localStorage.setItem(storageKey, next);
        } catch {
            /* Keep the selection for this page when storage is unavailable. */
        }
    }

    return (
        <button
            type="button"
            className="theme-toggle"
            onClick={toggle}
            aria-label="Dark mode"
            aria-pressed={theme === "dark"}
            title={
                theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
            }
        >
            <Sun className="theme-sun" size={19} aria-hidden="true" />
            <Moon className="theme-moon" size={19} aria-hidden="true" />
        </button>
    );
}
