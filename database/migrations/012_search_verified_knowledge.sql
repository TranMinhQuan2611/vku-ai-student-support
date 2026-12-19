BEGIN;

CREATE OR REPLACE FUNCTION public.search_verified_knowledge(
    p_question text,
    p_limit integer DEFAULT 8
)
RETURNS TABLE (
    chunk_id text,
    document_id text,
    title text,
    source_url text,
    category text,
    section_title text,
    page_number text,
    content text,
    score double precision
)
LANGUAGE sql
STABLE
AS $$
    WITH terms AS (
        SELECT DISTINCT term
        FROM regexp_split_to_table(
            lower(unaccent(left(COALESCE(p_question, ''), 500))),
            '[^[:alnum:]]+'
        ) AS t(term)
        WHERE length(term) >= 2
          AND term NOT IN (
              'toi', 'em', 'minh', 'cho', 'hoi',
              'cua', 'co', 'la', 'gi', 'nhu',
              'nao', 'bao', 'nhieu', 'duoc', 'va',
              'mot', 'nhung', 'cac', 'hay'
          )
        ORDER BY term
        LIMIT 24
    ),
    search_query AS (
        SELECT
            to_tsquery(
                'simple',
                string_agg(quote_literal(term), ' | ' ORDER BY term)
            ) AS query,
            COUNT(*) AS term_count
        FROM terms
    )
    SELECT
        c.id::text,
        d.id::text,
        d.title,
        d.source_url,
        d.category::text,
        c.section_title,
        c.metadata->>'page_number',
        c.content,
        (
            matches.matched_count::double precision / q.term_count
            + ts_rank_cd(c.search_vector, q.query, 32)
        )::double precision AS score
    FROM public.knowledge_chunks c
    JOIN public.knowledge_documents d ON d.id = c.document_id
    JOIN public.knowledge_sources s ON s.id = d.source_id
    CROSS JOIN search_query q
    CROSS JOIN LATERAL (
        SELECT COUNT(*) AS matched_count
        FROM terms t
        WHERE c.search_vector @@ plainto_tsquery('simple', t.term)
    ) matches
    WHERE s.is_active = TRUE
      AND d.is_active = TRUE
      AND d.verification_status = 'verified'
      AND d.document_status = 'current'
      AND (
          d.effective_from IS NULL
          OR d.effective_from <=
             timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)::date
      )
      AND (
          d.effective_until IS NULL
          OR d.effective_until >=
             timezone('Asia/Ho_Chi_Minh', CURRENT_TIMESTAMP)::date
      )
      AND q.term_count > 0
      AND c.search_vector @@ q.query
      AND matches.matched_count >= LEAST(2, q.term_count)
    ORDER BY score DESC, c.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 8), 1), 12);
$$;

COMMIT;
