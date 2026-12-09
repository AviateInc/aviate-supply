CREATE TABLE organization_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id),
    issuer text NOT NULL,
    email text NOT NULL,
    role text NOT NULL CHECK (role IN ('buyer','approver','organization-admin')),
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    created_by uuid NOT NULL REFERENCES app_users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
    accepted_by uuid REFERENCES app_users(id),
    accepted_at timestamptz,
    revoked_at timestamptz,
    CHECK ((accepted_by IS NULL) = (accepted_at IS NULL)),
    CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX organization_invitations_directory ON organization_invitations (organization_id, created_at DESC);
CREATE TABLE organization_invitation_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invitation_id uuid NOT NULL REFERENCES organization_invitations(id),
    actor_user_id uuid NOT NULL REFERENCES app_users(id),
    action text NOT NULL CHECK (action IN ('created','accepted','revoked')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_invitation_event_history ON organization_invitation_events (invitation_id, id DESC);
