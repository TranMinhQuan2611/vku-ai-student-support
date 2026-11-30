-- ==========================================
-- VKU AI STUDENT SUPPORT
-- Migration 005: Link Chat History to Students
-- ==========================================

BEGIN;

ALTER TABLE chat_history
ADD COLUMN IF NOT EXISTS student_id BIGINT
REFERENCES students(id)
ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS
chat_history_student_id_idx
ON chat_history (student_id);

COMMIT;