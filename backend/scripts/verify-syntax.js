const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const directories = [
    path.join(root, "src"),
    path.resolve(root, "..", "frontend", "js")
];

const required = [
    "src/server.js",
    "src/app.js",
    "src/routes/exception.routes.js",
    "src/services/analysis.service.js",
    "src/services/approval.service.js"
];

function collect(directory) {
    if (!fs.existsSync(directory)) {
        throw new Error(`Missing directory: ${directory}`);
    }

    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const fullPath = path.join(directory, entry.name);
        return entry.isDirectory()
            ? collect(fullPath)
            : entry.isFile() && entry.name.endsWith(".js")
                ? [fullPath]
                : [];
    });
}

const missing = required.filter(file => !fs.existsSync(path.join(root, file)));

if (missing.length) {
    console.error("Missing required files:", missing);
    process.exit(1);
}

const files = directories.flatMap(collect);
let failures = 0;

for (const file of files) {
    const result = spawnSync(process.execPath, ["--check", file], {
        encoding: "utf8"
    });

    if (result.status !== 0) {
        failures++;
        console.error(`FAIL: ${file}`);
        process.stderr.write(result.stderr || "");
    }
}

console.log(`JavaScript files checked: ${files.length}`);
console.log(`Syntax failures: ${failures}`);

if (failures) process.exit(1);

console.log("JavaScript syntax verification passed.");
