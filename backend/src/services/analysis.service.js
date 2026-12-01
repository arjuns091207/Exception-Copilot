const supabase = require("../config/supabase");
const exceptionService = require("./exception.service");
const diagnosisService = require("./diagnosis.service");
const { providerName } = require("../config/ai");

function getModelName() {
    if (providerName === "ollama") {
        return process.env.OLLAMA_MODEL || "qwen3.5:4b";
    }

    if (providerName === "gemini") {
        return process.env.GEMINI_MODEL || "gemini-3.8-flash";
    }

    throw new Error("Unsupported AI provider");
}

async function createAnalysis(exceptionCode) {
    if (
        typeof exceptionCode !== "string" ||
        !exceptionCode.trim()
    ) {
        const error = new Error("Valid exception code is required");
        error.status = 400;
        throw error;
    }

    const exception = await exceptionService.getExceptionByCode(
        exceptionCode.trim()
    );

    if (!exception) {
        const error = new Error("Exception not found");
        error.status = 404;
        throw error;
    }

    if (!["pending", "analyzed"].includes(String(exception.status || "").toLowerCase())) {
        const error = new Error("Exception is not eligible for AI analysis");
        error.status = 409;
        throw error;
    }

    // AI generates a recommendation only.
    // It does not access Supabase or execute corrections.
    const diagnosis = await diagnosisService.analyzeException(exception);

    const modelName = getModelName();

    if (
        typeof modelName !== "string" ||
        !modelName.trim() ||
        modelName.trim().length > 100
    ) {
        throw new Error("Configured AI model name must contain 1-100 characters");
    }

    // The backend persists the validated AI recommendation.
    const { data, error } = await supabase.rpc(
        "persist_exception_analysis",
        {
            p_exception_id: exception.id,
            p_explanation: diagnosis.explanation,
            p_root_cause: diagnosis.root_cause,
            p_confidence: diagnosis.confidence,
            p_suggested_fix: diagnosis.suggested_fix,
            p_model_name: modelName.trim()
        }
    );

    if (error) {
        if (error.code === "P0001") {
            const conflict = new Error(
                "Exception is no longer eligible for AI analysis"
            );
            conflict.status = 409;
            throw conflict;
        }

        if (error.code === "P0002") {
            const notFound = new Error("Exception not found");
            notFound.status = 404;
            throw notFound;
        }

        throw error;
    }

    if (!data || !data.id || !data.exception_id) {
        throw new Error("Analysis persistence returned no confirmation data");
    }

    return data;
}

async function getLatestAnalysis(exceptionCode) {
    if (typeof exceptionCode !== "string" || !exceptionCode.trim()) {
        const error = new Error("Valid exception code is required");
        error.status = 400;
        throw error;
    }

    const exception = await exceptionService.getExceptionByCode(exceptionCode.trim());

    if (!exception) {
        const error = new Error("Exception not found");
        error.status = 404;
        throw error;
    }

    const { data, error } = await supabase
        .from("ai_analyses")
        .select("id, exception_id, explanation, root_cause, confidence, suggested_fix, model_name, created_at")
        .eq("exception_id", exception.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error) {
        throw error;
    }

    return data || null;
}

module.exports = {
    createAnalysis,
    getLatestAnalysis,
    getModelName
};
