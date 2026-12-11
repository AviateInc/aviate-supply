import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied } from "@/lib/auth/permissions";
import {
    listAddresses,
    changeAddress,
    AddressConflict,
    AddressNotFound,
} from "@/lib/addresses";
import { punchoutSession } from "@/lib/punchout";
import { readBody, sameOrigin } from "@/lib/http";

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
    if (error instanceof AccessDenied)
        return Response.json(
            { error: "Sign in again to access your addresses." },
            { status: 403, headers },
        );
    if (error instanceof ZodError) {
        const fields: Record<string, string> = {};

        for (const issue of error.issues) {
            const key =
                issue.path[0] === "address"
                    ? String(issue.path[1])
                    : String(issue.path[0]);
            fields[key] ??= issue.message;
        }

        return Response.json(
            { error: "Check the highlighted address fields.", fields },
            { status: 400, headers },
        );
    }

    if (error instanceof AddressConflict)
        return Response.json(
            { error: error.message },
            { status: 409, headers },
        );
    if (error instanceof AddressNotFound)
        return Response.json(
            { error: error.message },
            { status: 404, headers },
        );

    return Response.json(
        {
            error: "Addresses are temporarily unavailable. Refresh to check the latest saved addresses.",
        },
        { status: 503, headers },
    );
}

export async function GET() {
    try {
        if (await punchoutSession())
            return Response.json(
                {
                    error: "Your purchasing session uses its own delivery details.",
                },
                { status: 409, headers },
            );
        const session = await currentAccount();

        if (!session)
            return Response.json(
                { error: "Sign in to view your addresses." },
                { status: 401, headers },
            );
        return Response.json(await listAddresses(session), { headers });
    } catch (error) {
        return failure(error);
    }
}

export async function POST(request: Request) {
    if (!sameOrigin(request))
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );

    try {
        if (await punchoutSession())
            return Response.json(
                {
                    error: "Your purchasing session uses its own delivery details.",
                },
                { status: 409, headers },
            );
        const session = await currentAccount();

        if (!session)
            return Response.json(
                { error: "Sign in to save your addresses." },
                { status: 401, headers },
            );
        if (
            !request.headers.get("content-type")?.startsWith("application/json")
        )
            return Response.json(
                { error: "Expected JSON." },
                { status: 415, headers },
            );

        let input;

        try {
            input = JSON.parse(await readBody(request, 8000));
        } catch {
            return Response.json(
                { error: "Invalid or oversized address." },
                { status: 400, headers },
            );
        }

        await changeAddress(session, input);
        return Response.json(await listAddresses(session), { headers });
    } catch (error) {
        return failure(error);
    }
}
