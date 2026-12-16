"use client";

import { useState, type FormEvent } from "react";
import type { readContactPreferences } from "@/lib/contact-preferences";

type Settings = Awaited<ReturnType<typeof readContactPreferences>>;

export default function ContactForm({
    ownerId,
    initial,
}: {
    ownerId: string;
    initial: Settings;
}) {
    const [settings, setSettings] = useState(initial);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setPending(true);
        setMessage("");
        setError("");
        try {
            const response = await fetch("/api/account/contact", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ ownerId, ...settings }),
            });
            const result = await response.json();
            if (!response.ok) throw Error(result.error);
            setSettings(result);
            setMessage("Contact preferences saved.");
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Unable to save contact preferences.",
            );
        } finally {
            setPending(false);
        }
    }

    return (
        <form className="shopping-form" onSubmit={save}>
            <fieldset disabled={pending} className="purchasing-fields">
                <legend>Optional email updates</legend>
                <label className="purchase-checkbox">
                    <input
                        type="checkbox"
                        checked={settings.orderEmail}
                        onChange={(event) =>
                            setSettings({
                                ...settings,
                                orderEmail: event.target.checked,
                            })
                        }
                    />{" "}
                    Order updates
                </label>
                <label className="purchase-checkbox">
                    <input
                        type="checkbox"
                        checked={settings.shipmentEmail}
                        onChange={(event) =>
                            setSettings({
                                ...settings,
                                shipmentEmail: event.target.checked,
                            })
                        }
                    />{" "}
                    Shipment and delivery updates
                </label>
                <button className="button navy">
                    Save contact preferences
                </button>
            </fieldset>
            <p role="status">{pending ? "Saving…" : message}</p>
            {error && (
                <p className="error" role="alert">
                    {error}
                </p>
            )}
        </form>
    );
}
