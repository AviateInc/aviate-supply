"use client";

import Link from "next/link";
import { UserRound } from "lucide-react";

export default function AccountLink() {
    return (
        <Link
            className="account-link"
            href="/account"
            aria-label="Your account and sign in"
        >
            <UserRound size={21} aria-hidden="true" />
            <span>Account</span>
        </Link>
    );
}
