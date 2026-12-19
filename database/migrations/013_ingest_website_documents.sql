-- VKU AI Student Support
-- Migration 013: transactional website article ingestion (CTSV pilot)
BEGIN;

CREATE OR REPLACE FUNCTION public.ingest_vku_website_documents(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    d jsonb;
    src public.knowledge_sources%ROWTYPE;
    old_doc public.knowledge_documents%ROWTYPE;
    body text;
    doc_title text;
    doc_url text;
    ext_id text;
    hash_value text;
    fetched timestamptz;
    published timestamptz;
    structure jsonb;
    attachments_data jsonb;
    doc_metadata jsonb;
    new_chunks jsonb;
    old_chunks jsonb;
    previous_revision jsonb;
    same_doc boolean;
    doc_id bigint;
    log_id bigint;
    action_name text;
    piece text;
    candidate text;
    position_index integer;
    part_index integer;
    total_length integer;
    next_position integer;
    started timestamptz;
    results jsonb := '[]'::jsonb;
    created_n integer := 0;
    updated_n integer := 0;
    skipped_n integer := 0;
    reindexed_n integer := 0;
BEGIN
    IF jsonb_typeof(p) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Website payload must be an array';
    END IF;
    IF jsonb_array_length(p) < 1 OR jsonb_array_length(p) > 10 THEN
        RAISE EXCEPTION 'Invalid website batch size (1-10)';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p) a(v)
        GROUP BY v->>'external_id' HAVING count(*) > 1
    ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(p) a(v)
        GROUP BY v->>'source_url' HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate article in batch';
    END IF;

    -- Manual pilot: source may be inactive; collection never enables RAG or sync.
    SELECT * INTO src
    FROM public.knowledge_sources
    WHERE source_url = 'https://daotao.vku.udn.vn/vku-thong-bao-ctsv'
      AND source_type = 'website'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Registered CTSV website source not found';
    END IF;

    FOR d IN SELECT value FROM jsonb_array_elements(p)
    LOOP
        started := clock_timestamp();
        IF jsonb_typeof(d) IS DISTINCT FROM 'object'
           OR d->>'source_id' IS DISTINCT FROM src.id::text
           OR d->>'document_type' IS DISTINCT FROM 'html'
        THEN
            RAISE EXCEPTION 'Invalid website document or source';
        END IF;

        doc_title := btrim(COALESCE(d->>'title', ''));
        body := btrim(COALESCE(d->>'content_text', ''));
        doc_url := COALESCE(d->>'source_url', '');
        ext_id := COALESCE(d->>'external_id', '');

        IF doc_url !~ '^https://daotao[.]vku[.]udn[.]vn/thong-bao-ctsv/[a-zA-Z0-9-]+-[0-9]+[.]html$'
           OR ext_id !~ '^[0-9]{1,20}$'
           OR right(doc_url, length(ext_id) + 6) <> ('-' || ext_id || '.html')
           OR length(doc_title) NOT BETWEEN 1 AND 500
           OR length(body) NOT BETWEEN 100 AND 300000
           OR COALESCE(d->>'published_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           OR jsonb_typeof(d->'attachment_links') IS DISTINCT FROM 'array'
           OR jsonb_typeof(d->'inline_links') IS DISTINCT FROM 'array'
           OR jsonb_typeof(d->'tables_html') IS DISTINCT FROM 'array'
           OR length(COALESCE(d->>'content_html', '')) > 2000000
        THEN
            RAISE EXCEPTION 'Invalid article metadata: %', ext_id;
        END IF;

        IF EXISTS (
            SELECT 1 FROM jsonb_array_elements(d->'attachment_links') a(v)
            WHERE jsonb_typeof(v) <> 'string'
               OR (v #>> '{}') !~ '^https?://[^[:space:]]+$'
        ) OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(d->'inline_links') a(v)
            WHERE jsonb_typeof(v) <> 'string'
               OR (v #>> '{}') !~ '^https?://[^[:space:]]+$'
        ) THEN
            RAISE EXCEPTION 'Invalid article links: %', ext_id;
        END IF;

        published := ((d->>'published_date')::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh');
        fetched := COALESCE(NULLIF(d->>'fetched_at', '')::timestamptz, started);
        hash_value := encode(sha256(convert_to(body, 'UTF8')), 'hex');
        attachments_data := d->'attachment_links';
        structure := jsonb_build_object(
            'content_html', COALESCE(d->>'content_html', ''),
            'inline_links', d->'inline_links',
            'tables_html', d->'tables_html'
        );

        -- Chunk full normalized text with approximate 1000 chars and 150 overlap.
        -- Prefer word boundaries; keep progress even for very long single tokens.
        new_chunks := '[]'::jsonb;
        total_length := length(body);
        position_index := 1;
        part_index := 0;
        WHILE position_index <= total_length LOOP
            piece := substr(body, position_index, 1000);
            IF position_index + length(piece) <= total_length
               AND substr(body, position_index + length(piece), 1) !~ '[[:space:]]'
               AND right(piece, 1) !~ '[[:space:]]'
            THEN
                candidate := regexp_replace(piece, '[^[:space:]]+$', '');
                IF length(candidate) >= 700 THEN
                    piece := candidate;
                END IF;
            END IF;
            IF length(btrim(piece)) > 0 THEN
                new_chunks := new_chunks || jsonb_build_array(jsonb_build_object(
                    'chunk_index', part_index,
                    'section_title', doc_title,
                    'content', btrim(piece),
                    'metadata', jsonb_build_object('window_start', position_index,
                        'window_end', position_index + length(piece) - 1)
                ));
                part_index := part_index + 1;
            END IF;
            EXIT WHEN position_index + length(piece) > total_length;
            next_position := position_index + greatest(length(piece) - 150, 1);
            -- Shift overlap start to a word boundary when possible.
            IF substr(body, next_position - 1, 1) !~ '[[:space:]]'
               AND substr(body, next_position, 1) !~ '[[:space:]]'
            THEN
                candidate := substring(substr(body, next_position, 100) FROM '^[^[:space:]]+[[:space:]]');
                IF candidate IS NOT NULL THEN
                    next_position := next_position + length(candidate);
                END IF;
            END IF;
            position_index := next_position;
        END LOOP;

        doc_metadata := jsonb_build_object(
            'language', 'vi',
            'collection_mode', 'pilot',
            'quality_status', 'needs_review',
            'published_raw', COALESCE(d->>'published_raw', ''),
            'chunk_strategy', 'website-char-1000-overlap-150-v1',
            'chunk_count', jsonb_array_length(new_chunks)
        );

        -- Do not create duplicate copies if an article slug changes.
        IF EXISTS (
            SELECT 1 FROM public.knowledge_documents
            WHERE source_id = src.id AND external_id = ext_id
              AND source_url <> doc_url
        ) THEN
            RAISE EXCEPTION 'Article URL changed; review source before updating: %', ext_id;
        END IF;

        SELECT * INTO old_doc
        FROM public.knowledge_documents
        WHERE source_url = doc_url
        FOR UPDATE;

        IF old_doc.id IS NOT NULL AND (
            old_doc.source_id <> src.id OR old_doc.document_type <> 'html'
            OR old_doc.external_id IS DISTINCT FROM ext_id
        ) THEN
            RAISE EXCEPTION 'Existing article source/type/id mismatch';
        END IF;
        IF old_doc.id IS NOT NULL AND fetched < old_doc.fetched_at THEN
            RAISE EXCEPTION 'Stale article fetch: %', ext_id;
        END IF;

        same_doc := old_doc.id IS NOT NULL
            AND old_doc.content_hash = hash_value
            AND old_doc.title = doc_title
            AND old_doc.category = src.category
            AND old_doc.structured_content = structure
            AND old_doc.attachments = attachments_data
            AND (old_doc.published_at IS NOT DISTINCT FROM published);

        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'chunk_index', c.chunk_index,
            'section_title', c.section_title,
            'content', c.content,
            'metadata', c.metadata
        ) ORDER BY c.chunk_index), '[]'::jsonb)
        INTO old_chunks
        FROM public.knowledge_chunks c
        WHERE c.document_id = old_doc.id;

        previous_revision := '{}'::jsonb;

        IF same_doc AND old_chunks = new_chunks THEN
            doc_id := old_doc.id;
            action_name := 'skipped';
            skipped_n := skipped_n + 1;
            UPDATE public.knowledge_documents SET fetched_at = fetched WHERE id = doc_id;

        ELSIF same_doc THEN
            doc_id := old_doc.id;
            action_name := 'reindexed';
            reindexed_n := reindexed_n + 1;
            previous_revision := jsonb_build_object('document', to_jsonb(old_doc), 'chunks', old_chunks);
            UPDATE public.knowledge_documents
            SET metadata = metadata || jsonb_build_object(
                    'chunk_strategy', doc_metadata->>'chunk_strategy',
                    'chunk_count', jsonb_array_length(new_chunks)
                ),
                fetched_at = fetched, updated_at = CURRENT_TIMESTAMP
            WHERE id = doc_id;

        ELSE
            IF old_doc.id IS NULL THEN
                action_name := 'created';
                created_n := created_n + 1;
            ELSE
                action_name := 'updated';
                updated_n := updated_n + 1;
                previous_revision := jsonb_build_object('document', to_jsonb(old_doc), 'chunks', old_chunks);
            END IF;

            INSERT INTO public.knowledge_documents (
                source_id, external_id, title, source_url, category,
                document_type, content, structured_content, attachments,
                metadata, content_hash, published_at, fetched_at,
                verification_status, document_status, is_active
            )
            VALUES (
                src.id, ext_id, doc_title, doc_url, src.category,
                'html', body, structure, attachments_data,
                doc_metadata, hash_value, published, fetched,
                'pending', 'unknown', FALSE
            )
            ON CONFLICT (source_url) DO UPDATE SET
                title = EXCLUDED.title,
                category = EXCLUDED.category,
                content = EXCLUDED.content,
                structured_content = EXCLUDED.structured_content,
                attachments = EXCLUDED.attachments,
                metadata = EXCLUDED.metadata,
                content_hash = EXCLUDED.content_hash,
                published_at = EXCLUDED.published_at,
                fetched_at = EXCLUDED.fetched_at,
                verification_status = 'pending',
                document_status = 'unknown',
                is_active = FALSE,
                verified_at = NULL,
                effective_from = NULL,
                effective_until = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE knowledge_documents.id = old_doc.id
              AND knowledge_documents.source_id = EXCLUDED.source_id
              AND knowledge_documents.external_id = EXCLUDED.external_id
              AND knowledge_documents.document_type = 'html'
            RETURNING id INTO doc_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Concurrent article conflict: %', ext_id;
            END IF;
        END IF;

        IF action_name <> 'skipped' THEN
            DELETE FROM public.knowledge_chunks WHERE document_id = doc_id;
            INSERT INTO public.knowledge_chunks
                (document_id, chunk_index, section_title, content, metadata)
            SELECT doc_id, c.chunk_index, c.section_title, c.content, c.metadata
            FROM jsonb_to_recordset(new_chunks) AS c(
                chunk_index integer, section_title text, content text, metadata jsonb
            );
        END IF;

        INSERT INTO public.knowledge_sync_logs (
            source_id, sync_type, status,
            documents_found, documents_created, documents_updated,
            documents_skipped, documents_failed, metadata, started_at, finished_at
        ) VALUES (
            src.id, 'manual', 'success', 1,
            CASE WHEN action_name = 'created' THEN 1 ELSE 0 END,
            CASE WHEN action_name IN ('updated', 'reindexed') THEN 1 ELSE 0 END,
            CASE WHEN action_name = 'skipped' THEN 1 ELSE 0 END,
            0,
            jsonb_build_object(
                'document_id', doc_id::text, 'external_id', ext_id,
                'action', action_name, 'chunk_count', jsonb_array_length(new_chunks),
                'previous_revision', previous_revision
            ), started, clock_timestamp()
        ) RETURNING id INTO log_id;

        results := results || jsonb_build_array(jsonb_build_object(
            'document_id', doc_id::text, 'external_id', ext_id,
            'action', action_name, 'chunk_count', jsonb_array_length(new_chunks),
            'sync_log_id', log_id::text
        ));
    END LOOP;

    UPDATE public.knowledge_sources SET last_synced_at = clock_timestamp()
    WHERE id = src.id;

    RETURN jsonb_build_object(
        'success', true, 'source_id', src.id::text,
        'total_documents', jsonb_array_length(p),
        'created', created_n, 'updated', updated_n,
        'skipped', skipped_n, 'reindexed', reindexed_n,
        'documents', results
    );
END;
$$;

COMMIT;
