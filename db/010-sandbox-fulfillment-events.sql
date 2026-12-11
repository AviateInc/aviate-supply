CREATE TABLE sandbox_fulfillment_events (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id uuid NOT NULL,
    supplier text NOT NULL,
    event_id uuid NOT NULL,
    request_hash text NOT NULL,
    actor_id uuid NOT NULL REFERENCES app_users(id),
    status text NOT NULL CHECK (status IN ('acknowledged', 'rejected', 'shipped', 'delivered')),
    reason text,
    carrier text,
    tracking_number text,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (order_id, supplier) REFERENCES sandbox_fulfillment_jobs(order_id, supplier),
    UNIQUE (order_id, supplier, event_id),
    UNIQUE (order_id, supplier, status),
    CHECK ((status = 'rejected') = (reason IS NOT NULL)),
    CHECK ((status IN ('shipped', 'delivered')) = (carrier IS NOT NULL)
       AND (carrier IS NULL) = (tracking_number IS NULL))
);
