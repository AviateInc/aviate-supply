"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
    profilePhotoMaxBytes,
    profilePhotoPath,
} from "@/lib/profile-photo-settings";
import ProfileAvatar from "../profile-avatar";

export default function ProfilePhotoForm({
    ownerId,
    initialVersion,
}: {
    ownerId: string;
    initialVersion: string | null;
}) {
    const [version, setVersion] = useState(initialVersion);
    const [file, setFile] = useState<File>();
    const [pending, setPending] = useState(false);
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const input = useRef<HTMLInputElement>(null);
    const hint = useId();

    async function change(nextPhoto?: File) {
        setNotice("");
        setError("");
        if (nextPhoto && nextPhoto.size > profilePhotoMaxBytes) {
            setError("Choose a photo up to 5 MB.");
            return;
        }
        setPending(true);
        try {
            const response = await fetch(profilePhotoPath, {
                method: nextPhoto ? "PUT" : "DELETE",
                headers: { "x-profile-owner": ownerId },
                body: nextPhoto,
            });
            const result =
                response.status === 204 ? null : await response.json();
            if (!response.ok) throw new Error(result?.error);
            setVersion(result?.version ?? null);
            setFile(undefined);
            if (input.current) input.current.value = "";
            setNotice(
                nextPhoto ? "Profile photo saved." : "Profile photo removed.",
            );
        } catch (problem) {
            setError(
                problem instanceof Error && problem.message
                    ? problem.message
                    : "Unable to update your profile photo.",
            );
        } finally {
            setPending(false);
            if (!nextPhoto) requestAnimationFrame(() => input.current?.focus());
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (file && !pending) void change(file);
    }

    return (
        <form
            className="account-photo-form"
            onSubmit={submit}
            aria-busy={pending}
        >
            <div className="account-photo-preview">
                <ProfileAvatar
                    key={version}
                    version={version}
                    size={56}
                    alt="Your profile photo"
                />
            </div>
            <div className="account-photo-fields">
                <label>
                    Profile photo
                    <input
                        ref={input}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        aria-describedby={hint}
                        disabled={pending}
                        onChange={(event) => {
                            setFile(event.target.files?.[0]);
                            setError("");
                            setNotice("");
                        }}
                    />
                </label>
                <p id={hint}>JPEG, PNG, or WebP up to 5 MB.</p>
                <div className="account-photo-actions">
                    <button
                        className="button navy"
                        type="submit"
                        disabled={!file || pending}
                    >
                        Save photo
                    </button>
                    {version && (
                        <button
                            className="button"
                            type="button"
                            disabled={pending}
                            onClick={() => void change()}
                        >
                            Remove photo
                        </button>
                    )}
                </div>
                <p role="status">{pending ? "Updating photo…" : notice}</p>
                {error && (
                    <p role="alert" className="error">
                        {error}
                    </p>
                )}
            </div>
        </form>
    );
}
