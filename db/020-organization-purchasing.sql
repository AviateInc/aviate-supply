CREATE TABLE organization_purchasing_dimensions (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organizations(id),
    kind text NOT NULL CHECK (kind IN ('department', 'location', 'cost-center')),
    code text NOT NULL,
    name text NOT NULL,
    active boolean NOT NULL DEFAULT true,
    UNIQUE (organization_id, kind, code)
);

CREATE TABLE organization_purchasing_policies (
    organization_id uuid PRIMARY KEY REFERENCES organizations(id),
    limit_cents bigint NOT NULL CHECK (limit_cents > 0),
    approver_id uuid NOT NULL REFERENCES app_users(id),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE organization_requisitions (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organizations(id),
    submitted_by uuid NOT NULL REFERENCES app_users(id),
    approver_id uuid NOT NULL REFERENCES app_users(id),
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    catalog_mode text NOT NULL CHECK (catalog_mode IN ('demo', 'live')),
    previous_id uuid UNIQUE REFERENCES organization_requisitions(id),
    version integer NOT NULL CHECK (version > 0),
    title text NOT NULL,
    note text NOT NULL,
    request_hash text NOT NULL,
    price_hash text NOT NULL,
    lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
    dimensions jsonb NOT NULL CHECK (jsonb_typeof(dimensions) = 'array'),
    subtotal_cents bigint NOT NULL CHECK (subtotal_cents >= 0),
    policy_limit_cents bigint NOT NULL CHECK (policy_limit_cents > 0),
    CHECK (submitted_by <> approver_id)
);

CREATE INDEX organization_requisitions_recent ON organization_requisitions(organization_id, submitted_at DESC, id DESC);
CREATE INDEX organization_requisitions_checkout
ON organization_requisitions(organization_id, submitted_by, catalog_mode, price_hash, submitted_at DESC);

CREATE TABLE organization_requisition_events (
    id uuid PRIMARY KEY,
    sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    requisition_id uuid NOT NULL REFERENCES organization_requisitions(id),
    actor_id uuid NOT NULL REFERENCES app_users(id),
    action text NOT NULL CHECK (action IN ('rerouted', 'approved', 'rejected')),
    approver_id uuid REFERENCES app_users(id),
    note text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((action = 'rerouted') = (approver_id IS NOT NULL))
);

CREATE INDEX organization_requisition_events_history ON organization_requisition_events(requisition_id, sequence);
CREATE UNIQUE INDEX organization_requisitions_one_decision ON organization_requisition_events(requisition_id)
WHERE action IN ('approved', 'rejected');

CREATE FUNCTION prevent_requisition_history_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Submitted requisition history is immutable';
END;
$$;

CREATE TRIGGER organization_requisitions_immutable
BEFORE UPDATE OR DELETE ON organization_requisitions
FOR EACH ROW EXECUTE FUNCTION prevent_requisition_history_changes();

CREATE TRIGGER organization_requisition_events_immutable
BEFORE UPDATE OR DELETE ON organization_requisition_events
FOR EACH ROW EXECUTE FUNCTION prevent_requisition_history_changes();

CREATE TABLE organization_requisition_orders (
    requisition_id uuid PRIMARY KEY REFERENCES organization_requisitions(id),
    order_id uuid NOT NULL UNIQUE REFERENCES orders(id)
);

CREATE INDEX orders_organization_sandbox ON orders(organization_id, created_at DESC) WHERE is_sandbox;
