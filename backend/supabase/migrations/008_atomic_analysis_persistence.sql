CREATE OR REPLACE FUNCTION public.persist_exception_analysis(
    p_exception_id UUID,
    p_explanation TEXT,
    p_root_cause TEXT,
    p_confidence NUMERIC,
    p_suggested_fix JSONB,
    p_model_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status TEXT;
    v_analysis public.ai_analyses%ROWTYPE;
BEGIN
    SELECT status INTO v_status
    FROM public.exceptions
    WHERE id = p_exception_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Exception not found'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_status NOT IN ('pending', 'analyzed') THEN
        RAISE EXCEPTION 'Exception is not eligible for AI analysis'
            USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.ai_analyses (
        exception_id,
        explanation,
        root_cause,
        confidence,
        suggested_fix,
        model_name
    )
    VALUES (
        p_exception_id,
        p_explanation,
        p_root_cause,
        p_confidence,
        p_suggested_fix,
        p_model_name
    )
    RETURNING * INTO v_analysis;

    RETURN jsonb_build_object(
        'id', v_analysis.id,
        'exception_id', v_analysis.exception_id,
        'explanation', v_analysis.explanation,
        'root_cause', v_analysis.root_cause,
        'confidence', v_analysis.confidence,
        'suggested_fix', v_analysis.suggested_fix,
        'model_name', v_analysis.model_name,
        'created_at', v_analysis.created_at
    );
END;
$$;

REVOKE ALL ON FUNCTION public.persist_exception_analysis(
    UUID, TEXT, TEXT, NUMERIC, JSONB, TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.persist_exception_analysis(
    UUID, TEXT, TEXT, NUMERIC, JSONB, TEXT
) TO service_role;
