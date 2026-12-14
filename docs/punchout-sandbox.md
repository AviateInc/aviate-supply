# cXML sandbox

Disabled by default. For controlled partner testing only; no live POs or supplier orders are accepted.

## Enable

1. Start and migrate PostgreSQL.
2. Use a trusted HTTPS `APP_ORIGIN`; session cookies are Secure and HttpOnly.
3. Keep `CATALOG_MODE=demo`; set `PUNCHOUT_SANDBOX_ENABLED=true`.
4. Supply `PUNCHOUT_BUYERS_JSON` through environment/secrets management. Example structure (replace every example identifier and secret):

```json
[
    {
        "id": "example-test-account",
        "name": "Example buyer sandbox",
        "fromDomain": "NetworkID",
        "fromIdentity": "buyer-example",
        "senderDomain": "NetworkID",
        "senderIdentity": "hub-example",
        "secret": "replace-with-at-least-24-random-characters",
        "toDomain": "NetworkID",
        "toIdentity": "aviate-example",
        "returnUrls": ["https://buyer.example/punchout/return"]
    }
]
```

Compose intentionally leaves punchout disabled; configure the sandbox variables explicitly in an override when using containers. Never put real credentials in tracked files.

## Routes

- `POST /api/punchout/setup`: raw XML, bounded at 256 KB. Requires `<Request deploymentMode="test">`, `operation="create"`, exact From/Sender/To credentials and configured SharedSecret. The response carries a one-time launch URL. Replay of the same buyer/payloadID is rejected by PostgreSQL uniqueness.
- `GET /api/punchout/launch?token=…`: consumes the launch URL once, sets a 30-minute scoped session cookie and redirects to the catalog. Tokens are hashed at rest. Do not log query strings for this path.
- `GET /api/punchout/session`: returns display context and a non-secret cart namespace, never credentials or return URL.
- `POST /api/punchout/return`: same-origin JSON `{ "items": [{ "id": "safety-glasses", "quantity": 2 }] }`. Server prices the cart and emits XML plus the preapproved return URL. The browser submits an HTML form using `cXML-urlencoded`.
- `POST /api/purchase-orders`: deliberately returns HTTP/cXML 501. Acceptance is not configured.

## Run the local load test

With Docker and OpenSSL available, run `npm run build` followed by `npm run test:punchout-load`. The script uses `openssl` on `PATH` by default. Set `OPENSSL_BIN` to its executable path if needed, such as `C:\Program Files\Git\usr\bin\openssl.exe` with Git for Windows.

The benchmark creates disposable PostgreSQL and HTTPS fixtures with two mock buyers. It measures setup, one-time launch, session lookup, server-priced cart return, and a form post back to the mock buyer. It also checks that duplicate setup and launch requests are rejected and that a punchout session cannot use checkout. It runs in demo mode with the existing synthetic storefront catalog.

## Limits before partner certification

Only create operations and test messages are supported. Product SKUs, classifications, units and prices are demonstration data. cXML is checked for well-formedness, explicit credentials and necessary fields; full DTD/schema and partner-profile validation are not implemented. Sample classifications are placeholders. No shipping/billing mapping or extrinsics, tax/freight pricing, edit/inspect, buyer-specific catalogs or contract pricing. Rate limiting and operational expiry purge remain deployment work. Browser-post retry is allowed until expiry; agreeing duplicate-requisition behavior is part of buyer certification. Do not enable this as a live production catalog.
