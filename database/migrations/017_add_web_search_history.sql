-- Migration 017: store Internet citations separately from reviewed VKU RAG.
BEGIN;

ALTER TABLE public.chat_history
    DROP CONSTRAINT IF EXISTS chat_history_grounding_check;

ALTER TABLE public.chat_history
    ADD CONSTRAINT chat_history_grounding_check
    CHECK (
        (grounding_status IN ('cited', 'web') AND jsonb_array_length(sources) > 0)
        OR (grounding_status IN ('legacy', 'insufficient', 'general', 'conversation', 'clarification')
            AND sources = '[]'::jsonb)
    );

COMMIT;
