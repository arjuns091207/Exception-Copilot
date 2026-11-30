require("dotenv").config({
    path: require("path").resolve(__dirname, "../.env")
});

const { test, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");

const geminiClient = require("../src/config/gemini");
const geminiProvider = require("../src/providers/gemini.provider");
const ollamaProvider = require("../src/providers/ollama.provider");

afterEach(() => {
    mock.restoreAll();
});

test("Gemini adapter forwards the prompt and JSON schema", async () => {
    const expected = {
        explanation: "Test explanation"
    };

    let receivedRequest;

    mock.method(geminiClient.models, "generateContent", async request => {
        receivedRequest = request;
        return { text: JSON.stringify(expected) };
    });

    const schema = {
        type: "object",
        properties: {
            explanation: { type: "string" }
        }
    };

    const result = await geminiProvider.generateContent({
        contents: "Analyze this test record",
        config: { responseJsonSchema: schema }
    });

    assert.deepEqual(receivedRequest.contents, "Analyze this test record");
    assert.equal(receivedRequest.config.responseMimeType, "application/json");
    assert.deepEqual(receivedRequest.config.responseJsonSchema, schema);
    assert.equal(result.text, JSON.stringify(expected));
});

test("Gemini adapter propagates provider failures", async () => {
    mock.method(geminiClient.models, "generateContent", async () => {
        throw new Error("Gemini unavailable");
    });

    await assert.rejects(
        geminiProvider.generateContent({
            contents: "Test",
            config: {}
        }),
        /Gemini unavailable/
    );
});

test("Ollama adapter sends a non-streaming JSON generation request", async () => {
    let receivedUrl;
    let receivedOptions;

    mock.method(global, "fetch", async (url, options) => {
        receivedUrl = url;
        receivedOptions = options;

        return {
            ok: true,
            json: async () => ({
                response: "{\"explanation\":\"Test\"}"
            })
        };
    });

    const result = await ollamaProvider.generateContent({
        contents: "Analyze this test record",
        config: {
            responseJsonSchema: {
                type: "object"
            }
        }
    });

    const requestBody = JSON.parse(receivedOptions.body);

    assert.match(receivedUrl, /\/api\/generate$/);
    assert.equal(receivedOptions.method, "POST");
    assert.equal(requestBody.prompt, "Analyze this test record");
    assert.equal(requestBody.stream, false);
    assert.deepEqual(requestBody.format, { type: "object" });
    assert.equal(result.text, "{\"explanation\":\"Test\"}");
});

test("Ollama adapter reports unsuccessful HTTP responses", async () => {
    mock.method(global, "fetch", async () => ({
        ok: false,
        status: 503,
        json: async () => ({
            error: "Model service unavailable"
        })
    }));

    await assert.rejects(
        ollamaProvider.generateContent({
            contents: "Test",
            config: {}
        }),
        error => error.status === 503 && /Model service unavailable/.test(error.message)
    );
});

test("Ollama adapter rejects empty model responses", async () => {
    mock.method(global, "fetch", async () => ({
        ok: true,
        json: async () => ({
            response: " "
        })
    }));

    await assert.rejects(
        ollamaProvider.generateContent({
            contents: "Test",
            config: {}
        }),
        /Ollama returned an empty response/
    );
});
