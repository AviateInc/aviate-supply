# Staples cXML offline integration

Run `npx tsx --test tests/staples-test-fulfillment.test.ts` for the PO, confirmation and split-shipment round trip. It applies the real schema to a disposable PostgreSQL test database and passes generated test XML through a mock supplier. The fixtures use fictional credentials and addresses.

`sendStaplesTestPurchaseOrder` is an internal entry point for a platform admin. It reads the placed sandbox order's immutable Staples lines and address snapshots, requires explicit test unit and UNSPSC mappings and both US addresses, and takes an injected transport. An HTTP success with a cXML status of 200 records technical receipt. The stored attempt blocks resubmission of the same PO, including after an ambiguous response or interrupted send. The record stays available for reconciliation. The integration stores the PO payload ID and line mapping without storing the XML, credentials or payment details. [cXML Reference Guide](https://xml.cxml.org/current/cXMLReferenceGuide.pdf)

`receiveStaplesTestOrderConfirmation` takes a cXML `ConfirmationRequest` and the incoming confirmation credential profile. It matches the technically received PO by order ID and original payload ID, checks line numbers, units and quantities, and records confirmed quantities and supplier estimates independently of shipments. The fixture covers the zero-padded values and external declaration in the Staples sample. The parser strips that declaration without loading the DTD. An identical document replays safely, and a changed document that reuses an ID is rejected.

The offline confirmation profile supports new accept confirmations with one acceptance status per line. Separate confirmations can cover different lines. Revisions, repeat confirmations of the same line, rejections and backorders need agreed Staples rules before they can update a PO.

`receiveStaplesTestShipNotice` takes XML and the matching incoming test credential profile. The offline profile accepts one order reference and one tracking number per notice. For a shipment timestamp without a timezone, as in the sample, supply a UTC offset explicitly. The receiver verifies the sender and ordered SKU, unit, line number and quantity, records split packages transactionally, and treats an identical repeat as a replay. A changed document using the same payload, shipment reference or tracking number is rejected. The order owner sees the recorded packages in **Your Orders** under **Staples test shipments**.

The offline entry points have no public HTTP route or configured supplier transport. Before connecting to Staples, confirm the test PO and ASN endpoints or delivery channel, credential profiles, supplier part and unit mappings, pricing, freight, tax, payment, required cXML version and acknowledgment rules. Establish the reconciliation procedure for missing PO responses. Catalog, invoice and carrier delivery updates require separate partner specifications.

## First Staples test PO

1. Verify the received test destination and credentials, then confirm how Staples will send confirmations and ASNs back. Confirm whether email confirmation goes to a designated mailbox or the address on each PO.
2. Obtain one Staples-approved test SKU and its ordering unit, pack, UNSPSC and test price. Verify the Washington ship-to, billing details, taxes, freight and expected PO total against the supplier test profile.
3. Prepare the one-line test PO and review its XML with the approved data. Capture Aviate's PO number, payload ID, and Staples' response when the authorized test submission runs. If the response is uncertain, reconcile with Staples before resending.
4. Have Staples validate its PO mapping. Reconcile the cXML and email confirmations and subsequent split ASNs against the same Aviate PO.

## Reconciliation workspace

Platform administrators can open **Admin → Staples reconciliation** to review recorded test transactions. Search by Aviate PO, cXML payload, confirmation, shipment or tracking reference. The detail shows ordered, confirmed, shipped and remaining quantities, plus the confirmation estimates and shipment details. All timestamps display in Pacific Time.

**Needs review only** shows attempts with uncertain responses, attempts still marked Sending after 15 minutes, and lines whose shipped quantity exceeds the recorded confirmation. Compare the original PO and document references with the supplier’s records before taking action. The workspace is read-only and displays selected fields from the saved records. Partner transport, quarantine, alerts and authorized retry controls remain open under ST-06 and ADM-09.

## Test dispatch outbox

Migration `027` adds a PostgreSQL dispatch record for the Staples portion of each new sandbox checkout, committed with the order, supplier allocation, and cart update. The mock transport can be supplied to the internal `processNextStaplesTestDispatch` entry point by an authorized platform administrator. Administrators can explicitly stage an earlier sandbox order with `stageStaplesTestDispatch`.

- A worker leases one ready job at a time. PostgreSQL prevents competing workers from claiming the same active lease. If a worker stalls, the lease expires after one minute and the next worker checks for a saved PO attempt before dispatch.
- Failures before a PO attempt is saved back off for 30 seconds after the first claim and 60 seconds after the second. A third pre-dispatch failure is recorded as `dead_letter`. An abandoned third claim can be settled after its lease expires.
- A saved PO attempt is the dispatch boundary. An unclear outcome goes to `needs_review` and requires reconciliation. If a technical receipt is subsequently saved, the worker can close the outbox record without another transmission. A `sent` job records technical receipt, with business acceptance still tracked separately.

Run `npm run test:checkout` after building to verify atomic checkout staging and competing workers against disposable PostgreSQL. `npm run check` exercises lease expiry, pre-dispatch retries and uncertain responses. A scheduled worker, partner transport, and staff retry controls remain open.
