import { createHash } from "node:crypto";
import { db } from "./db";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { AccessDenied } from "./auth/permissions";
import { addressCommand, type SavedAddress } from "./address-fields";

export class AddressConflict extends Error {}
export class AddressNotFound extends Error {}

const columns =
    'id,revision,label,recipient,company,line1,line2,city,region,postal_code AS "postalCode",country,phone,instructions,default_shipping AS "defaultShipping",default_billing AS "defaultBilling"';

export async function listAddresses(
    session: AccountSession | null,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR SHARE",
            [session.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();

        const result = await client.query(
            "SELECT " +
                columns +
                " FROM account_addresses WHERE user_id=$1 ORDER BY default_shipping DESC,default_billing DESC,updated_at DESC,id",
            [session.user.id],
        );
        await client.query("COMMIT");
        return {
            ownerId: session.user.id,
            addresses: result.rows as SavedAddress[],
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function changeAddress(
    session: AccountSession | null,
    input: unknown,
    database?: AuthDatabase,
) {
    if (!session) throw new AccessDenied();
    const command = addressCommand.parse(input);

    if (command.ownerId !== session.user.id) throw new AccessDenied();
    const client = await (database ?? db()).connect();

    try {
        await client.query("BEGIN");

        // Serialize address and default changes per owner, including create retries.
        const actor = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified=true FOR UPDATE",
            [session.user.id],
        );
        if (!actor.rows.length) throw new AccessDenied();

        const existing = await client.query(
            "SELECT revision,create_hash FROM account_addresses WHERE id=$1 AND user_id=$2 FOR UPDATE",
            [command.id, session.user.id],
        );
        const audit = async (id: string, action: string) =>
            client.query(
                "INSERT INTO account_address_events(user_id,address_id,action) VALUES ($1,$2,$3)",
                [session.user.id, id, action],
            );

        if (command.action === "delete") {
            if (!existing.rows.length)
                throw new AddressNotFound("This address is unavailable.");
            if (existing.rows[0].revision !== command.revision)
                throw new AddressConflict(
                    "This address changed. Reload the saved address before deleting it.",
                );

            await client.query(
                "DELETE FROM account_addresses WHERE id=$1 AND user_id=$2",
                [command.id, session.user.id],
            );
            await audit(command.id, "deleted");
        } else {
            const data = command.address;
            const fingerprint = createHash("sha256")
                .update(JSON.stringify(data))
                .digest("hex");

            if (command.action === "create" && existing.rows.length) {
                if (existing.rows[0].create_hash !== fingerprint)
                    throw new AddressConflict(
                        "This create request changed. Start a new address instead.",
                    );
                await client.query("COMMIT");
                return { id: command.id };
            }

            if (command.action === "update") {
                if (!existing.rows.length)
                    throw new AddressNotFound("This address is unavailable.");
                if (existing.rows[0].revision !== command.revision)
                    throw new AddressConflict(
                        "This address changed in another tab. Reload the saved address before editing it.",
                    );
            } else {
                const used = await client.query(
                    "SELECT id FROM account_address_events WHERE user_id=$1 AND address_id=$2 AND action='created' LIMIT 1",
                    [session.user.id, command.id],
                );

                if (used.rows.length)
                    throw new AddressConflict(
                        "This create request was already used. Start a new address instead.",
                    );
                const collision = await client.query(
                    "SELECT id FROM account_addresses WHERE id=$1",
                    [command.id],
                );

                if (collision.rows.length)
                    throw new AddressNotFound("This address is unavailable.");
                const count = await client.query(
                    "SELECT count(*)::int AS total FROM account_addresses WHERE user_id=$1",
                    [session.user.id],
                );
                if (count.rows[0].total >= 50)
                    throw new AddressConflict(
                        "You can save up to 50 addresses. Remove one before adding another.",
                    );
            }

            const changed = await client.query(
                "UPDATE account_addresses SET default_shipping=CASE WHEN $2 THEN false ELSE default_shipping END,default_billing=CASE WHEN $3 THEN false ELSE default_billing END,revision=revision+1,updated_at=now() WHERE user_id=$1 AND id<>$4 AND ((default_shipping AND $2) OR (default_billing AND $3)) RETURNING id",
                [
                    session.user.id,
                    data.defaultShipping,
                    data.defaultBilling,
                    command.id,
                ],
            );
            for (const row of changed.rows)
                await audit(row.id, "defaults-changed");

            const values = [
                data.label,
                data.recipient,
                data.company,
                data.line1,
                data.line2,
                data.city,
                data.region,
                data.postalCode,
                data.country,
                data.phone,
                data.instructions,
                data.defaultShipping,
                data.defaultBilling,
            ];

            if (command.action === "create") {
                await client.query(
                    "INSERT INTO account_addresses(id,user_id,label,recipient,company,line1,line2,city,region,postal_code,country,phone,instructions,default_shipping,default_billing,create_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
                    [command.id, session.user.id, ...values, fingerprint],
                );
            } else {
                await client.query(
                    "UPDATE account_addresses SET label=$3,recipient=$4,company=$5,line1=$6,line2=$7,city=$8,region=$9,postal_code=$10,country=$11,phone=$12,instructions=$13,default_shipping=$14,default_billing=$15,revision=revision+1,updated_at=now() WHERE id=$1 AND user_id=$2",
                    [command.id, session.user.id, ...values],
                );
            }

            await audit(
                command.id,
                command.action === "create" ? "created" : "updated",
            );
        }

        await client.query("COMMIT");
        return { id: command.id };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
