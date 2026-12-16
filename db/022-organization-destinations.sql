CREATE TABLE organization_checkout_destinations (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organizations(id),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    address jsonb NOT NULL CHECK (jsonb_typeof(address) = 'object'),
    shipping boolean NOT NULL,
    billing boolean NOT NULL,
    active boolean NOT NULL DEFAULT true,
    CHECK (shipping OR billing)
);

CREATE INDEX organization_checkout_destinations_organization
ON organization_checkout_destinations(organization_id, id);

CREATE TABLE organization_destination_policies (
    organization_id uuid PRIMARY KEY REFERENCES organizations(id),
    required boolean NOT NULL,
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);
