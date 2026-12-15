"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type UnshippedLine = {
    id: string;
    description_snapshot: string;
    sku_snapshot: string;
    quantity: number;
};

export default function PackageForm({
    orderId,
    supplier,
    lines,
    packageId,
}: {
    orderId: string;
    supplier: string;
    lines?: UnshippedLine[];
    packageId?: string;
}) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState("");
    const busy = useRef(false);
    const attempt = useRef<{ details: string; id: string } | null>(null);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy.current || saved) return;
        busy.current = true;
        setPending(true);
        setError("");
        try {
            const data = new FormData(event.currentTarget);
            const details = packageId
                ? { status: "package-delivered" }
                : {
                      status: "package-shipped",
                      carrier: String(data.get("carrier") ?? "").trim(),
                      trackingNumber: String(
                          data.get("trackingNumber") ?? "",
                      ).trim(),
                      items: (lines ?? [])
                          .map(({ id }) => ({
                              orderItemId: id,
                              quantity: Number(data.get(id)),
                          }))
                          .filter(({ quantity }) => quantity > 0),
                  };
            if ("items" in details && !details.items?.length) {
                setError("Enter a quantity for at least one item.");
                return;
            }
            const fingerprint = JSON.stringify(details);
            if (attempt.current?.details !== fingerprint)
                attempt.current = {
                    details: fingerprint,
                    id: packageId ?? crypto.randomUUID(),
                };
            const response = await fetch(
                "/api/admin/sandbox-orders/fulfillment",
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                        ...details,
                        orderId,
                        supplier,
                        packageId: attempt.current.id,
                    }),
                },
            );
            if (!response.ok) {
                setError(
                    (await response.json()).error ||
                        "Could not record the package update.",
                );
                return;
            }
            setSaved(true);
            router.refresh();
        } catch {
            setError("Could not record the package update. Try again.");
        } finally {
            busy.current = false;
            setPending(false);
        }
    }

    return (
        <form
            className="organization-form"
            aria-label={
                packageId
                    ? "Record package delivery"
                    : `Record ${supplier} package`
            }
            onSubmit={submit}
        >
            {!packageId && (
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
                            readOnly={pending || saved}
                        />
                    </label>
                    {lines?.map((line) => (
                        <label key={line.id}>
                            {line.description_snapshot} · {line.sku_snapshot} (
                            {line.quantity} remaining)
                            <input
                                name={line.id}
                                type="number"
                                min={0}
                                max={line.quantity}
                                step={1}
                                defaultValue={0}
                                readOnly={pending || saved}
                            />
                        </label>
                    ))}
                </>
            )}
            <button
                className="button navy"
                type="submit"
                disabled={pending || saved}
            >
                {pending
                    ? "Recording…"
                    : packageId
                      ? "Mark package delivered"
                      : "Record package"}
            </button>
            {error && <p role="alert">{error}</p>}
        </form>
    );
}
