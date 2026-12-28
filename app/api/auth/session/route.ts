import { currentAccount } from "@/lib/auth/session";
import { authConfigured } from "@/lib/auth/settings";
import { profilePhotoVersion } from "@/lib/profile-photo";

export async function GET() {
    try {
        const session = await currentAccount();
        return Response.json(
            {
                configured: authConfigured(),
                authenticated: !!session,
                user: session
                    ? {
                          name: session.user.name,
                          photoVersion: await profilePhotoVersion(
                              session.user.id,
                          ),
                      }
                    : null,
            },
            { headers: { "Cache-Control": "no-store" } },
        );
    } catch {
        return Response.json(
            {
                authenticated: false,
                error: "Account access temporarily unavailable",
            },
            { status: 503, headers: { "Cache-Control": "no-store" } },
        );
    }
}
