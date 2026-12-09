import { XMLParser, XMLValidator } from "fast-xml-parser";
import { createHash, timingSafeEqual } from "node:crypto";

export const escapeXml = (value: unknown) =>
    String(value).replace(
        /[<>&"']/g,
        (c) =>
            ({
                "<": "&lt;",
                ">": "&gt;",
                "&": "&amp;",
                '"': "&quot;",
                "'": "&apos;",
            })[c]!,
    );

export function parseSetup(xml: string) {
    if (
        Buffer.byteLength(xml) > 256_000 ||
        /<!ENTITY|<!DOCTYPE[^>]*\[/i.test(xml)
    ) {
        throw new Error("Unsupported XML declarations");
    }

    if (XMLValidator.validate(xml) !== true) throw new Error("Invalid XML");

    const parsed = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        processEntities: true,
        parseTagValue: false,
        parseAttributeValue: false,
        trimValues: true,
    }).parse(xml);

    const root = parsed.cXML;
    const request = root?.Request?.PunchOutSetupRequest;
    const from = root?.Header?.From?.Credential;
    const sender = root?.Header?.Sender?.Credential;
    const to = root?.Header?.To?.Credential;

    const required = (v: unknown) => {
        if (typeof v !== "string" || !v || v.length > 4096)
            throw new Error("Invalid setup fields");
        return v;
    };

    if (root?.Request?.["@_deploymentMode"] !== "test")
        throw new Error("Only test deployment mode is supported");
    if (request?.["@_operation"] !== "create")
        throw new Error("Only create operations are supported");

    return {
        payloadId: required(root?.["@_payloadID"]),
        buyerCookie: required(request?.BuyerCookie),
        returnUrl: required(request?.BrowserFormPost?.URL),
        fromDomain: required(from?.["@_domain"]),
        fromIdentity: required(from?.Identity),
        senderDomain: required(sender?.["@_domain"]),
        senderIdentity: required(sender?.Identity),
        secret: required(sender?.SharedSecret),
        toDomain: required(to?.["@_domain"]),
        toIdentity: required(to?.Identity),
    };
}

export function equalSecret(a: string, b: string) {
    return timingSafeEqual(
        createHash("sha256").update(a).digest(),
        createHash("sha256").update(b).digest(),
    );
}

export function validateReturnUrl(url: string, allowed: string[]) {
    const parsed = new URL(url);

    if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        !allowed.includes(parsed.href)
    )
        throw new Error("Unapproved buyer return URL");
    return parsed.href;
}

export function setupResponse(url: string) {
    return `<?xml version="1.0" encoding="UTF-8"?><cXML payloadID="${crypto.randomUUID()}" timestamp="${new Date().toISOString()}"><Response><Status code="200" text="OK"/><PunchOutSetupResponse><StartPage><URL>${escapeXml(url)}</URL></StartPage></PunchOutSetupResponse></Response></cXML>`;
}

export function orderMessage(
    cookie: string,
    lines: {
        sku: string;
        name: string;
        quantity: number;
        unitCents: number;
        uom: string;
    }[],
    identity: {
        buyerDomain: string;
        buyerIdentity: string;
        supplierDomain: string;
        supplierIdentity: string;
    },
) {
    const total = lines.reduce((s, l) => s + l.quantity * l.unitCents, 0);
    return `<?xml version="1.0" encoding="UTF-8"?><cXML payloadID="${crypto.randomUUID()}" timestamp="${new Date().toISOString()}"><Header><From><Credential domain="${escapeXml(identity.supplierDomain)}"><Identity>${escapeXml(identity.supplierIdentity)}</Identity></Credential></From><To><Credential domain="${escapeXml(identity.buyerDomain)}"><Identity>${escapeXml(identity.buyerIdentity)}</Identity></Credential></To><Sender><Credential domain="${escapeXml(identity.supplierDomain)}"><Identity>${escapeXml(identity.supplierIdentity)}</Identity></Credential><UserAgent>Aviate Supply</UserAgent></Sender></Header><Message deploymentMode="test"><PunchOutOrderMessage><BuyerCookie>${escapeXml(cookie)}</BuyerCookie><PunchOutOrderMessageHeader operationAllowed="create"><Total><Money currency="USD">${(total / 100).toFixed(2)}</Money></Total></PunchOutOrderMessageHeader>${lines.map((l) => `<ItemIn quantity="${l.quantity}"><ItemID><SupplierPartID>${escapeXml(l.sku)}</SupplierPartID></ItemID><ItemDetail><UnitPrice><Money currency="USD">${(l.unitCents / 100).toFixed(2)}</Money></UnitPrice><Description xml:lang="en-US">${escapeXml(l.name)}</Description><UnitOfMeasure>${escapeXml(l.uom)}</UnitOfMeasure><Classification domain="UNSPSC">00000000</Classification></ItemDetail></ItemIn>`).join("")}</PunchOutOrderMessage></Message></cXML>`;
}
