
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const frontendApiPath = path.resolve(
    __dirname,
    "../../frontend/js/api.js"
);

const frontendApiCode = fs.readFileSync(frontendApiPath, "utf8");

function createTestContext() {
    const storage = new Map();

    const sessionStorage = {
        setItem(key, value) {
            storage.set(key, String(value));
        },
        getItem(key) {
            return storage.has(key) ? storage.get(key) : null;
        },
        removeItem(key) {
            storage.delete(key);
        }
    };

    const context = vm.createContext({ sessionStorage });

    vm.runInContext(frontendApiCode, context);

    return context;
}

test("saveAuthSession stores the access token and user", () => {
    const context = createTestContext();

    const user = {
        id: "test-user",
        full_name: "Test User",
        role: "operator"
    };

    context.saveAuthSession({
        session: { access_token: "test-access-token" },
        user
    });

    assert.equal(
        context.getAccessToken(),
        "test-access-token"
    );

    assert.deepEqual(
        JSON.parse(context.sessionStorage.getItem("current_user")),
        user
    );
});

test("getCurrentUser returns null when no user exists", () => {
    const context = createTestContext();

    assert.equal(context.getCurrentUser(), null);
});

test("logoutUser clears the stored session", () => {
    const context = createTestContext();

    context.saveAuthSession({
        session: { access_token: "test-access-token" },
        user: { id: "test-user", role: "operator" }
    });

    context.logoutUser();

    assert.equal(context.getAccessToken(), null);
    assert.equal(context.getCurrentUser(), null);
});

function createRequestContext(fetchImplementation) {
    const storage = new Map();
    const redirects = [];

    const sessionStorage = {
        setItem(key, value) {
            storage.set(key, String(value));
        },
        getItem(key) {
            return storage.has(key) ? storage.get(key) : null;
        },
        removeItem(key) {
            storage.delete(key);
        }
    };

    const context = vm.createContext({
        sessionStorage,
        Headers,
        fetch: fetchImplementation,
        window: {
            location: {
                replace(url) {
                    redirects.push(url);
                }
            }
        }
    });

    vm.runInContext(frontendApiCode, context);

    return { context, storage, redirects };
}

test("handleApiResponse returns successful API payloads", async () => {
    const { context } = createRequestContext();

    const result = await context.handleApiResponse({
        ok: true,
        status: 200,
        json: async () => ({
            success: true,
            data: { id: "record-001" }
        })
    });

    assert.equal(result.data.id, "record-001");
});

test("handleApiResponse preserves backend error messages", async () => {
    const { context } = createRequestContext();

    await assert.rejects(
        context.handleApiResponse({
            ok: false,
            status: 403,
            json: async () => ({
                success: false,
                message: "Insufficient permissions"
            })
        }),
        /Insufficient permissions/
    );
});

test("handleApiResponse rejects malformed JSON responses", async () => {
    const { context } = createRequestContext();

    await assert.rejects(
        context.handleApiResponse({
            ok: true,
            status: 200,
            json: async () => {
                throw new Error("Invalid JSON");
            }
        }),
        /The server returned an invalid response/
    );
});

test("authenticatedFetch attaches the bearer token and preserves request options", async () => {
    let receivedUrl;
    let receivedOptions;

    const { context } = createRequestContext(async (url, options) => {
        receivedUrl = url;
        receivedOptions = options;

        return { status: 200 };
    });

    context.sessionStorage.setItem("access_token", "test-token");

    const response = await context.authenticatedFetch(
        "http://localhost:5000/api/exceptions",
        {
            method: "POST",
            headers: { "X-Trace-ID": "trace-001" },
            body: "test-payload"
        }
    );

    assert.equal(response.status, 200);
    assert.equal(receivedUrl, "http://localhost:5000/api/exceptions");
    assert.equal(receivedOptions.method, "POST");
    assert.equal(receivedOptions.headers.get("Authorization"), "Bearer test-token");
    assert.equal(receivedOptions.headers.get("X-Trace-ID"), "trace-001");
    assert.equal(receivedOptions.body, "test-payload");
});

test("authenticatedFetch clears the session and redirects after HTTP 401", async () => {
    const { context, storage, redirects } = createRequestContext(async () => ({
        status: 401
    }));

    context.saveAuthSession({
        session: { access_token: "expired-token" },
        user: { id: "user-001", role: "operator" }
    });

    const response = await context.authenticatedFetch(
        "http://localhost:5000/api/exceptions"
    );

    assert.equal(response.status, 401);
    assert.equal(storage.has("access_token"), false);
    assert.equal(storage.has("current_user"), false);
    assert.deepEqual(redirects, ["../index.html"]);
});

test("authenticatedFetch converts network failures into a safe error", async () => {
    const { context } = createRequestContext(async () => {
        throw new Error("Internal network details");
    });

    await assert.rejects(
        context.authenticatedFetch("http://localhost:5000/api/exceptions"),
        /Unable to connect to the backend\. Please try again/
    );
});

test("fetchExceptionByCode URL-encodes exception identifiers", async () => {
    let receivedUrl;

    const { context } = createRequestContext(async url => {
        receivedUrl = url;

        return {
            ok: true,
            status: 200,
            json: async () => ({
                success: true,
                data: {
                    exception_code: "EX/1001"
                }
            })
        };
    });

    context.sessionStorage.setItem("access_token", "test-token");

    const exception = await context.fetchExceptionByCode("EX/1001");

    assert.equal(exception.exception_code, "EX/1001");
    assert.match(receivedUrl, /EX%2F1001$/);
});
