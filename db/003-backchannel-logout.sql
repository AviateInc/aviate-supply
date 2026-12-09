CREATE TABLE auth_logout_events (
    issuer text NOT NULL,
    jti text NOT NULL,
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (issuer, jti)
);
CREATE INDEX auth_logout_events_expiry ON auth_logout_events(expires_at);
CREATE INDEX auth_sessions_provider_sid ON auth_sessions(oidc_sid) WHERE oidc_sid IS NOT NULL;
