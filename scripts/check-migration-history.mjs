import { execFileSync } from "node:child_process";

const migrationName = /^db\/(\d{3})-[a-z0-9]+(?:-[a-z0-9]+)*\.sql$/;

function migrations(revision) {
    const output = execFileSync(
        "git",
        ["ls-tree", "-rz", "--full-tree", revision, "--", "db/"],
        { encoding: "utf8" },
    );
    const files = new Map();

    for (const entry of output.split("\0").filter(Boolean)) {
        const separator = entry.indexOf("\t");
        const name = entry.slice(separator + 1);
        if (name.endsWith(".sql")) files.set(name, entry.slice(0, separator));
    }

    return files;
}

try {
    const base = process.argv[2];
    if (!/^[0-9a-f]{40}$/.test(base ?? ""))
        throw new Error("Pass the full baseline commit SHA.");

    const previous = migrations(base);
    const current = migrations("HEAD");

    let highestPrevious = 0;

    for (const [name, entry] of previous) {
        if (current.get(name) !== entry)
            throw new Error(
                `Existing migration changed or disappeared: ${JSON.stringify(name)}`,
            );
        highestPrevious = Math.max(
            highestPrevious,
            Number(migrationName.exec(name)?.[1] ?? 0),
        );
    }

    const added = new Set();

    for (const [name, entry] of current) {
        if (previous.has(name)) continue;

        const match = migrationName.exec(name);
        if (!match || !entry.startsWith("100644 blob "))
            throw new Error(
                `Use a regular SQL file named NNN-description.sql directly under db/: ${JSON.stringify(name)}`,
            );

        const sequence = Number(match[1]);
        if (sequence <= highestPrevious || added.has(sequence))
            throw new Error(
                `Use a new migration number after ${highestPrevious}: ${JSON.stringify(name)}`,
            );
        added.add(sequence);
    }

    console.log("Migration history is append-only.");
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
