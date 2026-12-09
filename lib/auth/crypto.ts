import { createHash, randomBytes } from "node:crypto";
import { EncryptJWT, jwtDecrypt, type JWTPayload } from "jose";

export const newSessionToken = () => randomBytes(32).toString("base64url");
export const sessionTokenHash = (token: string) =>
    createHash("sha256").update(token).digest("hex");

export async function encryptAuth(
    value: JWTPayload,
    secret: string,
    purpose: string,
    seconds: number,
) {
    return new EncryptJWT(value)
        .setProtectedHeader({ alg: "dir", enc: "A256GCM", typ: "JWT" })
        .setIssuer("aviate-supply")
        .setAudience(purpose)
        .setIssuedAt()
        .setExpirationTime(`${seconds}s`)
        .encrypt(createHash("sha256").update(secret).digest());
}

export async function decryptAuth(
    value: string,
    secret: string,
    purpose: string,
) {
    const { payload } = await jwtDecrypt(
        value,
        createHash("sha256").update(secret).digest(),
        {
            issuer: "aviate-supply",
            audience: purpose,
            keyManagementAlgorithms: ["dir"],
            contentEncryptionAlgorithms: ["A256GCM"],
        },
    );

    return payload;
}
