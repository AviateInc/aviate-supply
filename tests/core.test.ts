import { sameOrigin } from "../lib/http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { priceCart } from "../lib/cart";
import { demoProducts } from "../lib/products";
import {
    equalSecret,
    escapeXml,
    orderMessage,
    parseSetup,
    setupResponse,
    validateReturnUrl,
} from "../lib/cxml";
import { XMLParser, XMLValidator } from "fast-xml-parser";

const xml = `<cXML payloadID="test-1"><Header><From><Credential domain="NetworkID"><Identity>buyer</Identity></Credential></From><To><Credential domain="NetworkID"><Identity>supply</Identity></Credential></To><Sender><Credential domain="NetworkID"><Identity>hub</Identity><SharedSecret>example-secret</SharedSecret></Credential></Sender></Header><Request deploymentMode="test"><PunchOutSetupRequest operation="create"><BuyerCookie>cookie-123</BuyerCookie><BrowserFormPost><URL>https://buyer.example/return</URL></BrowserFormPost></PunchOutSetupRequest></Request></cXML>`;

test("prices use server catalog and integer cents", () => {
    const cart = priceCart(
        [{ id: "safety-glasses", quantity: 3, price: 0 }],
        demoProducts,
    );
    assert.equal(cart.subtotalCents, 3735);
});

test("rejects invalid quantities, duplicate lines and unknown products", () => {
    for (const input of [
        [],
        [{ id: "safety-glasses", quantity: 0 }],
        [{ id: "safety-glasses", quantity: 1.5 }],
        [{ id: "safety-glasses", quantity: 1000 }],
        [{ id: "unknown", quantity: 1 }],
        [
            { id: "safety-glasses", quantity: 1 },
            { id: "safety-glasses", quantity: 2 },
        ],
    ])
        assert.throws(() => priceCart(input, demoProducts));
});

test("setup requires credential identity and create operation", () => {
    assert.equal(parseSetup(xml).senderIdentity, "hub");
    assert.throws(() =>
        parseSetup(xml.replace('operation="create"', 'operation="edit"')),
    );
    assert.throws(() =>
        parseSetup(
            xml.replace("<SharedSecret>example-secret</SharedSecret>", ""),
        ),
    );
});

test("XML entity declarations, malformed and oversized input are rejected", () => {
    assert.throws(() =>
        parseSetup(
            '<!DOCTYPE cXML [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + xml,
        ),
    );
    assert.throws(() => parseSetup("<cXML>"));
    assert.throws(() => parseSetup("x".repeat(256001)));
});

test("return URLs require exact HTTPS allowlist including path and query", () => {
    assert.equal(
        validateReturnUrl("https://buyer.example/return", [
            "https://buyer.example/return",
        ]),
        "https://buyer.example/return",
    );

    for (const url of [
        "http://buyer.example/return",
        "https://buyer.example/evil",
        "https://buyer.example/return?next=evil",
        "https://buyer.example.evil/return",
        "https://user@buyer.example/return",
    ])
        assert.throws(() =>
            validateReturnUrl(url, ["https://buyer.example/return"]),
        );
});

test("secret comparison and XML escaping", () => {
    assert.equal(equalSecret("a", "a"), true);
    assert.equal(equalSecret("a", "b"), false);
    assert.equal(escapeXml("<>&\"'"), "&lt;&gt;&amp;&quot;&apos;");
});

test("cart XML preserves buyer identity, escaping, total and test mode", () => {
    const value = orderMessage(
        "a<&b",
        [
            {
                sku: "X&Y",
                name: "Safety <kit>",
                quantity: 3,
                unitCents: 1245,
                uom: "EA",
            },
        ],
        {
            buyerDomain: "DUNS",
            buyerIdentity: "buyer-1",
            supplierDomain: "NetworkID",
            supplierIdentity: "aviate",
        },
    );

    assert.equal(XMLValidator.validate(value), true);
    const parsed = new XMLParser({ ignoreAttributes: false }).parse(value);
    assert.equal(parsed.cXML.Header.To.Credential.Identity, "buyer-1");
    assert.equal(parsed.cXML.Message["@_deploymentMode"], "test");
    assert.equal(parsed.cXML.Message.PunchOutOrderMessage.BuyerCookie, "a<&b");
    assert.equal(
        parsed.cXML.Message.PunchOutOrderMessage.PunchOutOrderMessageHeader
            .Total.Money["#text"],
        37.35,
    );
});

test("setup response produces well-formed XML", () => {
    assert.equal(
        XMLValidator.validate(
            setupResponse("https://shop.example/launch?a=1&b=2"),
        ),
        true,
    );
});

test("same-origin checks accept the browser host and reject foreign origins", () => {
    const configured = process.env.APP_ORIGIN;
    delete process.env.APP_ORIGIN;

    try {
        const request = (origin: string) =>
            new Request("http://0.0.0.0:3000/api/checkout", {
                headers: { host: "127.0.0.1:3000", origin },
            });

        assert.equal(sameOrigin(request("http://127.0.0.1:3000")), true);
        assert.equal(sameOrigin(request("https://unapproved.example")), false);
        assert.equal(sameOrigin(request("http://127.0.0.1:4000")), false);
        assert.equal(sameOrigin(request("https://127.0.0.1:3000")), false);

        process.env.APP_ORIGIN = "https://supply.example";
        assert.equal(sameOrigin(request("http://127.0.0.1:3000")), false);
        assert.equal(sameOrigin(request("https://supply.example")), true);
    } finally {
        if (configured === undefined) delete process.env.APP_ORIGIN;
        else process.env.APP_ORIGIN = configured;
    }
});
