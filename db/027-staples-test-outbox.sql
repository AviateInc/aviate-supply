CREATE TABLE staples_test_dispatch_jobs (
    order_id uuid PRIMARY KEY,
    supplier text NOT NULL DEFAULT 'Staples' CHECK (supplier = 'Staples'),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'running', 'sent', 'needs_review', 'dead_letter')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at timestamptz NOT NULL DEFAULT now(),
    lease_token uuid,
    lease_until timestamptz,
    last_failure text CHECK (last_failure IN ('pre_dispatch_failure', 'po_outcome_unknown')),
    FOREIGN KEY (order_id, supplier) REFERENCES sandbox_fulfillment_jobs(order_id, supplier),
    CHECK ((status = 'running' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
        OR (status <> 'running' AND lease_token IS NULL AND lease_until IS NULL))
);

CREATE INDEX staples_dispatch_pending ON staples_test_dispatch_jobs(available_at, order_id)
    WHERE status = 'pending';
CREATE INDEX staples_dispatch_running ON staples_test_dispatch_jobs(lease_until, order_id)
    WHERE status = 'running';
