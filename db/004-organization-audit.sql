CREATE TABLE organization_audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organizations(id),
    actor_user_id uuid NOT NULL REFERENCES app_users(id),
    target_user_id uuid NOT NULL REFERENCES app_users(id),
    action text NOT NULL CHECK (action IN ('organization-created','role-granted','role-revoked')),
    role text NOT NULL CHECK (role IN ('buyer','approver','organization-admin')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_audit_history ON organization_audit_events (organization_id, id DESC);
