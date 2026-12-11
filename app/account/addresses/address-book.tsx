"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
    usRegions,
    type AddressFields,
    type SavedAddress,
} from "@/lib/address-fields";

type Draft = {
    id: string;
    revision?: number;
    address: Omit<AddressFields, "region"> & { region: string };
};

const fields = [
    ["label", "Address label", 80, "off", true],
    ["recipient", "Recipient name", 120, "name", true],
    ["company", "Company / organization", 120, "organization", false],
    ["line1", "Street address", 200, "address-line1", true],
    ["line2", "Suite, unit or building", 200, "address-line2", false],
    ["city", "City", 100, "address-level2", true],
    ["postalCode", "ZIP code", 10, "postal-code", true],
    ["phone", "Phone (optional)", 30, "tel", false],
] as const;

function fromSaved(address: SavedAddress): Draft {
    const { id, revision, ...data } = address;
    return { id, revision, address: data };
}

export default function AddressBook({
    ownerId,
    initialAddresses,
    name,
}: {
    ownerId: string;
    initialAddresses: SavedAddress[];
    name: string;
}) {
    const [addresses, setAddresses] = useState(initialAddresses);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [ready, setReady] = useState(true);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [conflict, setConflict] = useState(false);

    const busy = useRef(false);
    const sequence = useRef(0);

    const refresh = useCallback(async () => {
        if (busy.current) return;
        const request = ++sequence.current;

        setReady(false);
        setAddresses([]);

        try {
            const response = await fetch("/api/account/addresses", {
                cache: "no-store",
            });
            const result = await response.json();

            if (request !== sequence.current) return;
            if (!response.ok || result.ownerId !== ownerId) {
                setDraft(null);
                throw Error(
                    "Account access changed or is unavailable. Reload before continuing.",
                );
            }

            setAddresses(result.addresses);
            setReady(true);
        } catch (error) {
            if (request === sequence.current)
                setMessage(
                    error instanceof Error
                        ? error.message
                        : "Addresses could not be loaded.",
                );
        }
    }, [ownerId]);

    useEffect(() => {
        function visible() {
            if (document.visibilityState === "visible") void refresh();
        }

        window.addEventListener("focus", visible);
        document.addEventListener("visibilitychange", visible);

        return () => {
            window.removeEventListener("focus", visible);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [refresh]);

    async function save(input: unknown) {
        if (busy.current) return;
        busy.current = true;
        sequence.current++;

        setPending(true);
        setMessage("");
        setErrors({});
        setConflict(false);

        try {
            const response = await fetch("/api/account/addresses", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(input),
            });
            const result = await response.json();
            if (!response.ok) {
                setErrors(result.fields || {});
                if (response.status === 401 || response.status === 403) {
                    setAddresses([]);
                    setDraft(null);
                    setReady(false);
                }
                if (response.status === 409 || response.status === 404) {
                    busy.current = false;
                    await refresh();
                    busy.current = true;
                    setConflict(true);
                }
                throw Error(result.error || "Address could not be saved.");
            }
            if (result.ownerId !== ownerId) {
                setAddresses([]);
                setDraft(null);
                setReady(false);
                throw Error(
                    "Your signed-in account changed. Reload before continuing.",
                );
            }
            setAddresses(result.addresses);
            setReady(true);
            setDraft(null);
            setMessage("Address book updated.");
        } catch (error) {
            setMessage(
                error instanceof Error
                    ? error.message
                    : "Address could not be saved.",
            );
        } finally {
            busy.current = false;
            setPending(false);
        }
    }
    return (
        <>
            <p role="status">{message}</p>
            {!ready && (
                <p className="notice">
                    Your saved addresses are not currently displayed.{" "}
                    <button
                        className="button navy"
                        onClick={() => window.location.reload()}
                    >
                        Reload addresses
                    </button>
                </p>
            )}
            {ready && (
                <>
                    {!draft && (
                        <button
                            className="button gold"
                            disabled={pending || addresses.length >= 50}
                            onClick={() => {
                                setMessage("");
                                setErrors({});
                                setConflict(false);
                                setDraft({
                                    id: crypto.randomUUID(),
                                    address: {
                                        label: "",
                                        recipient: name,
                                        company: "",
                                        line1: "",
                                        line2: "",
                                        city: "",
                                        region: "",
                                        postalCode: "",
                                        country: "US",
                                        phone: "",
                                        instructions: "",
                                        defaultShipping: addresses.length === 0,
                                        defaultBilling: addresses.length === 0,
                                    },
                                });
                            }}
                        >
                            Add address
                        </button>
                    )}
                    {draft && (
                        <section className="account-card address-editor">
                            <h2>
                                {draft.revision
                                    ? "Edit address"
                                    : "Add an address"}
                            </h2>
                            <form
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void save({
                                        action: draft.revision
                                            ? "update"
                                            : "create",
                                        ownerId,
                                        id: draft.id,
                                        ...(draft.revision
                                            ? { revision: draft.revision }
                                            : {}),
                                        address: draft.address,
                                    });
                                }}
                            >
                                <fieldset disabled={pending}>
                                    <legend>U.S. address details</legend>
                                    <div className="address-fields">
                                        {fields.map(
                                            ([
                                                key,
                                                label,
                                                max,
                                                autoComplete,
                                                required,
                                            ]) => (
                                                <label
                                                    key={key}
                                                    htmlFor={"address-" + key}
                                                >
                                                    {label}
                                                    {required ? " *" : ""}
                                                    <input
                                                        id={"address-" + key}
                                                        type={
                                                            key === "phone"
                                                                ? "tel"
                                                                : "text"
                                                        }
                                                        required={required}
                                                        maxLength={max}
                                                        autoComplete={
                                                            autoComplete
                                                        }
                                                        value={
                                                            draft.address[key]
                                                        }
                                                        aria-invalid={
                                                            !!errors[key]
                                                        }
                                                        aria-describedby={
                                                            errors[key]
                                                                ? "address-error-" +
                                                                  key
                                                                : undefined
                                                        }
                                                        onChange={(event) =>
                                                            setDraft({
                                                                ...draft,
                                                                address: {
                                                                    ...draft.address,
                                                                    [key]: event
                                                                        .target
                                                                        .value,
                                                                },
                                                            })
                                                        }
                                                    />
                                                    {errors[key] && (
                                                        <span
                                                            id={
                                                                "address-error-" +
                                                                key
                                                            }
                                                            className="error"
                                                        >
                                                            {errors[key]}
                                                        </span>
                                                    )}
                                                </label>
                                            ),
                                        )}
                                        <label htmlFor="address-region">
                                            State / territory *
                                            <select
                                                id="address-region"
                                                required
                                                autoComplete="address-level1"
                                                value={draft.address.region}
                                                aria-invalid={!!errors.region}
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        address: {
                                                            ...draft.address,
                                                            region: event.target
                                                                .value,
                                                        },
                                                    })
                                                }
                                            >
                                                <option value="">
                                                    Choose a region
                                                </option>
                                                {usRegions.map((region) => (
                                                    <option
                                                        key={region}
                                                        value={region}
                                                    >
                                                        {region}
                                                    </option>
                                                ))}
                                            </select>
                                            {errors.region && (
                                                <span className="error">
                                                    {errors.region}
                                                </span>
                                            )}
                                        </label>
                                        <label>
                                            Country
                                            <input
                                                value="United States"
                                                readOnly
                                                autoComplete="country-name"
                                            />
                                        </label>
                                    </div>
                                    <label
                                        className="address-instructions"
                                        htmlFor="address-instructions"
                                    >
                                        Delivery instructions (optional)
                                        <textarea
                                            id="address-instructions"
                                            maxLength={500}
                                            value={draft.address.instructions}
                                            onChange={(event) =>
                                                setDraft({
                                                    ...draft,
                                                    address: {
                                                        ...draft.address,
                                                        instructions:
                                                            event.target.value,
                                                    },
                                                })
                                            }
                                        />
                                        {errors.instructions && (
                                            <span className="error">
                                                {errors.instructions}
                                            </span>
                                        )}
                                    </label>
                                    <div className="address-defaults">
                                        <label>
                                            <input
                                                type="checkbox"
                                                checked={
                                                    draft.address
                                                        .defaultShipping
                                                }
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        address: {
                                                            ...draft.address,
                                                            defaultShipping:
                                                                event.target
                                                                    .checked,
                                                        },
                                                    })
                                                }
                                            />
                                            Default shipping address
                                        </label>
                                        <label>
                                            <input
                                                type="checkbox"
                                                checked={
                                                    draft.address.defaultBilling
                                                }
                                                onChange={(event) =>
                                                    setDraft({
                                                        ...draft,
                                                        address: {
                                                            ...draft.address,
                                                            defaultBilling:
                                                                event.target
                                                                    .checked,
                                                        },
                                                    })
                                                }
                                            />
                                            Default billing address
                                        </label>
                                    </div>
                                    <div className="account-actions">
                                        <button
                                            className="button navy"
                                            type="submit"
                                        >
                                            {pending
                                                ? "Saving..."
                                                : "Save address"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setDraft(null);
                                                setMessage("");
                                                setConflict(false);
                                            }}
                                        >
                                            Cancel
                                        </button>
                                        {conflict && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const latest =
                                                        addresses.find(
                                                            (address) =>
                                                                address.id ===
                                                                draft.id,
                                                        );
                                                    setDraft(
                                                        latest
                                                            ? fromSaved(latest)
                                                            : null,
                                                    );
                                                    setErrors({});
                                                    setMessage("");
                                                    setConflict(false);
                                                }}
                                            >
                                                Load latest saved address
                                            </button>
                                        )}
                                    </div>
                                </fieldset>
                            </form>
                        </section>
                    )}
                    {addresses.length === 0 && !draft && (
                        <section className="account-card">
                            <h2>No saved addresses yet</h2>
                            <p>
                                Add an address to keep your shipping and billing
                                details ready.
                            </p>
                        </section>
                    )}
                    <div className="address-grid">
                        {addresses.map((address) => (
                            <section className="account-card" key={address.id}>
                                <h2>{address.label}</h2>
                                <div className="address-badges">
                                    {address.defaultShipping && (
                                        <span>Default shipping</span>
                                    )}
                                    {address.defaultBilling && (
                                        <span>Default billing</span>
                                    )}
                                </div>
                                <address>
                                    {address.recipient}
                                    <br />
                                    {address.company && (
                                        <>
                                            {address.company}
                                            <br />
                                        </>
                                    )}
                                    {address.line1}
                                    <br />
                                    {address.line2 && (
                                        <>
                                            {address.line2}
                                            <br />
                                        </>
                                    )}
                                    {address.city}, {address.region}{" "}
                                    {address.postalCode}
                                    <br />
                                    United States
                                    {address.phone && (
                                        <>
                                            <br />
                                            {address.phone}
                                        </>
                                    )}
                                </address>
                                {address.instructions && (
                                    <p className="address-delivery">
                                        {address.instructions}
                                    </p>
                                )}
                                <div className="account-actions">
                                    <button
                                        className="button navy"
                                        disabled={pending || !!draft}
                                        onClick={() => {
                                            setDraft(fromSaved(address));
                                            setMessage("");
                                            setErrors({});
                                            setConflict(false);
                                        }}
                                    >
                                        Edit
                                    </button>
                                    <button
                                        disabled={pending || !!draft}
                                        onClick={() => {
                                            if (
                                                window.confirm(
                                                    "Remove this saved address?",
                                                )
                                            )
                                                void save({
                                                    action: "delete",
                                                    ownerId,
                                                    id: address.id,
                                                    revision: address.revision,
                                                });
                                        }}
                                    >
                                        Remove
                                    </button>
                                </div>
                            </section>
                        ))}
                    </div>
                </>
            )}
        </>
    );
}
