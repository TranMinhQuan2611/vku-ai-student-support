-- VKU AI Student Support
-- Migration 009
-- Register official VKU knowledge sources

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
VALUES
(
    'Cổng đào tạo VKU',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/',
    'Đào tạo',
    'website',
    'Cổng thông tin đào tạo chính thức của VKU',
    FALSE, FALSE, 1440
),
(
    'Thông báo Công tác sinh viên',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/vku-thong-bao-ctsv',
    'Công tác sinh viên',
    'website',
    'Thông báo học bổng, chính sách và hỗ trợ sinh viên',
    FALSE, FALSE, 1440
),
(
    'Thông báo Tài vụ',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/vku-thong-bao-tai-vu',
    'Học phí',
    'website',
    'Thông báo học phí và các khoản thu',
    FALSE, FALSE, 1440
),
(
    'Thông báo Khảo thí',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/vku-thong-bao-khao-thi',
    'Khảo thí',
    'website',
    'Thông báo lịch thi và quy định thi',
    FALSE, FALSE, 1440
),
(
    'Thông báo chung',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/vku-thong-bao-chung',
    'Thông báo chung',
    'website',
    'Các thông báo chung dành cho sinh viên',
    FALSE, FALSE, 1440
),
(
    'Quy chế và quy định',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/quyche-quydinh/',
    'Quy chế đào tạo',
    'website',
    'Quy chế và quy định của nhà trường',
    FALSE, FALSE, 1440
),
(
    'Chương trình đào tạo',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/ctdt',
    'Chương trình đào tạo',
    'website',
    'Thông tin chương trình đào tạo các ngành',
    FALSE, FALSE, 1440
),
(
    'Kế hoạch năm học',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/ke-hoach-nam',
    'Kế hoạch học tập',
    'website',
    'Kế hoạch đào tạo và năm học',
    FALSE, FALSE, 1440
),
(
    'Lịch thi',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/lich-thi',
    'Khảo thí',
    'website',
    'Thông tin lịch thi công khai',
    FALSE, FALSE, 1440
),
(
    'Thời khóa biểu',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/thoi-khoa-bieu',
    'Lịch học',
    'website',
    'Thông tin thời khóa biểu công khai',
    FALSE, FALSE, 1440
),
(
    'Biểu mẫu sinh viên',
    'https://daotao.vku.udn.vn',
    'https://daotao.vku.udn.vn/bieu-mau',
    'Thủ tục sinh viên',
    'website',
    'Biểu mẫu và thủ tục hành chính dành cho sinh viên',
    FALSE, FALSE, 1440
)
ON CONFLICT (source_url) DO NOTHING;

COMMIT;
