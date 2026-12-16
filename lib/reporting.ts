import { z } from "zod";
import { orderTimeZone } from "./account-orders";

export const reportDate = z.iso
    .date()
    .refine((value) => !value.startsWith("0000"));

const pacificDate = new Intl.DateTimeFormat("en-US", {
    timeZone: orderTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

export function pacificDateKey(value: Date) {
    const parts = Object.fromEntries(
        pacificDate
            .formatToParts(value)
            .map(({ type, value }) => [type, value]),
    );
    return `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`;
}

export function csvText(value: string) {
    const neutralized = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value)
        ? "'" + value
        : value;
    return `"${neutralized.replaceAll('"', '""')}"`;
}

export function decimalUsd(cents: string) {
    const amount = BigInt(cents);
    const absolute = amount < 0n ? -amount : amount;
    return `${amount < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function displayUsd(cents: string) {
    const [whole, fraction] = decimalUsd(cents).split(".");
    return `${whole.startsWith("-") ? "-$" : "$"}${BigInt(whole.replace("-", "")).toLocaleString("en-US")}.${fraction}`;
}
