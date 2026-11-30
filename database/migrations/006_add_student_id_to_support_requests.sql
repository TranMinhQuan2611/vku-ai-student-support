-- ==========================================
-- VKU AI STUDENT SUPPORT
-- Migration 006: Link Support Requests to Students
-- ==========================================

BEGIN;

ALTER TABLE support_requests
ADD COLUMN IF NOT EXISTS student_id BIGINT
REFERENCES students(id)
ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS
support_requests_student_id_idx
ON support_requests (student_id);

COMMIT;
