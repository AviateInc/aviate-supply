CREATE INDEX orders_sandbox_reporting_date
ON orders (created_at DESC, id DESC) WHERE is_sandbox AND currency = 'USD';

CREATE TABLE finance_export_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES app_users(id),
    report text NOT NULL CHECK (report IN ('orders', 'products')),
    filters jsonb NOT NULL CHECK (jsonb_typeof(filters) = 'object'),
    row_count integer NOT NULL CHECK (row_count >= 0),
    created_at timestamptz NOT NULL DEFAULT now()
);
