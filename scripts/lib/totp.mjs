// Test fixtures only. Real users enroll secrets directly with Keycloak.
import { createHmac } from "node:crypto";

export function totp(
    secret,
    time = Date.now(),
    digits = 6,
    encoding = "base32",
) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = "";

    for (const char of encoding === "utf8"
        ? ""
        : secret.toUpperCase().replace(/[\s=]/g, "")) {
        const value = alphabet.indexOf(char);
        if (value < 0) throw Error("Invalid fixture OTP encoding");
        bits += value.toString(2).padStart(5, "0");
    }

    const bytes = [];
    for (let i = 0; i + 8 <= bits.length; i += 8)
        bytes.push(parseInt(bits.slice(i, i + 8), 2));

    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(time / 30000)));
    const hash = createHmac(
        "sha1",
        encoding === "utf8" ? Buffer.from(secret, "utf8") : Buffer.from(bytes),
    )
        .update(counter)
        .digest();
    const offset = hash[hash.length - 1] & 15;

    return ((hash.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits)
        .toString()
        .padStart(digits, "0");
}
