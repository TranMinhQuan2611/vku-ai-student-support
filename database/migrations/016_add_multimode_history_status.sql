-- VKU AI Student Support
-- Migration 016: distinguish grounded, general and dialogue responses.
BEGIN;

ALTER TABLE public.chat_history
    DROP CONSTRAINT IF EXISTS chat_history_grounding_check;

ALTER TABLE public.chat_history
    ADD CONSTRAINT chat_history_grounding_check
    CHECK (
        (grounding_status = 'cited' AND jsonb_array_length(sources) > 0)
        OR (grounding_status IN ('legacy', 'insufficient', 'general', 'conversation', 'clarification')
            AND sources = '[]'::jsonb)
    );

COMMIT;
