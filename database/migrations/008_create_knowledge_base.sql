-- VKU AI Student Support
-- Migration 008
-- Official VKU Knowledge Base

BEGIN;

-- ==========================================
-- 1. OFFICIAL KNOWLEDGE SOURCES
-- ==========================================

CREATE TABLE IF NOT EXISTS knowledge_sources (
    id BIGSERIAL PRIMARY KEY,

    name VARCHAR(255) NOT NULL,

    base_url TEXT NOT NULL,

    source_url TEXT NOT NULL UNIQUE,

    category VARCHAR(100) NOT NULL,

    source_type VARCHAR(30) NOT NULL DEFAULT 'website',

    description TEXT,

    is_active BOOLEAN NOT NULL DEFAULT FALSE,

    sync_enabled BOOLEAN NOT NULL DEFAULT FALSE,

    sync_interval_minutes INTEGER NOT NULL DEFAULT 1440
        CHECK (sync_interval_minutes >= 60),

    last_synced_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CHECK (
        source_type IN (
            'website',
            'pdf',
            'google_docs',
            'google_sheets',
            'manual'
        )
    )
);

-- ==========================================
-- 2. OFFICIAL KNOWLEDGE DOCUMENTS
-- ==========================================

CREATE TABLE IF NOT EXISTS knowledge_documents (
    id BIGSERIAL PRIMARY KEY,

    source_id BIGINT NOT NULL
        REFERENCES knowledge_sources(id)
        ON DELETE RESTRICT,

    external_id VARCHAR(100),

    title TEXT NOT NULL,

    source_url TEXT NOT NULL UNIQUE,

    category VARCHAR(100) NOT NULL,

    issuing_department VARCHAR(255),

    document_type VARCHAR(30) NOT NULL DEFAULT 'html',

    content TEXT NOT NULL,

    structured_content JSONB NOT NULL DEFAULT '{}'::jsonb,

    attachments JSONB NOT NULL DEFAULT '[]'::jsonb,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    content_hash VARCHAR(64) NOT NULL
        CHECK (content_hash ~ '^[a-f0-9]{64}$'),

    published_at TIMESTAMPTZ,

    effective_from DATE,

    effective_until DATE,

    verification_status VARCHAR(30)
        NOT NULL DEFAULT 'pending',

    document_status VARCHAR(30)
        NOT NULL DEFAULT 'unknown',

    is_active BOOLEAN NOT NULL DEFAULT FALSE,

    fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    verified_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CHECK (length(trim(title)) > 0),

    CHECK (length(trim(content)) > 0),

    CHECK (
        document_type IN (
            'html',
            'pdf',
            'docx',
            'xlsx',
            'google_docs',
            'google_sheets',
            'manual'
        )
    ),

    CHECK (
        verification_status IN (
            'pending',
            'verified',
            'rejected'
        )
    ),

    CHECK (
        document_status IN (
            'unknown',
            'current',
            'expired',
            'superseded',
            'archived'
        )
    ),

    CHECK (
        effective_until IS NULL
        OR effective_from IS NULL
        OR effective_until >= effective_from
    ),

    CHECK (
        NOT is_active
        OR verification_status = 'verified'
    ),

    CHECK (jsonb_typeof(attachments) = 'array'),

    CHECK (jsonb_typeof(structured_content) = 'object'),

    CHECK (jsonb_typeof(metadata) = 'object')
);

-- ==========================================
-- 3. KNOWLEDGE CHUNKS FOR RAG
-- ==========================================

CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id BIGSERIAL PRIMARY KEY,

    document_id BIGINT NOT NULL
        REFERENCES knowledge_documents(id)
        ON DELETE CASCADE,

    chunk_index INTEGER NOT NULL
        CHECK (chunk_index >= 0),

    section_title TEXT,

    content TEXT NOT NULL,

    normalized_content TEXT NOT NULL DEFAULT '',

    search_vector TSVECTOR
        GENERATED ALWAYS AS (
            to_tsvector(
                'simple'::regconfig,
                normalized_content
            )
        ) STORED,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE (document_id, chunk_index),

    CHECK (length(trim(content)) > 0)
);

-- Automatically normalize Vietnamese text

CREATE OR REPLACE FUNCTION normalize_knowledge_chunk()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.normalized_content :=
        lower(
            unaccent(
                concat_ws(
                    ' ',
                    NEW.section_title,
                    NEW.content
                )
            )
        );

    NEW.updated_at := CURRENT_TIMESTAMP;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_knowledge_chunk
ON knowledge_chunks;

CREATE TRIGGER trg_normalize_knowledge_chunk
BEFORE INSERT OR UPDATE
ON knowledge_chunks
FOR EACH ROW
EXECUTE FUNCTION normalize_knowledge_chunk();

-- ==========================================
-- 4. KNOWLEDGE SYNCHRONIZATION LOGS
-- ==========================================

CREATE TABLE IF NOT EXISTS knowledge_sync_logs (
    id BIGSERIAL PRIMARY KEY,

    source_id BIGINT NOT NULL
        REFERENCES knowledge_sources(id)
        ON DELETE RESTRICT,

    sync_type VARCHAR(30) NOT NULL DEFAULT 'manual',

    status VARCHAR(30) NOT NULL DEFAULT 'running',

    documents_found INTEGER NOT NULL DEFAULT 0
        CHECK (documents_found >= 0),

    documents_created INTEGER NOT NULL DEFAULT 0
        CHECK (documents_created >= 0),

    documents_updated INTEGER NOT NULL DEFAULT 0
        CHECK (documents_updated >= 0),

    documents_skipped INTEGER NOT NULL DEFAULT 0
        CHECK (documents_skipped >= 0),

    documents_failed INTEGER NOT NULL DEFAULT 0
        CHECK (documents_failed >= 0),

    error_message TEXT,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    finished_at TIMESTAMPTZ,

    CHECK (
        sync_type IN (
            'manual',
            'scheduled'
        )
    ),

    CHECK (
        status IN (
            'running',
            'success',
            'partial',
            'failed'
        )
    ),

    CHECK (
        finished_at IS NULL
        OR finished_at >= started_at
    )
);

-- ==========================================
-- 5. SEARCH AND PERFORMANCE INDEXES
-- ==========================================

CREATE INDEX IF NOT EXISTS knowledge_documents_source_idx
ON knowledge_documents(source_id);

CREATE INDEX IF NOT EXISTS knowledge_documents_category_idx
ON knowledge_documents(category);

CREATE INDEX IF NOT EXISTS knowledge_documents_published_idx
ON knowledge_documents(published_at DESC);

CREATE INDEX IF NOT EXISTS knowledge_documents_status_idx
ON knowledge_documents(
    verification_status,
    document_status,
    is_active
);

CREATE INDEX IF NOT EXISTS knowledge_documents_hash_idx
ON knowledge_documents(content_hash);

CREATE INDEX IF NOT EXISTS knowledge_chunks_search_idx
ON knowledge_chunks
USING GIN(search_vector);

CREATE INDEX IF NOT EXISTS knowledge_chunks_trigram_idx
ON knowledge_chunks
USING GIN(normalized_content gin_trgm_ops);

CREATE INDEX IF NOT EXISTS knowledge_sync_logs_source_idx
ON knowledge_sync_logs(source_id, started_at DESC);

COMMIT;
