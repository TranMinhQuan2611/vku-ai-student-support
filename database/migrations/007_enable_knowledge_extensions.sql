-- VKU AI Student Support
-- Migration 007
-- Enable PostgreSQL extensions for official knowledge retrieval

BEGIN;

-- Support approximate text matching
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Support accent-insensitive text normalization
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Support SHA-256 content hashing
CREATE EXTENSION IF NOT EXISTS pgcrypto;

COMMIT;
