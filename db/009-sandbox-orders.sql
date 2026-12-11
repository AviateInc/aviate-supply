ALTER TABLE orders ADD COLUMN is_sandbox boolean NOT NULL DEFAULT false;

CREATE TABLE sandbox_order_details (
    order_id uuid PRIMARY KEY REFERENCES orders(id),
    user_id uuid NOT NULL REFERENCES app_users(id),
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    shipping_snapshot jsonb NOT NULL,
    UNIQUE(user_id, request_id)
);

CREATE TABLE sandbox_fulfillment_jobs (
    order_id uuid NOT NULL REFERENCES sandbox_order_details(order_id),
    supplier text NOT NULL CHECK (supplier IN ('Grainger', 'Staples')),
    queued_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (order_id, supplier)
);
