import { z } from "zod";
import { AccessDenied } from "./auth/permissions";
import type { AccountSession, AuthDatabase } from "./auth/session";
import { db } from "./db";

export const contactPreferencesInput = z
    .object({
        ownerId: z.uuid(),
        revision: z.number().int().nonnegative(),
        orderEmail: z.boolean(),
        shipmentEmail: z.boolean(),
    })
    .strict();

type ContactPreferences = Omit<
    z.infer<typeof contactPreferencesInput>,
    "ownerId"
>;
const columns =
    'revision, order_email AS "orderEmail", shipment_email AS "shipmentEmail"';

export class ContactPreferencesConflict extends Error {}

export async function readContactPreferences(
    session: AccountSession,
    database: Pick<AuthDatabase, "query"> = db(),
) {
    const {
        rows: [settings],
    } = await database.query<ContactPreferences>(
        `SELECT COALESCE(revision,0) AS revision, COALESCE(order_email,false) AS "orderEmail",
          COALESCE(shipment_email,false) AS "shipmentEmail"
          FROM app_users u LEFT JOIN account_contact_preferences p ON p.user_id=u.id
          WHERE u.id=$1 AND u.disabled_at IS NULL AND u.email_verified`,
        [session.user.id],
    );
    if (!settings) throw new AccessDenied();
    return settings;
}

export async function saveContactPreferences(
    session: AccountSession,
    input: unknown,
    database: AuthDatabase = db(),
) {
    const command = contactPreferencesInput.parse(input);
    if (command.ownerId !== session.user.id) throw new AccessDenied();
    const client = await database.connect();
    try {
        await client.query("BEGIN");
        const user = await client.query(
            "SELECT id FROM app_users WHERE id=$1 AND disabled_at IS NULL AND email_verified FOR UPDATE",
            [session.user.id],
        );
        if (!user.rows.length) throw new AccessDenied();
        const current = await readContactPreferences(session, client);
        const unchanged =
            current.orderEmail === command.orderEmail &&
            current.shipmentEmail === command.shipmentEmail;
        if (!unchanged && current.revision !== command.revision)
            throw new ContactPreferencesConflict(
                "Your preferences changed. Reload the page and review your choices.",
            );
        const updated = unchanged
            ? current
            : (
                  await client.query<ContactPreferences>(
                      `INSERT INTO account_contact_preferences(user_id,order_email,shipment_email) VALUES ($1,$2,$3)
             ON CONFLICT(user_id) DO UPDATE SET order_email=$2, shipment_email=$3,
             revision=account_contact_preferences.revision+1, updated_at=now() RETURNING ${columns}`,
                      [
                          session.user.id,
                          command.orderEmail,
                          command.shipmentEmail,
                      ],
                  )
              ).rows[0];
        await client.query("COMMIT");
        return updated;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
