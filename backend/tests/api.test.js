
require("dotenv").config({
    path: require("path").resolve(__dirname, "../.env")
});

const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const exceptionService = require("../src/services/exception.service");
const analysisService = require("../src/services/analysis.service");
const supabase = require("../src/config/supabase");


let server;
let baseUrl;

before(async () => {
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
    });
});

beforeEach(() => {
    mock.restoreAll();

    exceptionService.getAllExceptions = async () => [];
    exceptionService.getExceptionByCode = async () => null;

    mock.method(supabase.auth, "getUser", async () => ({
        data: { user: { id: "test-user", email: "test@example.com" } },
        error: null
    }));

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "test-user", role: "operator" },
                    error: null
                })
            })
        })
    }));
});

const authHeaders = {
    Authorization: "Bearer test-token"
};

test("GET /api/health returns HTTP 200", async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
});

test("GET /api/exceptions rejects missing authentication", async () => {
    const response = await fetch(`${baseUrl}/api/exceptions`);
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
});

test("GET /api/exceptions returns all exceptions to an operator", async () => {
    exceptionService.getAllExceptions = async () => [
        { exception_code: "EX-1001" },
        { exception_code: "EX-1002" }
    ];

    const response = await fetch(`${baseUrl}/api/exceptions`, {
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.count, 2);
    assert.equal(body.data.length, 2);
});

test("GET /api/exceptions/:code returns an existing exception", async () => {
    exceptionService.getExceptionByCode = async () => ({
        exception_code: "EX-1001"
    });

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001`, {
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.exception_code, "EX-1001");
});

test("GET /api/exceptions/:code returns 404 when not found", async () => {
    const response = await fetch(`${baseUrl}/api/exceptions/EX-9999`, {
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.equal(body.success, false);
});

test("GET /api/exceptions returns 500 when the service fails", async () => {
    exceptionService.getAllExceptions = async () => {
        throw new Error("Simulated database failure");
    };

    const response = await fetch(`${baseUrl}/api/exceptions`, {
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.success, false);
});

test("GET /api/exceptions rejects users without an authorized role", async () => {
    mock.restoreAll();

    mock.method(supabase.auth, "getUser", async () => ({
        data: { user: { id: "test-user" } },
        error: null
    }));

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "test-user", role: "guest" },
                    error: null
                })
            })
        })
    }));

    const response = await fetch(`${baseUrl}/api/exceptions`, {
        headers: authHeaders
    });

    assert.equal(response.status, 403);
});

test("GET /api/exceptions rejects invalid authentication tokens", async () => {
    mock.restoreAll();

    mock.method(supabase.auth, "getUser", async () => ({
        data: { user: null },
        error: { status: 401 }
    }));

    const response = await fetch(`${baseUrl}/api/exceptions`, {
        headers: { Authorization: "Bearer invalid-token" }
    });

    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
});

test("GET /api/exceptions/:code rejects missing authentication", async () => {
    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001`);
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
});

test("POST /api/exceptions/:code/decision rejects missing authentication", async () => {
    let rpcCalled = false;

    mock.method(supabase, "rpc", async () => {
        rpcCalled = true;
        return { data: null, error: null };
    });

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/decision`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                analysisId: "c31eeb13-3f0d-4ebd-83f2-49918866a388",
                decision: "approved"
            })
        }
    );

    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(rpcCalled, false);
});
test("POST /api/exceptions/:code/decision rejects operators", async () => {
    let rpcCalled = false;

    mock.method(supabase, "rpc", async () => {
        rpcCalled = true;
        return { data: null, error: null };
    });

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/decision`,
        {
            method: "POST",
            headers: {
                ...authHeaders,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                analysisId: "c31eeb13-3f0d-4ebd-83f2-49918866a388",
                decision: "approved",
                reason: "Validated"
            })
        }
    );

    const body = await response.json();

    assert.equal(response.status, 403);
    assert.equal(body.success, false);
    assert.equal(rpcCalled, false);
});

test("POST /api/exceptions/:code/decision allows reviewers to approve", async () => {
    mock.restoreAll();

    const reviewerId = "reviewer-123";
    const analysisId = "c31eeb13-3f0d-4ebd-83f2-49918866a388";

    let rpcArguments = null;

    mock.method(supabase.auth, "getUser", async () => ({
        data: {
            user: {
                id: reviewerId,
                email: "reviewer@example.com"
            }
        },
        error: null
    }));

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: {
                        id: reviewerId,
                        role: "reviewer"
                    },
                    error: null
                })
            })
        })
    }));

    mock.method(supabase, "rpc", async (name, args) => {
        assert.equal(name, "decide_exception_approval");
        rpcArguments = args;

        return {
            data: {
                approval_id: "approval-123",
                exception_id: "exception-123",
                analysis_id: analysisId,
                decision: "approved"
            },
            error: null
        };
    });

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/decision`,
        {
            method: "POST",
            headers: {
                ...authHeaders,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                analysisId,
                userId: "forged-user-id",
                decision: "approved",
                reason: "Recommendation verified"
            })
        }
    );

    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.decision, "approved");

    assert.equal(rpcArguments.p_exception_code, "EX-1001");
    assert.equal(rpcArguments.p_analysis_id, analysisId);
    assert.equal(rpcArguments.p_user_id, reviewerId);
    assert.equal(rpcArguments.p_decision, "approved");
    assert.equal(rpcArguments.p_reason, "Recommendation verified");
});


test("POST /api/exceptions/:code/decision rejects invalid decisions", async () => {
    mock.restoreAll();

    const reviewerId = "reviewer-123";
    let rpcCalled = false;

    mock.method(supabase.auth, "getUser", async () => ({
        data: {
            user: {
                id: reviewerId,
                email: "reviewer@example.com"
            }
        },
        error: null
    }));

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: {
                        id: reviewerId,
                        role: "reviewer"
                    },
                    error: null
                })
            })
        })
    }));

    mock.method(supabase, "rpc", async () => {
        rpcCalled = true;
        return { data: null, error: null };
    });

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/decision`,
        {
            method: "POST",
            headers: {
                ...authHeaders,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                analysisId: "c31eeb13-3f0d-4ebd-83f2-49918866a388",
                decision: "executed",
                reason: "Invalid decision"
            })
        }
    );

    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.message, "Decision must be approved or rejected");
    assert.equal(rpcCalled, false);
});

test("POST /api/exceptions/:code/decision rejects non-string reasons", async () => {
    mock.restoreAll();

    mock.method(supabase.auth, "getUser", async () => ({
        data: { user: { id: "reviewer-123", email: "reviewer@example.com" } },
        error: null
    }));

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "reviewer-123", role: "reviewer" },
                    error: null
                })
            })
        })
    }));

    let rpcCalled = false;

    mock.method(supabase, "rpc", async () => {
        rpcCalled = true;
        return { data: null, error: null };
    });

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/decision`,
        {
            method: "POST",
            headers: {
                ...authHeaders,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                analysisId: "c31eeb13-3f0d-4ebd-83f2-49918866a388",
                decision: "approved",
                reason: 123
            })
        }
    );

    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.message, "Reason must be a string");
    assert.equal(rpcCalled, false);
});

test("POST decision rejects missing and malformed analysis UUIDs", async () => {
    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "test-user", role: "reviewer" },
                    error: null
                })
            })
        })
    }));

    let rpcCalled = false;
    mock.method(supabase, "rpc", async () => {
        rpcCalled = true;
        return { data: null, error: null };
    });

    for (const payload of [
        { decision: "approved" },
        { analysisId: "not-a-uuid", decision: "approved" }
    ]) {
        const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/decision`, {
            method: "POST",
            headers: { ...authHeaders, "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        const body = await response.json();
        assert.equal(response.status, 400);
        assert.equal(body.success, false);
        assert.equal(body.message, "A valid analysisId UUID is required");
    }

    assert.equal(rpcCalled, false);
});

test("POST decision allows reviewers to reject", async () => {
    const analysisId = "c31eeb13-3f0d-4ebd-83f2-49918866a388";

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "test-user", role: "reviewer" },
                    error: null
                })
            })
        })
    }));

    mock.method(supabase, "rpc", async (name, args) => {
        assert.equal(name, "decide_exception_approval");
        assert.equal(args.p_user_id, "test-user");
        assert.equal(args.p_decision, "rejected");
        assert.equal(args.p_reason, "Recommendation is unsafe");

        return {
            data: {
                approval_id: "approval-rejected",
                exception_id: "exception-123",
                analysis_id: analysisId,
                decision: "rejected"
            },
            error: null
        };
    });

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/decision`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
            analysisId,
            decision: "rejected",
            reason: "Recommendation is unsafe"
        })
    });

    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.decision, "rejected");
});

test("POST decision allows admins to approve", async () => {
    const analysisId = "c31eeb13-3f0d-4ebd-83f2-49918866a388";

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "test-user", role: "admin" },
                    error: null
                })
            })
        })
    }));

    mock.method(supabase, "rpc", async (name, args) => {
        assert.equal(args.p_user_id, "test-user");
        assert.equal(args.p_decision, "approved");

        return {
            data: {
                approval_id: "approval-admin",
                exception_id: "exception-123",
                analysis_id: analysisId,
                decision: "approved"
            },
            error: null
        };
    });

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/decision`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ analysisId, decision: "approved" })
    });

    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.decision, "approved");
});

test("POST decision maps stale conflicts and unexpected database failures", async () => {
    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "test-user", role: "reviewer" },
                    error: null
                })
            })
        })
    }));

    let rpcCall = 0;
    mock.method(supabase, "rpc", async () => {
        rpcCall += 1;

        if (rpcCall === 1) {
            return {
                data: null,
                error: { message: "Analysis is stale; use the latest analysis" }
            };
        }

        return {
            data: null,
            error: { message: "Database connection unavailable" }
        };
    });

    const payload = {
        analysisId: "c31eeb13-3f0d-4ebd-83f2-49918866a388",
        decision: "approved"
    };

    const sendRequest = () => fetch(`${baseUrl}/api/exceptions/EX-1001/decision`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });

    const conflictResponse = await sendRequest();
    const conflictBody = await conflictResponse.json();

    assert.equal(conflictResponse.status, 409);
    assert.equal(conflictBody.success, false);
    assert.equal(conflictBody.message, "Analysis is stale; use the latest analysis");

    const failureResponse = await sendRequest();
    const failureBody = await failureResponse.json();

    assert.equal(failureResponse.status, 500);
    assert.equal(failureBody.success, false);
    assert.equal(failureBody.message, "Failed to record approval decision");
    assert.equal(rpcCall, 2);
});
test("GET latest analysis returns the saved analysis", async () => {
    mock.method(analysisService, "getLatestAnalysis", async () => ({
        id: "analysis-latest",
        exception_id: "exception-123"
    }));

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/analysis/latest`,
        { headers: authHeaders }
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.id, "analysis-latest");
});

test("GET latest analysis returns data null when no analysis exists", async () => {
    mock.method(analysisService, "getLatestAnalysis", async () => null);

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/analysis/latest`,
        { headers: authHeaders }
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data, null);
});

test("POST analyze returns a persisted analysis", async () => {
    mock.method(analysisService, "createAnalysis", async code => ({
        id: "analysis-api-001",
        exception_code: code
    }));

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/analyze`, {
        method: "POST",
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.success, true);
    assert.equal(body.data.id, "analysis-api-001");
});

test("POST analyze rejects missing authentication", async () => {
    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/analyze`, {
        method: "POST"
    });

    assert.equal(response.status, 401);
});

test("POST analyze rejects users without an authorized role", async () => {
    mock.restoreAll();

    mock.method(supabase.auth, "getUser", async () => ({
        data: { user: { id: "guest-user" } },
        error: null
    }));

    mock.method(supabase, "from", () => ({
        select: () => ({
            eq: () => ({
                maybeSingle: async () => ({
                    data: { id: "guest-user", role: "guest" },
                    error: null
                })
            })
        })
    }));

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/analyze`, {
        method: "POST",
        headers: authHeaders
    });

    assert.equal(response.status, 403);
});

test("POST analyze returns 404 when the exception does not exist", async () => {
    mock.method(analysisService, "createAnalysis", async () => {
        const error = new Error("Exception not found");
        error.status = 404;
        throw error;
    });

    const response = await fetch(`${baseUrl}/api/exceptions/EX-9999/analyze`, {
        method: "POST",
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.equal(body.message, "Exception not found");
});

test("POST analyze sanitizes unexpected provider failures", async () => {
    mock.method(analysisService, "createAnalysis", async () => {
        throw new Error("Provider credential or internal endpoint leaked");
    });

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/analyze`, {
        method: "POST",
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.message, "Failed to generate and persist AI analysis");
    assert.equal(body.message.includes("credential"), false);
});

test("POST analyze sanitizes database errors carrying HTTP 500", async () => {
    mock.method(analysisService, "createAnalysis", async () => {
        const error = new Error("Database connection string leaked");
        error.status = 500;
        throw error;
    });

    const response = await fetch(`${baseUrl}/api/exceptions/EX-1001/analyze`, {
        method: "POST",
        headers: authHeaders
    });
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.message, "Failed to generate and persist AI analysis");
});

test("GET latest analysis sanitizes unexpected internal errors", async () => {
    mock.method(analysisService, "getLatestAnalysis", async () => {
        const error = new Error("Internal database details leaked");
        error.status = 500;
        throw error;
    });

    const response = await fetch(
        `${baseUrl}/api/exceptions/EX-1001/analysis/latest`,
        { headers: authHeaders }
    );
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.message, "Failed to fetch latest AI analysis");
});
