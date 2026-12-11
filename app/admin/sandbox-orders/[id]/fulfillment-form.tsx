"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { SandboxFulfillmentStatus } from "@/lib/sandbox-fulfillment";
import type { Product } from "@/lib/products";

const labels: Record<SandboxFulfillmentStatus, string> = {
    acknowledged: "Acknowledge",
    rejected: "Reject",
    shipped: "Mark shipped",
    delivered: "Mark delivered",
};

export default function FulfillmentForm({
    orderId,
    supplier,
    actions,
}: {
    orderId: string;
    supplier: Product["supplier"];
    actions: SandboxFulfillmentStatus[];
}) {
    const router = useRouter();
    const [status, setStatus] = useState(actions[0]);
    const [pending, setPending] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState("");
    const busy = useRef(false);
    const lastAttempt = useRef<{ details: string; id: string } | null>(null);

    return (
        <form
            aria-label={`Update ${supplier} fulfillment`}
            className="organization-form"
            onSubmit={async (event) => {
                event.preventDefault();
                if (busy.current || saved) return;
                busy.current = true;

                setPending(true);
                setError("");

                try {
                    const data = new FormData(event.currentTarget);
                    const read = (name: string) =>
                        String(data.get(name) ?? "").trim();
                    const input = {
                        orderId,
                        supplier,
                        status,
                        ...(status === "rejected"
                            ? { reason: read("reason") }
                            : {}),
                        ...(status === "shipped"
                            ? {
                                  carrier: read("carrier"),
                                  trackingNumber: read("trackingNumber"),
                              }
                            : {}),
                    };
                    const details = JSON.stringify(input);

                    if (lastAttempt.current?.details !== details) {
                        lastAttempt.current = {
                            details,
                            id: crypto.randomUUID(),
                        };
                    }

                    const response = await fetch(
                        "/api/admin/sandbox-orders/fulfillment",
                        {
                            method: "POST",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({
                                ...input,
                                eventId: lastAttempt.current.id,
                            }),
                        },
                    );

                    if (!response.ok) {
                        const result = await response.json();
                        setError(
                            result.error ||
                                "Could not record the supplier event.",
                        );
                        return;
                    }

                    setSaved(true);
                    router.refresh();
                } catch {
                    setError("Could not record the supplier event. Try again.");
                } finally {
                    busy.current = false;
                    setPending(false);
                }
            }}
        >
            <label>
                Supplier update
                <select
                    value={status}
                    disabled={pending || saved}
                    onChange={(event) =>
                        setStatus(
                            event.target.value as SandboxFulfillmentStatus,
                        )
                    }
                >
                    {actions.map((action) => (
                        <option key={action} value={action}>
                            {labels[action]}
                        </option>
                    ))}
                </select>
            </label>

            {status === "rejected" && (
                <label>
                    Rejection reason
                    <input
                        name="reason"
                        required
                        maxLength={250}
                        readOnly={pending || saved}
                    />
                </label>
            )}

            {status === "shipped" && (
                <>
                    <label>
                        Carrier
                        <input
                            name="carrier"
                            required
                            maxLength={80}
                            readOnly={pending || saved}
                        />
                    </label>

                    <label>
                        Tracking number
                        <input
                            name="trackingNumber"
                            required
                            maxLength={80}
                            pattern={"[a-zA-Z0-9\\-]{1,80}"}
                            title="Use letters, numbers or hyphens."
                            readOnly={pending || saved}
                        />
                    </label>
                </>
            )}

            <button
                className="button navy"
                type="submit"
                disabled={pending || saved}
            >
                {pending ? "Recording…" : "Record update"}
            </button>

            {error && (
                <p role="alert">
                    {error}{" "}
                    <button
                        type="button"
                        className="button navy"
                        onClick={() => router.refresh()}
                    >
                        Refresh order
                    </button>
                </p>
            )}

            {saved && <p role="status">Supplier update recorded.</p>}
        </form>
    );
}
