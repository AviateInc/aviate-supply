CREATE TABLE account_contact_preferences (
    user_id uuid PRIMARY KEY REFERENCES app_users(id),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    order_email boolean NOT NULL DEFAULT false,
    shipment_email boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now()
);
