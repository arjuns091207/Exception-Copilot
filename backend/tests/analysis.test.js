
require("dotenv").config({
    path: require("path").resolve(__dirname, "../.env")
});

const { test, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");

const supabase = require("../src/config/supabase");
const exceptionService = require("../src/services/exception.service");
const diagnosisService = require("../src/services/diagnosis.service");
const analysisService = require("../src/services/analysis.service");

afterEach(() => {
    mock.restoreAll();
});

const exception = {
    status: "pending",
    id: "00000000-0000-4000-8000-000000000001",
    exception_code: "EX-1001",
    error_code: "DUPLICATE_SERIAL"
};

const diagnosis = {
    explanation: "Duplicate serial detected.",
    root_cause: "The serial already exists.",
    confidence: 95,
    suggested_fix: {
        action: "investigate_existing_record",
        field: "serial_number_lookup",
        current_value: "Unknown",
        proposed_value: "No change recommended",
        rationale: "Investigate the existing record."
    }
};

function mockInsert(result) {
    mock.method(supabase, "rpc", async (functionName, params) => {
        assert.equal(functionName, "persist_exception_analysis");

        mock.insertedPayload = {
            exception_id: params.p_exception_id,
            explanation: params.p_explanation,
            root_cause: params.p_root_cause,
            confidence: params.p_confidence,
            suggested_fix: params.p_suggested_fix,
            model_name: params.p_model_name
        };

        return result;
    });
}

test("persists validated diagnosis and returns database analysis ID", async () => {
    mock.method(
        exceptionService,
        "getExceptionByCode",
        async () => exception
    );

    mock.method(
        diagnosisService,
        "analyzeException",
        async () => diagnosis
    );

    mockInsert({
        data: {
            id: "analysis-uuid-001",
            exception_id: exception.id,
            ...diagnosis,
            model_name: "qwen3.5:4b"
        },
        error: null
    });

    const result = await analysisService.createAnalysis("EX-1001");

    assert.equal(result.id, "analysis-uuid-001");
    assert.equal(result.exception_id, exception.id);
    assert.equal(
        mock.insertedPayload.suggested_fix.action,
        "investigate_existing_record"
    );
});

test("does not persist when exception does not exist", async () => {
    mock.method(
        exceptionService,
        "getExceptionByCode",
        async () => null
    );

    await assert.rejects(
        analysisService.createAnalysis("EX-9999"),
        { status: 404 }
    );
});

test("does not persist when AI diagnosis fails", async () => {
    mock.method(
        exceptionService,
        "getExceptionByCode",
        async () => exception
    );

    mock.method(
        diagnosisService,
        "analyzeException",
        async () => {
            throw new Error("AI provider unavailable");
        }
    );

    await assert.rejects(
        analysisService.createAnalysis("EX-1001"),
        /AI provider unavailable/
    );
});

test("rejects an empty exception code", async () => {
    await assert.rejects(
        analysisService.createAnalysis(" "),
        { status: 400 }
    );
});

test("propagates database persistence failures", async () => {
    mock.method(
        exceptionService,
        "getExceptionByCode",
        async () => exception
    );

    mock.method(
        diagnosisService,
        "analyzeException",
        async () => diagnosis
    );

    mockInsert({
        data: null,
        error: new Error("Database unavailable")
    });

    await assert.rejects(
        analysisService.createAnalysis("EX-1001"),
        /Database unavailable/
    );
});

test("rejects an empty configured AI model name", async () => {
    const originalModel = process.env.OLLAMA_MODEL;
    process.env.OLLAMA_MODEL = "   ";

    try {
        mock.method(
            exceptionService,
            "getExceptionByCode",
            async () => exception
        );

        mock.method(
            diagnosisService,
            "analyzeException",
            async () => diagnosis
        );

        await assert.rejects(
            analysisService.createAnalysis("EX-1001"),
            /model name must contain 1-100 characters/
        );
    } finally {
        if (originalModel === undefined) {
            delete process.env.OLLAMA_MODEL;
        } else {
            process.env.OLLAMA_MODEL = originalModel;
        }
    }
});

test("trims whitespace from configured AI model name before persistence", async () => {
    const originalModel = process.env.OLLAMA_MODEL;
    process.env.OLLAMA_MODEL = "  qwen3.5:4b  ";

    try {
        mock.method(
            exceptionService,
            "getExceptionByCode",
            async () => exception
        );

        mock.method(
            diagnosisService,
            "analyzeException",
            async () => diagnosis
        );

        mockInsert({
            data: { id: "analysis-uuid-002", exception_id: exception.id },
            error: null
        });

        await analysisService.createAnalysis("EX-1001");

        assert.equal(mock.insertedPayload.model_name, "qwen3.5:4b");
    } finally {
        if (originalModel === undefined) {
            delete process.env.OLLAMA_MODEL;
        } else {
            process.env.OLLAMA_MODEL = originalModel;
        }
    }
});

test("rejects analysis for exceptions outside pending and analyzed before calling AI", async () => {
    for (const status of ["approved", "rejected", "resolved", "processing", "sent", "validating", "failed"]) {
        mock.restoreAll();

        mock.method(exceptionService, "getExceptionByCode", async () => ({
            ...exception,
            status
        }));

        let diagnosisCalled = false;
        mock.method(diagnosisService, "analyzeException", async () => {
            diagnosisCalled = true;
            return diagnosis;
        });

        await assert.rejects(
            analysisService.createAnalysis("EX-1001"),
            { status: 409 }
        );

        assert.equal(diagnosisCalled, false, `AI must not run for ${status}`);
    }
});


test("rejects persistence when approval wins the race against AI analysis", async () => {
    mock.method(
        exceptionService,
        "getExceptionByCode",
        async () => exception
    );

    mock.method(
        diagnosisService,
        "analyzeException",
        async () => diagnosis
    );

    mock.method(supabase, "rpc", async (functionName, params) => {
        assert.equal(functionName, "persist_exception_analysis");
        assert.equal(params.p_exception_id, exception.id);

        return {
            data: null,
            error: {
                code: "P0001",
                message: "Exception is not eligible for AI analysis"
            }
        };
    });

    await assert.rejects(
        analysisService.createAnalysis("EX-1001"),
        {
            status: 409,
            message: "Exception is no longer eligible for AI analysis"
        }
    );
});
test("fetches the latest analysis using deterministic descending ordering", async () => {
    mock.method(exceptionService, "getExceptionByCode", async () => exception);

    const calls = [];
    const query = {
        select(value) { calls.push(["select", value]); return this; },
        eq(field, value) { calls.push(["eq", field, value]); return this; },
        order(field, options) { calls.push(["order", field, options]); return this; },
        limit(value) { calls.push(["limit", value]); return this; },
        maybeSingle: async () => ({
            data: { id: "analysis-latest", exception_id: exception.id },
            error: null
        })
    };

    mock.method(supabase, "from", table => {
        assert.equal(table, "ai_analyses");
        return query;
    });

    const result = await analysisService.getLatestAnalysis("EX-1001");

    assert.equal(result.id, "analysis-latest");
    assert.deepEqual(
        calls.filter(call => call[0] === "order"),
        [
            ["order", "created_at", { ascending: false }],
            ["order", "id", { ascending: false }]
        ]
    );
    assert.deepEqual(calls.find(call => call[0] === "limit"), ["limit", 1]);
});

test("returns null when an exception has no saved analysis", async () => {
    mock.method(exceptionService, "getExceptionByCode", async () => exception);

    mock.method(supabase, "from", () => ({
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        limit() { return this; },
        maybeSingle: async () => ({ data: null, error: null })
    }));

    assert.equal(await analysisService.getLatestAnalysis("EX-1001"), null);
});

test("rejects an analysis persistence response with no confirmation data", async () => {
    mock.method(
        exceptionService,
        "getExceptionByCode",
        async () => exception
    );

    mock.method(
        diagnosisService,
        "analyzeException",
        async () => diagnosis
    );

    mockInsert({
        data: null,
        error: null
    });

    await assert.rejects(
        analysisService.createAnalysis("EX-1001"),
        {
            message: "Analysis persistence returned no confirmation data"
        }
    );
});
