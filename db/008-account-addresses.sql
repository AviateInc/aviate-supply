CREATE TABLE account_addresses (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES app_users(id),
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    label text NOT NULL,
    recipient text NOT NULL,
    company text NOT NULL DEFAULT '',
    line1 text NOT NULL,
    line2 text NOT NULL DEFAULT '',
    city text NOT NULL,
    region text NOT NULL CHECK (length(region)=2),
    postal_code text NOT NULL CHECK (postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
    country text NOT NULL CHECK (country='US'),
    phone text NOT NULL DEFAULT '',
    instructions text NOT NULL DEFAULT '',
    default_shipping boolean NOT NULL DEFAULT false,
    default_billing boolean NOT NULL DEFAULT false,
    create_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_addresses_owner ON account_addresses(user_id,updated_at DESC);
CREATE UNIQUE INDEX account_addresses_shipping ON account_addresses(user_id) WHERE default_shipping;
CREATE UNIQUE INDEX account_addresses_billing ON account_addresses(user_id) WHERE default_billing;
CREATE TABLE account_address_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES app_users(id),
    address_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('created','updated','deleted','defaults-changed')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_address_events_owner ON account_address_events(user_id,created_at DESC);
