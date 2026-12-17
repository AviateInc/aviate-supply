"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";

export default function CsvDownload({
    href,
    children,
}: {
    href: string;
    children: ReactNode;
}) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<{
        message: string;
        signIn: boolean;
    } | null>(null);

    async function download() {
        setPending(true);
        setError(null);
        try {
            const response = await fetch(href, { cache: "no-store" });
            const type = response.headers.get("content-type")?.split(";")[0];
            if (!response.ok) {
                setError({
                    message:
                        type === "text/plain"
                            ? (await response.text()).trim()
                            : "The CSV could not be downloaded. Please try again.",
                    signIn: response.status === 401,
                });
                return;
            }

            const disposition =
                response.headers.get("content-disposition") ?? "";
            const filename =
                /^attachment;\s*filename="([a-z0-9-]+\.csv)"$/i.exec(
                    disposition,
                )?.[1];
            if (type !== "text/csv" || !filename)
                throw new Error(
                    "The server did not return a CSV file. Please try again.",
                );

            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = filename;
            document.body.append(link);
            try {
                link.click();
            } finally {
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        } catch (problem) {
            setError({
                message:
                    problem instanceof Error
                        ? problem.message
                        : "The CSV could not be downloaded. Please try again.",
                signIn: false,
            });
        } finally {
            setPending(false);
        }
    }

    return (
        <div className="finance-download">
            <button
                className="button navy"
                type="button"
                disabled={pending}
                onClick={() => void download()}
            >
                {pending ? "Preparing CSV…" : children}
            </button>
            {error && (
                <p role="alert" className="error">
                    {error.message}
                    {error.signIn && (
                        <>
                            {" "}
                            <Link href="/sign-in?returnTo=%2Fadmin%2Ffinance">
                                Sign in
                            </Link>
                        </>
                    )}
                </p>
            )}
        </div>
    );
}
