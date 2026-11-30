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

const uniqueApprovalMigration = fs.readFileSync(
    path.resolve(
        __dirname,
        "../supabase/migrations/004_unique_approval_per_exception.sql"
    ),
    "utf8"
);

const auditIntegrityMigration = fs.readFileSync(
    path.resolve(
        __dirname,
        "../../supabase/migrations/002_audit_integrity.sql"
    ),
    "utf8"
);

test("approval migration enforces one approval per exception", () => {
    assert.match(
        uniqueApprovalMigration,
        /UNIQUE\s*\(\s*exception_id\s*\)/i
    );
});

test("audit migration prevents updates and deletes", () => {
    assert.match(
        auditIntegrityMigration,
        /BEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+public\.audit_logs/i
    );

    assert.match(
        auditIntegrityMigration,
        /Audit logs are append-only/i
    );
});


test("approval migration restricts RPC execution to service_role", () => {
    assert.match(
        migration,
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.decide_exception_approval[\s\S]*?FROM\s+PUBLIC,\s*anon,\s*authenticated/i
    );

    assert.match(
        migration,
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.decide_exception_approval[\s\S]*?TO\s+service_role/i
    );
});
