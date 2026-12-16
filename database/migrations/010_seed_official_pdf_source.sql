-- VKU AI Student Support
-- Migration 010
-- Register official VKU training regulation PDF source

BEGIN;

INSERT INTO knowledge_sources (
    name,
    base_url,
    source_url,
    category,
    source_type,
    description,
    is_active,
    sync_enabled,
    sync_interval_minutes
)
VALUES (
    'Quy chế đào tạo VKU (PDF)',
    'https://daotao.vku.udn.vn/',
    'https://daotao.vku.udn.vn/uploads/2023/07/21/1689930617_Quy%20ch%E1%BA%BF%20%C4%91%C3%A0o%20t%E1%BA%A1o%20VKU.pdf',
    'Quy chế đào tạo',
    'pdf',
    'Tài liệu PDF Quy chế đào tạo VKU từ Cổng đào tạo chính thức, phục vụ thu thập và kiểm duyệt kho tri thức.',
    FALSE,
    FALSE,
    1440
)
ON CONFLICT (source_url) DO NOTHING;

COMMIT;