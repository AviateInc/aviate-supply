import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";

export function createTestPostgres() {
    return new PGlite({ extensions: { btree_gist } });
}
