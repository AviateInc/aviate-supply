import { organizationMembershipRequest } from "@/lib/organization-api";

export function POST(request: Request) {
    return organizationMembershipRequest(request, false);
}
