import { z } from "zod";
import { AccessDenied } from "@/lib/auth/permissions";
import { currentAccount } from "@/lib/auth/session";
import { readBodyBytes, RequestBodyTooLarge, sameOrigin } from "@/lib/http";
import {
    InvalidProfilePhoto,
    readProfilePhoto,
    removeProfilePhoto,
    saveProfilePhoto,
} from "@/lib/profile-photo";
import { profilePhotoMaxBytes } from "@/lib/profile-photo-settings";

const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
};
const fail = (error: string, status: number) =>
    Response.json({ error }, { headers, status });
const unavailable = () =>
    fail("Profile photos are temporarily unavailable.", 503);

export async function GET(request: Request) {
    try {
        const session = await currentAccount();
        if (!session) return fail("Sign in to view your profile photo.", 401);
        const version = z
            .uuid()
            .safeParse(new URL(request.url).searchParams.get("v"));
        const image = version.success
            ? await readProfilePhoto(session.user.id, version.data)
            : null;
        if (!image) return fail("Profile photo unavailable.", 404);
        return new Response(new Uint8Array(image), {
            headers: { ...headers, "Content-Type": "image/webp" },
        });
    } catch {
        return unavailable();
    }
}

async function changePhoto(request: Request, upload: boolean) {
    if (!sameOrigin(request)) return fail("Unapproved request origin.", 403);
    try {
        const session = await currentAccount();
        if (!session) return fail("Sign in to change your profile photo.", 401);
        if (request.headers.get("x-profile-owner") !== session.user.id)
            return fail("Your account changed. Reload and try again.", 409);
        if (upload) {
            if (!request.body) return fail("Choose a photo to upload.", 400);
            const original = await readBodyBytes(request, profilePhotoMaxBytes);
            return Response.json(
                { version: await saveProfilePhoto(session.user.id, original) },
                { headers },
            );
        }
        await removeProfilePhoto(session.user.id);
        return new Response(null, { headers, status: 204 });
    } catch (error) {
        if (error instanceof RequestBodyTooLarge)
            return fail("Choose a photo up to 5 MB.", 413);
        if (error instanceof InvalidProfilePhoto)
            return fail(error.message, 415);
        if (error instanceof AccessDenied)
            return fail(
                "Profile photos are unavailable for this account.",
                403,
            );
        return unavailable();
    }
}

export function PUT(request: Request) {
    return changePhoto(request, true);
}

export function DELETE(request: Request) {
    return changePhoto(request, false);
}
