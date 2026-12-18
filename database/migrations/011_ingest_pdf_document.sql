
BEGIN;

CREATE OR REPLACE FUNCTION public.ingest_vku_pdf_document(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    d jsonb := p->'document';
    chunks jsonb := p->'chunks';

    src public.knowledge_sources%ROWTYPE;
    old_doc public.knowledge_documents%ROWTYPE;

    doc_id bigint;
    log_id bigint;
    action_name text;

    same_document boolean;
    expected_chunks integer;
    existing_chunks integer;

    previous_revision jsonb := '{}'::jsonb;
    started timestamptz := clock_timestamp();
    fetched timestamptz;

BEGIN
    -- Validate input
    IF jsonb_typeof(d) IS DISTINCT FROM 'object'
       OR jsonb_typeof(chunks) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid PDF payload';
    END IF;

    expected_chunks := jsonb_array_length(chunks);

    IF expected_chunks < 1 THEN
        RAISE EXCEPTION 'Document contains no chunks';
    END IF;

    IF COALESCE(length(trim(d->>'content')), 0) < 100
       OR COALESCE(d->>'title', '') = ''
       OR d->>'document_type' IS DISTINCT FROM 'pdf'
       OR COALESCE(d->>'content_hash', '') !~ '^[a-f0-9]{64}$'
       OR COALESCE(d->'metadata'->>'file_hash', '') !~ '^[a-f0-9]{64}$'
    THEN
        RAISE EXCEPTION 'Invalid PDF document';
    END IF;

    -- Independently verify content hash
    IF d->>'content_hash' IS DISTINCT FROM
       encode(sha256(convert_to(d->>'content', 'UTF8')), 'hex')
    THEN
        RAISE EXCEPTION 'Content hash verification failed';
    END IF;

    fetched := COALESCE(
        NULLIF(d->>'fetched_at', '')::timestamptz,
        started
    );

    -- Resolve and lock source
    SELECT *
    INTO src
    FROM public.knowledge_sources
    WHERE id = (d->>'source_id')::bigint
      AND source_url = d->>'source_url'
      AND source_type = 'pdf'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Registered PDF source not found';
    END IF;

    -- Find existing document
    SELECT *
    INTO old_doc
    FROM public.knowledge_documents
    WHERE source_url = d->>'source_url'
    FOR UPDATE;

    IF old_doc.id IS NOT NULL
       AND old_doc.source_id <> src.id THEN
        RAISE EXCEPTION 'Document source mismatch';
    END IF;

    same_document :=
        old_doc.id IS NOT NULL
        AND old_doc.content_hash = d->>'content_hash'
        AND old_doc.metadata->>'file_hash' = d->'metadata'->>'file_hash'
        AND old_doc.structured_content = d->'structured_content'
        AND old_doc.title = d->>'title'
        AND old_doc.category = src.category
        AND old_doc.document_type = 'pdf';

    SELECT COUNT(*)
    INTO existing_chunks
    FROM public.knowledge_chunks
    WHERE document_id = old_doc.id;

    IF same_document THEN

        doc_id := old_doc.id;

        IF existing_chunks = expected_chunks
           AND old_doc.metadata->>'chunk_strategy'
               = d->'metadata'->>'chunk_strategy'
        THEN
            action_name := 'skipped';

            UPDATE public.knowledge_documents
            SET fetched_at = fetched
            WHERE id = doc_id;
        ELSE
            action_name := 'reindexed';

            UPDATE public.knowledge_documents
            SET metadata = metadata || jsonb_build_object(
                    'chunk_strategy',
                    d->'metadata'->>'chunk_strategy',
                    'chunk_count', expected_chunks
                ),
                fetched_at = fetched,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = doc_id;
        END IF;

    ELSE

        IF old_doc.id IS NULL THEN
            action_name := 'created';
        ELSE
            action_name := 'updated';

            -- Preserve previous revision in sync log
            previous_revision := jsonb_build_object(
                'document', to_jsonb(old_doc),
                'chunks', (
                    SELECT COALESCE(
                        jsonb_agg(to_jsonb(c) - 'search_vector'
                                  ORDER BY c.chunk_index),
                        '[]'::jsonb
                    )
                    FROM public.knowledge_chunks c
                    WHERE c.document_id = old_doc.id
                )
            );
        END IF;

        INSERT INTO public.knowledge_documents (
            source_id, title, source_url, category,
            issuing_department, document_type, content,
            structured_content, attachments, metadata,
            content_hash, verification_status,
            document_status, is_active, fetched_at
        )
        VALUES (
            src.id, d->>'title', d->>'source_url', src.category,
            d->>'issuing_department', 'pdf', d->>'content',
            d->'structured_content', '[]'::jsonb, d->'metadata',
            d->>'content_hash', 'pending',
            'unknown', FALSE, fetched
        )
        ON CONFLICT (source_url) DO UPDATE SET
            title = EXCLUDED.title,
            category = EXCLUDED.category,
            issuing_department = EXCLUDED.issuing_department,
            document_type = EXCLUDED.document_type,
            content = EXCLUDED.content,
            structured_content = EXCLUDED.structured_content,
            metadata = EXCLUDED.metadata,
            content_hash = EXCLUDED.content_hash,
            verification_status = 'pending',
            document_status = 'unknown',
            is_active = FALSE,
            verified_at = NULL,
            published_at = NULL,
            effective_from = NULL,
            effective_until = NULL,
            fetched_at = EXCLUDED.fetched_at,
            updated_at = CURRENT_TIMESTAMP
        RETURNING id INTO doc_id;

    END IF;

    -- Replace chunks only when needed
    IF action_name <> 'skipped' THEN

        DELETE FROM public.knowledge_chunks
        WHERE document_id = doc_id;

        INSERT INTO public.knowledge_chunks (
            document_id,
            chunk_index,
            section_title,
            content,
            metadata
        )
        SELECT
            doc_id,
            c.chunk_index,
            c.section_title,
            c.content,
            c.metadata
        FROM jsonb_to_recordset(chunks) AS c(
            chunk_index integer,
            section_title text,
            content text,
            metadata jsonb
        );

    END IF;

    -- Record successful collection
    INSERT INTO public.knowledge_sync_logs (
        source_id, sync_type, status,
        documents_found, documents_created,
        documents_updated, documents_skipped,
        documents_failed, metadata,
        started_at, finished_at
    )
    VALUES (
        src.id, 'manual', 'success', 1,
        CASE WHEN action_name = 'created' THEN 1 ELSE 0 END,
        CASE WHEN action_name IN ('updated', 'reindexed') THEN 1 ELSE 0 END,
        CASE WHEN action_name = 'skipped' THEN 1 ELSE 0 END,
        0,
        jsonb_build_object(
            'document_id', doc_id::text,
            'action', action_name,
            'chunk_count', expected_chunks,
            'previous_revision', previous_revision
        ),
        started, clock_timestamp()
    )
    RETURNING id INTO log_id;

    UPDATE public.knowledge_sources
    SET last_synced_at = clock_timestamp()
    WHERE id = src.id;

    RETURN jsonb_build_object(
        'success', true,
        'action', action_name,
        'source_id', src.id::text,
        'document_id', doc_id::text,
        'chunk_count', expected_chunks,
        'sync_log_id', log_id::text
    );
END;
$$;

COMMIT;

