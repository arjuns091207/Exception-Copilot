const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migrationPath = path.resolve(
    __dirname,
    "../supabase/migrations/007_deterministic_approval_validation.sql"
);

const migration = fs.readFileSync(migrationPath, "utf8");

test("approval migration rejects analyses older than the deterministic latest analysis", () => {
    assert.match(
        migration,
        /created_at\s*>\s*v_analysis\.created_at/
    );

    assert.match(
        migration,
        /created_at\s*=\s*v_analysis\.created_at\s+AND\s+id\s*>\s*v_analysis\.id/
    );

    assert.match(
        migration,
        /Analysis is stale; use the latest analysis/
    );
});
