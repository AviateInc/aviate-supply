"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { usRegions } from "@/lib/address-fields";
import type { OrganizationDestination } from "@/lib/organization-destination-input";

const fields = [
    ["label", "Address label", 80, "", true],
    ["recipient", "Recipient", 120, "name", true],
    ["company", "Company", 120, "organization", false],
    ["line1", "Address line 1", 200, "address-line1", true],
    ["line2", "Address line 2", 200, "address-line2", false],
    ["city", "City", 100, "address-level2", true],
    ["postalCode", "ZIP code", 10, "postal-code", true],
    ["phone", "Delivery phone", 30, "tel", false],
] as const;

export default function DestinationForm({
    organization,
    destination,
    policy,
}: {
    organization: string;
    destination?: OrganizationDestination;
    policy?: { required: boolean; revision: number };
}) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const draftId = useRef<string | null>(null);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        const text = (name: string) => String(values.get(name) ?? "");
        const input = policy
            ? {
                  action: "policy",
                  revision: policy.revision,
                  required: values.has("required"),
              }
            : {
                  action: "save",
                  id:
                      destination?.id ??
                      (draftId.current ??= crypto.randomUUID()),
                  revision: destination?.revision ?? 0,
                  shipping: values.has("shipping"),
                  billing: values.has("billing"),
                  active: values.has("active"),
                  address: {
                      ...Object.fromEntries(
                          fields.map(([name]) => [name, text(name)]),
                      ),
                      country: "US",
                      region: text("region"),
                      instructions: text("instructions"),
                  },
              };
        setPending(true);
        setError("");
        setMessage("");
        try {
            const response = await fetch(
                `/api/organizations/${organization}/destinations`,
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(input),
                },
            );
            const result = await response.json();
            if (!response.ok) throw Error(result.error);
            if (!destination && !policy) {
                draftId.current = null;
                form.reset();
            }
            setMessage(
                policy ? "Destination policy saved." : "Destination saved.",
            );
            router.refresh();
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Unable to save this change.",
            );
        } finally {
            setPending(false);
        }
    }

    return (
        <form className="shopping-form" onSubmit={submit}>
            <fieldset disabled={pending} className="purchasing-fields">
                {policy ? (
                    <label className="purchase-checkbox">
                        <input
                            type="checkbox"
                            name="required"
                            defaultChecked={policy.required}
                        />{" "}
                        Require approved destinations at checkout
                    </label>
                ) : (
                    <>
                        <div className="address-fields">
                            {fields.map(
                                ([
                                    name,
                                    label,
                                    maxLength,
                                    autoComplete,
                                    required,
                                ]) => (
                                    <label key={name}>
                                        {label}
                                        <input
                                            name={name}
                                            defaultValue={
                                                destination?.address[name]
                                            }
                                            required={required}
                                            maxLength={maxLength}
                                            autoComplete={
                                                autoComplete || undefined
                                            }
                                            type={
                                                name === "phone"
                                                    ? "tel"
                                                    : "text"
                                            }
                                        />
                                    </label>
                                ),
                            )}
                            <label>
                                State or territory{" "}
                                <select
                                    name="region"
                                    required
                                    defaultValue={
                                        destination?.address.region ?? ""
                                    }
                                >
                                    <option value="" disabled>
                                        Select state or territory
                                    </option>
                                    {usRegions.map((region) => (
                                        <option key={region} value={region}>
                                            {region}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        <label>
                            Delivery instructions{" "}
                            <textarea
                                name="instructions"
                                rows={3}
                                maxLength={500}
                                defaultValue={destination?.address.instructions}
                            />
                        </label>
                        <label className="purchase-checkbox">
                            <input
                                type="checkbox"
                                name="shipping"
                                defaultChecked={destination?.shipping ?? true}
                            />{" "}
                            Allow shipping
                        </label>
                        <label className="purchase-checkbox">
                            <input
                                type="checkbox"
                                name="billing"
                                defaultChecked={destination?.billing ?? true}
                            />{" "}
                            Allow billing
                        </label>
                        <label className="purchase-checkbox">
                            <input
                                type="checkbox"
                                name="active"
                                defaultChecked={destination?.active ?? true}
                            />{" "}
                            Active
                        </label>
                    </>
                )}
                <button className="button navy">
                    {policy
                        ? "Save destination policy"
                        : destination
                          ? "Save destination"
                          : "Add destination"}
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
