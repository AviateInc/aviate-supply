import { randomUUID } from "node:crypto";
import { AccessDenied } from "./auth/permissions";
import { db } from "./db";
import { profilePhotoMaxBytes } from "./profile-photo-settings";

export class InvalidProfilePhoto extends Error {}

const activeOwner = `SELECT id FROM app_users
    WHERE id=$1 AND disabled_at IS NULL AND email_verified`;

export async function profilePhotoVersion(userId: string) {
    const { rows } = await db().query<{ version: string }>(
        `SELECT version FROM account_profile_photos WHERE user_id=(${activeOwner})`,
        [userId],
    );
    return rows[0]?.version ?? null;
}

export async function readProfilePhoto(userId: string, version: string) {
    const { rows } = await db().query<{ image: Buffer }>(
        `SELECT image FROM account_profile_photos WHERE user_id=(${activeOwner}) AND version=$2`,
        [userId, version],
    );
    return rows[0]?.image ?? null;
}

function inputFormat(image: Buffer) {
    if (image.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
        return "jpeg";
    if (
        image
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
        return "png";
    if (
        image.toString("ascii", 0, 4) === "RIFF" &&
        image.toString("ascii", 8, 12) === "WEBP"
    )
        return "webp";
    return null;
}

export async function saveProfilePhoto(userId: string, original: Buffer) {
    const type = inputFormat(original);
    const invalid = () =>
        new InvalidProfilePhoto(
            "Choose a still JPEG, PNG, or WebP photo up to 5 MB and 20 megapixels.",
        );
    if (!type || original.length > profilePhotoMaxBytes) throw invalid();
    const { default: sharp } = await import("sharp");
    let image: Buffer;
    try {
        const photo = sharp(original, { limitInputPixels: 20_000_000 });
        const metadata = await photo.metadata();
        if (metadata.format !== type || (metadata.pages ?? 1) > 1)
            throw invalid();
        image = await photo
            .autoOrient()
            .resize(256, 256, { fit: "cover" })
            .webp({ quality: 85 })
            .toBuffer();
    } catch {
        throw invalid();
    }
    const version = randomUUID();
    const { rowCount } = await db().query(
        `WITH owner AS MATERIALIZED (${activeOwner} FOR SHARE)
         INSERT INTO account_profile_photos(user_id,version,image)
         SELECT id,$2,$3 FROM owner
         ON CONFLICT (user_id) DO UPDATE SET version=EXCLUDED.version,image=EXCLUDED.image`,
        [userId, version, image],
    );
    if (!rowCount) throw new AccessDenied();
    return version;
}

export async function removeProfilePhoto(userId: string) {
    const { rows } = await db().query(
        `WITH owner AS MATERIALIZED (${activeOwner} FOR SHARE),
              removed AS (DELETE FROM account_profile_photos
                          WHERE user_id=(SELECT id FROM owner))
         SELECT id FROM owner`,
        [userId],
    );
    if (!rows.length) throw new AccessDenied();
}
