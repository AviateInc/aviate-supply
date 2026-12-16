"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { PurchaseCommand } from "@/lib/organization-purchasing-input";

type Action = "policy" | "dimension" | "submit" | "decide" | "reroute";

export default function PurchaseForm({
    action,
    organizationId,
    children,
}: {
    action: Action;
    organizationId: string;
    children: ReactNode;
}) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const attempt = useRef<{ key: string; id: string } | null>(null);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const fields = new FormData(
            form,
            (event.nativeEvent as SubmitEvent).submitter,
        );
        const text = (name: string) => String(fields.get(name) ?? "");
        const number = (name: string) => Number(text(name));
        const key = JSON.stringify([...fields.entries()]);
        if (attempt.current?.key !== key)
            attempt.current = { key, id: crypto.randomUUID() };
        const id = attempt.current.id;
        const note = text("note");
        const requisitionId = text("requisitionId");
        let command: PurchaseCommand;
        switch (action) {
            case "policy":
                command = {
                    action,
                    revision: number("revision"),
                    approverId: text("approverId"),
                    limitCents: Math.round(number("limit") * 100),
                };
                break;
            case "dimension":
                command = {
                    action,
                    id: text("id") || id,
                    kind: text("kind") as
                        "department" | "location" | "cost-center",
                    code: text("code"),
                    name: text("name"),
                    active: text("active") === "on",
                };
                break;
            case "submit":
                command = {
                    action,
                    id,
                    previousId: text("previousId") || undefined,
                    title: text("title"),
                    note,
                    priceHash: text("priceHash"),
                    revision: number("revision"),
                    policyRevision: number("policyRevision"),
                    dimensions: fields
                        .getAll("dimension")
                        .map(String)
                        .filter(Boolean),
                };
                break;
            case "decide":
                command = {
                    action:
                        text("decision") === "reject" ? "reject" : "approve",
                    id,
                    requisitionId,
                    note,
                };
                break;
            case "reroute":
                command = {
                    action,
                    id,
                    requisitionId,
                    approverId: text("approverId"),
                    note,
                };
                break;
        }
        setPending(true);
        setMessage("");
        setError("");
        try {
            const response = await fetch(
                `/api/organizations/${organizationId}/purchasing`,
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(command),
                },
            );
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.error || "Unable to save your changes.");
            if (data.requisitionId) {
                router.replace(
                    `/account/organizations/${organizationId}/purchasing?request=${data.requisitionId}#requisition`,
                );
            } else if (action === "dimension" && !text("id")) {
                form.reset();
            }
            attempt.current = null;
            router.refresh();
            setMessage(
                action === "submit" ? "Requisition submitted." : "Saved.",
            );
        } catch (problem) {
            setError(
                problem instanceof Error
                    ? problem.message
                    : "Unable to save your changes.",
            );
        } finally {
            setPending(false);
        }
    }

    return (
        <form className="shopping-form" onSubmit={submit}>
            <fieldset disabled={pending} className="purchasing-fields">
                {children}
            </fieldset>
            <div role="status">{pending ? "Saving…" : message}</div>
            {error && (
                <p className="error" role="alert">
                    {error}
                </p>
            )}
        </form>
    );
}
