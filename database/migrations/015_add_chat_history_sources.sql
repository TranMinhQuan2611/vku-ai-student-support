-- VKU AI Student Support
-- Migration 015: preserve structured source citations in student history
BEGIN;

ALTER TABLE public.chat_history
    ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS grounding_status varchar(24) NOT NULL DEFAULT 'legacy';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chat_history_sources_array_check'
          AND conrelid = 'public.chat_history'::regclass
    ) THEN
        ALTER TABLE public.chat_history ADD CONSTRAINT chat_history_sources_array_check
            CHECK (jsonb_typeof(sources) = 'array');
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chat_history_grounding_check'
          AND conrelid = 'public.chat_history'::regclass
    ) THEN
        ALTER TABLE public.chat_history ADD CONSTRAINT chat_history_grounding_check
            CHECK (
                (grounding_status = 'cited' AND jsonb_array_length(sources) > 0)
                OR (grounding_status IN ('legacy','insufficient') AND sources = '[]'::jsonb)
            );
    END IF;
END;
$$;

COMMIT;
