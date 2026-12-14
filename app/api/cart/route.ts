import { ZodError } from "zod";
import { currentAccount } from "@/lib/auth/session";
import { AccessDenied } from "@/lib/auth/permissions";
import {
    resolveOrganizationPricing,
    type OrganizationPricing,
} from "@/lib/organization-pricing";
import { punchoutSession } from "@/lib/punchout";
import { cartProducts } from "@/lib/catalog";
import {
    readSavedCart,
    changeSavedCart,
    savedCartCommand,
    CartConflict,
    type SavedCart,
} from "@/lib/saved-cart";
import { readBody, sameOrigin } from "@/lib/http";

const headers = { "Cache-Control": "no-store" };

async function present(cart: SavedCart, pricing: OrganizationPricing | null) {
    const products = await cartProducts(
        cart.items.map((line) => line.id),
        pricing,
    );
    const unavailable = cart.items
        .filter((line) => !products.some((product) => product.id === line.id))
        .map((line) => line.id);
    const subtotalCents = unavailable.length
        ? null
        : cart.items.reduce(
              (sum, line) =>
                  sum +
                  Math.round(
                      products.find((product) => product.id === line.id)!
                          .price * 100,
                  ) *
                      line.quantity,
              0,
          );
    return {
        ...cart,
        mode: process.env.CATALOG_MODE === "live" ? "live" : "demo",
        products,
        unavailable,
        subtotalCents,
    };
}

function failure(error: unknown) {
    if (error instanceof AccessDenied) {
        return Response.json(
            { error: "Sign in again to access your cart." },
            { status: 403, headers },
        );
    }

    if (error instanceof ZodError) {
        return Response.json(
            {
                error: "Use up to 100 distinct items with quantities from 1 to 999.",
            },
            { status: 400, headers },
        );
    }

    if (error instanceof CartConflict) {
        return Response.json(
            { error: error.message },
            { status: 409, headers },
        );
    }

    return Response.json(
        {
            error: "Your account cart is temporarily unavailable. Refresh to check the latest saved items.",
        },
        { status: 503, headers },
    );
}

export async function GET(request: Request) {
    try {
        if (await punchoutSession()) {
            return Response.json(
                {
                    error: "Punchout carts are kept separate from account carts.",
                },
                { status: 409, headers },
            );
        }

        const session = await currentAccount();
        if (!session) {
            return Response.json(
                { authenticated: false },
                { status: 401, headers },
            );
        }
        const { scope } = resolveOrganizationPricing(
            session,
            new URL(request.url).searchParams.get("organization"),
        );

        return Response.json(
            await present(
                await readSavedCart(
                    session,
                    process.env.CATALOG_MODE === "live" ? "live" : "demo",
                ),
                scope,
            ),
            { headers },
        );
    } catch (error) {
        return failure(error);
    }
}

export async function POST(request: Request) {
    if (!sameOrigin(request)) {
        return Response.json(
            { error: "Unapproved request origin" },
            { status: 403, headers },
        );
    }

    try {
        if (await punchoutSession())
            return Response.json(
                {
                    error: "Punchout carts are kept separate from account carts.",
                },
                { status: 409, headers },
            );
        const session = await currentAccount();

        if (!session)
            return Response.json(
                { error: "Sign in to save your cart." },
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
            input = JSON.parse(await readBody(request, 32000));
        } catch {
            return Response.json(
                { error: "Invalid or oversized cart." },
                { status: 400, headers },
            );
        }

        const command = savedCartCommand.parse(input);
        const { scope } = resolveOrganizationPricing(
            session,
            new URL(request.url).searchParams.get("organization"),
        );
        const products = await cartProducts(
            command.items.map((line) => line.id),
            scope,
        );
        const cart = await changeSavedCart(
            session,
            process.env.CATALOG_MODE === "live" ? "live" : "demo",
            command,
            products,
        );
        return Response.json(await present(cart, scope), { headers });
    } catch (error) {
        return failure(error);
    }
}
