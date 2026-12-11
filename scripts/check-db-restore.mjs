import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

if (process.env.COMPOSE_PROJECT_NAME !== "aviate-ci") {
    console.error(
        "Run the restore rehearsal against the disposable aviate-ci Compose project.",
    );
    process.exit(1);
}

const rehearsal = String.raw`
set -eu
target=$1
fixture=$2
source=$POSTGRES_DB
archive_dir=$(mktemp -d)
archive=$archive_dir/database.dump
database_created=no
fixture_created=no

query() {
    psql -XAt --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$1" --command "$2"
}

cleanup() {
    status=$?
    trap - EXIT
    if [ "$database_created" = yes ]; then
        dropdb --username "$POSTGRES_USER" "$target" || status=1
    fi
    if [ "$fixture_created" = yes ]; then
        query "$source" "DELETE FROM organizations WHERE id='$fixture'" >/dev/null || status=1
    fi
    rm -f "$archive" || status=1
    rmdir "$archive_dir" || status=1
    exit "$status"
}
trap cleanup EXIT

case "$source" in
    aviate_supply)
        query "$source" "INSERT INTO organizations (id,name,kind) VALUES ('$fixture','Restore fixture','customer')" >/dev/null
        fixture_created=yes
        probe="SELECT name, kind FROM organizations WHERE id='$fixture'; SELECT name, checksum FROM schema_migrations ORDER BY name;"
        expected='Restore fixture|customer'
        ;;
    aviate_identity)
        probe="SELECT r.name, c.client_id, f.alias, r.login_theme FROM realm r JOIN client c ON c.realm_id=r.id JOIN authentication_flow f ON f.id=r.browser_flow WHERE r.name='aviate-supply' AND c.client_id='aviate-supply-web';"
        expected='aviate-supply|aviate-supply-web|aviate-browser-mfa-v1|aviate-supply'
        ;;
    *) exit 1 ;;
esac

before=$(query "$source" "$probe")
printf '%s\n' "$before" | grep -Fx "$expected" >/dev/null
if [ "$source" = aviate_supply ]; then
    test "$(query "$source" 'SELECT count(*) FROM schema_migrations')" -gt 0
fi

pg_dump --username "$POSTGRES_USER" --format=custom --file "$archive" "$source"
createdb --username "$POSTGRES_USER" --template=template0 "$target"
database_created=yes
pg_restore --username "$POSTGRES_USER" --exit-on-error --dbname "$target" "$archive"
test "$(query "$target" "$probe")" = "$before"
printf 'PASS restored and verified %s in a fresh database\n' "$source"
`;

const fixture = randomUUID();
const target = "restore_" + fixture.replaceAll("-", "");
for (const service of ["postgres", "keycloak-db"]) {
    const result = spawnSync(
        "docker",
        ["compose", "exec", "-T", service, "sh", "-es", "--", target, fixture],
        {
            input: rehearsal,
            stdio: ["pipe", "inherit", "inherit"],
            timeout: 120_000,
        },
    );
    if (result.error || result.status !== 0) {
        console.error(`Restore rehearsal failed for ${service}.`);
        process.exit(1);
    }
}
