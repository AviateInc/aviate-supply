"use client";

import Image from "next/image";
import { UserRound } from "lucide-react";
import { useState } from "react";
import { profilePhotoPath } from "@/lib/profile-photo-settings";

export default function ProfileAvatar({
    version,
    size,
    alt = "",
}: {
    version: string | null;
    size: number;
    alt?: string;
}) {
    const [failed, setFailed] = useState(false);
    return version && !failed ? (
        <Image
            className="profile-avatar"
            src={`${profilePhotoPath}?v=${encodeURIComponent(version)}`}
            width={size}
            height={size}
            alt={alt}
            unoptimized
            onError={() => setFailed(true)}
        />
    ) : (
        <UserRound size={size} aria-hidden="true" />
    );
}
