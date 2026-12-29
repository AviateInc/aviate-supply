"use client";

import Image from "next/image";
import { useState } from "react";
import { ImageOff } from "lucide-react";

export default function PreviewImage({
    url,
    name,
}: {
    url: string | null;
    name: string;
}) {
    const [failed, setFailed] = useState(false);
    return (
        <div className="staples-preview-image">
            {url && !failed ? (
                <Image
                    className="supplier-product-image"
                    src={url}
                    alt={name}
                    width={320}
                    height={240}
                    unoptimized
                    referrerPolicy="no-referrer"
                    onError={() => setFailed(true)}
                />
            ) : (
                <span>
                    <ImageOff size={22} aria-hidden="true" /> Image unavailable
                </span>
            )}
        </div>
    );
}
