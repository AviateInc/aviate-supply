import { organizationInvitationRequest } from "@/lib/organization-api";

export function POST(request: Request) {
    return organizationInvitationRequest(request, false);
}
