import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import { equalSecret, escapeXml } from "./cxml";

const text = z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[^\p{Cc}]+$/u);
const credential = z.object({ "@_domain": text, Identity: text });
const header = z.object({
    From: z.object({ Credential: credential }),
    To: z.object({ Credential: credential }),
    Sender: z.object({ Credential: credential.extend({ SharedSecret: text }) }),
});
const newTestRequest = { "@_deploymentMode": z.literal("test").optional() };
const testTimestamp = z.iso.datetime({ offset: true });
const confirmationNumber = z
    .string()
    .regex(/^\d{1,12}$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(999_999_999));
const confirmation = z.object({
    cXML: z.object({
        "@_payloadID": text,
        Header: header,
        Request: z.object({
            ...newTestRequest,
            ConfirmationRequest: z.object({
                ConfirmationHeader: z.object({
                    "@_confirmID": text,
                    "@_operation": z.literal("new"),
                    "@_type": z.literal("accept"),
                    "@_noticeDate": testTimestamp,
                }),
                OrderReference: z.object({
                    "@_orderID": z.uuid(),
                    DocumentReference: z.object({ "@_payloadID": z.uuid() }),
                }),
                ConfirmationItem: z
                    .array(
                        z.object({
                            "@_lineNumber": confirmationNumber,
                            "@_quantity": confirmationNumber,
                            UnitOfMeasure: text,
                            ConfirmationStatus: z.object({
                                "@_type": z.literal("accept"),
                                "@_quantity": confirmationNumber,
                                "@_shipmentDate": testTimestamp.optional(),
                                "@_deliveryDate": testTimestamp.optional(),
                            }),
                        }),
                    )
                    .min(1)
                    .max(100),
            }),
        }),
    }),
});
const item = z.object({
    "@_lineNumber": z
        .string()
        .regex(/^[1-9]\d{0,8}$/)
        .transform(Number),
    "@_quantity": z
        .string()
        .regex(/^[1-9]\d{0,8}$/)
        .transform(Number),
    ItemID: z.object({ SupplierPartID: text }),
    ShipNoticeItemDetail: z.object({ UnitOfMeasure: text }),
});
const request = z.object({
    cXML: z.object({
        "@_payloadID": text,
        Header: header,
        Request: z.object({
            ...newTestRequest,
            ShipNoticeRequest: z.object({
                ShipNoticeHeader: z.object({
                    "@_operation": z.literal("new").optional(),
                    "@_shipmentID": text,
                    "@_shipmentDate": z.iso.datetime({
                        local: true,
                        offset: true,
                    }),
                }),
                ShipControl: z.object({
                    CarrierIdentifier: text.or(z.object({ "#text": text })),
                    ShipmentIdentifier: text,
                }),
                ShipNoticePortion: z.object({
                    OrderReference: z.object({ "@_orderID": z.uuid() }),
                    ShipNoticeItem: z.array(item).min(1).max(100),
                }),
            }),
        }),
    }),
});

type Identity = { domain: string; identity: string };
export type StaplesTestCredentials = {
    from: Identity;
    to: Identity;
    sender: Identity;
    secret: string;
};

export type StaplesTestLine = {
    id: string;
    sku: string;
    description: string;
    uom: string;
    quantity: number;
    unitCents: number;
    unspsc: string;
};

const address = z.object({
    recipient: text,
    company: text.or(z.literal("")).nullish(),
    line1: text,
    line2: text.or(z.literal("")).nullish(),
    city: text,
    region: text,
    postalCode: text,
    country: z.literal("US"),
});

function readXml(xml: string): unknown {
    if (
        Buffer.byteLength(xml) > 256_000 ||
        /<!(?:DOCTYPE|ENTITY)\b/i.test(xml) ||
        XMLValidator.validate(xml) !== true
    ) {
        throw new Error("Invalid Staples test XML");
    }
    return new XMLParser({
        ignoreAttributes: false,
        parseTagValue: false,
        parseAttributeValue: false,
        isArray: (name) =>
            name === "ShipNoticeItem" || name === "ConfirmationItem",
    }).parse(xml);
}

const x = escapeXml;

function xmlCredential(identity: Identity, secret?: string) {
    return `<Credential domain="${x(identity.domain)}"><Identity>${x(identity.identity)}</Identity>${secret === undefined ? "" : `<SharedSecret>${x(secret)}</SharedSecret>`}</Credential>`;
}

function xmlAddress(input: unknown) {
    const parsed = address.safeParse(input);
    if (!parsed.success) throw new Error("Missing or unsupported test address");
    const a = parsed.data;
    return `<Address isoCountryCode="${a.country}"><Name xml:lang="en-US">${x(a.company || a.recipient)}</Name><PostalAddress><DeliverTo>${x(a.recipient)}</DeliverTo><Street>${x(a.line1)}</Street>${a.line2 ? `<Street>${x(a.line2)}</Street>` : ""}<City>${x(a.city)}</City><State>${x(a.region)}</State><PostalCode>${x(a.postalCode)}</PostalCode><Country isoCountryCode="${a.country}">United States</Country></PostalAddress></Address>`;
}

function money(cents: bigint) {
    return `<Money currency="USD">${cents / 100n}.${String(cents % 100n).padStart(2, "0")}</Money>`;
}

export function staplesTestOrderXml(
    order: {
        id: string;
        payloadId: string;
        date: Date;
        shipping: unknown;
        billing: unknown;
        lines: StaplesTestLine[];
    },
    credentials: StaplesTestCredentials,
) {
    const total = order.lines.reduce(
        (sum, line) => sum + BigInt(line.unitCents) * BigInt(line.quantity),
        0n,
    );
    const lines = order.lines.map(
        (line, i) =>
            `<ItemOut quantity="${line.quantity}" lineNumber="${i + 1}"><ItemID><SupplierPartID>${x(line.sku)}</SupplierPartID></ItemID><ItemDetail><UnitPrice>${money(BigInt(line.unitCents))}</UnitPrice><Description xml:lang="en-US">${x(line.description)}</Description><UnitOfMeasure>${x(line.uom)}</UnitOfMeasure><Classification domain="UNSPSC">${x(line.unspsc)}</Classification></ItemDetail></ItemOut>`,
    );
    const date = order.date.toISOString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?><cXML payloadID="${x(order.payloadId)}" timestamp="${date}" xml:lang="en-US"><Header><From>${xmlCredential(credentials.from)}</From><To>${xmlCredential(credentials.to)}</To><Sender>${xmlCredential(credentials.sender, credentials.secret)}<UserAgent>Aviate Supply</UserAgent></Sender></Header><Request deploymentMode="test"><OrderRequest><OrderRequestHeader orderID="${x(order.id)}" orderDate="${date}" type="new"><Total>${money(total)}</Total><ShipTo>${xmlAddress(order.shipping)}</ShipTo><BillTo>${xmlAddress(order.billing)}</BillTo></OrderRequestHeader>${lines.join("")}</OrderRequest></Request></cXML>`;
    if (Buffer.byteLength(xml) > 256_000 || XMLValidator.validate(xml) !== true)
        throw new Error("Invalid Staples test purchase order");
    return xml;
}

export function staplesTestPoReceived(xml: string) {
    const schema = z.object({
        cXML: z.object({
            Response: z.object({
                Status: z.object({ "@_code": z.literal("200") }),
            }),
        }),
    });
    return schema.safeParse(readXml(xml)).success;
}

function requireCredentials(
    envelope: z.infer<typeof header>,
    credentials: StaplesTestCredentials,
    document: "ship notice" | "order confirmation",
) {
    const matches = (
        received: z.infer<typeof credential>,
        expected: Identity,
    ) =>
        received["@_domain"] === expected.domain &&
        received.Identity === expected.identity;
    if (
        !matches(envelope.From.Credential, credentials.from) ||
        !matches(envelope.To.Credential, credentials.to) ||
        !matches(envelope.Sender.Credential, credentials.sender) ||
        !equalSecret(
            envelope.Sender.Credential.SharedSecret,
            credentials.secret,
        )
    ) {
        throw new Error(`Staples test ${document} credentials did not match`);
    }
}

export function parseStaplesTestConfirmation(
    xml: string,
    credentials: StaplesTestCredentials,
) {
    if (Buffer.byteLength(xml) > 256_000)
        throw new Error("Invalid Staples test XML");
    // Strip the sample's exact external declaration before parsing, without resolving it.
    const safeXml = xml.replace(
        /^(\s*(?:<\?xml\s+[^<>]*\?>\s*)?)<!DOCTYPE\s+cXML\s+SYSTEM\s+(["'])http:\/\/xml\.cxml\.org\/schemas\/cxml\/1\.2\.008\/Fulfill\.dtd\2\s*>/i,
        "$1",
    );
    const parsed = confirmation.safeParse(readXml(safeXml));
    if (!parsed.success)
        throw new Error("Unsupported Staples test order confirmation");
    const root = parsed.data.cXML;
    requireCredentials(root.Header, credentials, "order confirmation");
    const document = root.Request.ConfirmationRequest;
    const iso = (date: string) => new Date(date).toISOString();
    const items = document.ConfirmationItem.map((item) => {
        const status = item.ConfirmationStatus;
        return {
            lineNumber: item["@_lineNumber"],
            quantity: item["@_quantity"],
            uom: item.UnitOfMeasure,
            acceptedQuantity: status["@_quantity"],
            estimatedShipAt: status["@_shipmentDate"]
                ? iso(status["@_shipmentDate"])
                : null,
            estimatedDeliveryAt: status["@_deliveryDate"]
                ? iso(status["@_deliveryDate"])
                : null,
        };
    }).sort((a, b) => a.lineNumber - b.lineNumber);
    if (new Set(items.map((item) => item.lineNumber)).size !== items.length)
        throw new Error("Duplicate Staples test confirmation line");
    return {
        payloadId: root["@_payloadID"],
        orderId: document.OrderReference["@_orderID"].toLowerCase(),
        poPayloadId:
            document.OrderReference.DocumentReference[
                "@_payloadID"
            ].toLowerCase(),
        confirmationId: document.ConfirmationHeader["@_confirmID"],
        noticeAt: iso(document.ConfirmationHeader["@_noticeDate"]),
        items,
    };
}

export function parseStaplesTestNotice(
    xml: string,
    options: {
        credentials: StaplesTestCredentials;
        localShipmentOffset?: string;
    },
) {
    const parsed = request.safeParse(readXml(xml));
    if (!parsed.success)
        throw new Error("Unsupported Staples test ship notice");
    const root = parsed.data.cXML;
    requireCredentials(root.Header, options.credentials, "ship notice");
    const notice = root.Request.ShipNoticeRequest;
    const shipmentDate = notice.ShipNoticeHeader["@_shipmentDate"];
    const timestamp = testTimestamp;
    const dated = timestamp.safeParse(shipmentDate).success
        ? shipmentDate
        : shipmentDate + (options.localShipmentOffset ?? "");
    if (!timestamp.safeParse(dated).success)
        throw new Error(
            "Staples test shipment date requires a configured UTC offset",
        );
    const carrier = notice.ShipControl.CarrierIdentifier;
    const items = notice.ShipNoticePortion.ShipNoticeItem.map((line) => ({
        lineNumber: line["@_lineNumber"],
        quantity: line["@_quantity"],
        sku: line.ItemID.SupplierPartID,
        uom: line.ShipNoticeItemDetail.UnitOfMeasure,
    })).sort((a, b) => a.lineNumber - b.lineNumber);
    if (new Set(items.map((line) => line.lineNumber)).size !== items.length)
        throw new Error("Duplicate Staples test shipment line");
    return {
        payloadId: root["@_payloadID"],
        orderId:
            notice.ShipNoticePortion.OrderReference["@_orderID"].toLowerCase(),
        shipmentId: notice.ShipNoticeHeader["@_shipmentID"],
        shippedAt: new Date(dated).toISOString(),
        carrier: typeof carrier === "string" ? carrier : carrier["#text"],
        tracking: notice.ShipControl.ShipmentIdentifier,
        items,
    };
}
