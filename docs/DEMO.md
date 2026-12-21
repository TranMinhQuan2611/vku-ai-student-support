# Kịch bản demo và kiểm thử cuối đồ án

Thời lượng gợi ý: 7–10 phút. Chuẩn bị tài khoản sinh viên và admin dùng cho demo; không chiếu thông tin đăng nhập, API key hoặc dữ liệu cá nhân.

## Chuẩn bị trước khi trình diễn

```bash
cd ~/vku-ai-student-support
docker compose ps
git status --short
```

Kiểm tra dịch vụ hoạt động ổn định; nếu PostgreSQL, OCR hoặc n8n vừa khởi động lại thì chờ chúng sẵn sàng. Kiểm tra Gemini RAG đã publish. Kiểm tra Tavily có cấu hình hợp lệ mà không in giá trị key. Xác minh tài liệu VKU định trình diễn vẫn còn phù hợp/hiệu lực; không dựa vào thông báo cũ sau khi đã hết hạn.

## Trình tự trình diễn

| Bước | Thao tác | Kết quả mong đợi |
|---|---|---|
| 1 | Mở trang sinh viên và đăng nhập | Hiện thông tin tài khoản và các chức năng của sinh viên |
| 2 | Hỏi “Xin chào” | Trợ lý phản hồi tự nhiên, không bịa nguồn |
| 3 | Tắt Internet, hỏi “Docker là gì?” rồi “Cho tôi một ví dụ” | Trả lời kiến thức chung và hiểu câu hỏi tiếp nối; nguồn mô hình được phân biệt |
| 4 | Tắt Internet, hỏi một nội dung cụ thể thuộc tài liệu VKU còn hiệu lực đã kiểm duyệt | Trả lời dựa trên tài liệu, có mã K và liên kết gốc |
| 5 | Bật Internet, hỏi “Docker Compose là gì? Hãy lập bảng mô tả các thành phần, cho ví dụ cấu hình YAML và trích dẫn nguồn tài liệu chính thức.” | Hiển thị bảng, khối code và mã W, ưu tiên tên miền Docker Docs |
| 6 | Mở lịch sử hội thoại | Xem câu hỏi, câu trả lời và nguồn đã lưu; định dạng Markdown phù hợp |
| 7 | Mở chức năng FAQ, nghe câu trả lời và yêu cầu hỗ trợ | Kiểm tra thao tác sử dụng; dùng yêu cầu thử nghiệm có nhãn `[DEMO]` nếu phải tạo bản ghi |
| 8 | Đăng nhập admin, mở Quản lý kho tri thức | Hiển thị tài liệu chờ duyệt và đã duyệt, xem bản gốc và nội dung trích xuất |
| 9 | Mở n8n Website Sync và Gemini RAG | Giải thích trigger, thu thập, RAG, kiểm tra nguồn và trả kết quả; không mở cấu hình credentials |

Nếu cần trình diễn tài liệu bảo hiểm 2027 đã từng duyệt, chỉ dùng khi xác minh thông báo còn hiệu lực tại thời điểm demo. Không đọc số tiền từ tài liệu hết hạn hoặc thay thế văn bản gốc bằng câu trả lời AI.

## Kiểm tra tổng thể cơ sở dữ liệu

```bash
docker exec vku-postgres psql -U vku_user -d vku_student_support \
-c "SELECT document_type, verification_status, COUNT(*) FROM knowledge_documents GROUP BY 1,2;" \
-c "SELECT grounding_status, COUNT(*) FROM chat_history GROUP BY 1;" \
-c "SELECT sync_type, status, COUNT(*) FROM knowledge_sync_logs WHERE metadata->>'collector' = 'website-v2' GROUP BY 1,2;"
```

Kiểm tra log đồng bộ có `scheduled | success` nếu muốn xác nhận chế độ tự động. Nếu chỉ có `manual | success`, trung thực trình bày rằng workflow đã hỗ trợ lịch nhưng hệ thống mới xác minh đồng bộ thủ công. Đừng sửa cột trạng thái hoặc tạo log giả để minh chứng.

## Câu hỏi vấn đáp nhanh

- **n8n làm gì?** Điều phối quy trình nhận câu hỏi, truy xuất dữ liệu, gọi AI, kiểm tra định dạng/trích dẫn và trả kết quả; đồng thời thu thập dữ liệu từ website và PDF.
- **RAG khác hỏi Gemini trực tiếp thế nào?** RAG cung cấp đoạn dữ liệu phù hợp đã kiểm duyệt để mô hình trả lời theo căn cứ của VKU. Câu hỏi kiến thức tổng quát có thể dùng kiến thức mô hình; câu hỏi cần thông tin bên ngoài có thể dùng Tavily.
- **Nguồn F, K, W là gì?** F là FAQ, K là kho tri thức đã kiểm duyệt, W là nguồn Internet lấy trong lần tìm kiếm hiện tại. W không đồng nghĩa với nhà trường đã duyệt.
- **Khi không tìm được thông tin thì sao?** Trợ lý hỏi làm rõ hoặc thông báo chưa đủ căn cứ; đề nghị người dùng gửi yêu cầu hỗ trợ khi phù hợp.
- **Vì sao Docker?** Tách frontend, backend, PostgreSQL, n8n và OCR thành các dịch vụ; thuận tiện cấu hình, triển khai và quản lý môi trường.
- **Giới hạn hiện tại?** Dữ liệu còn cần kiểm duyệt, tìm kiếm bên ngoài phụ thuộc dịch vụ/mạng, AI có thể diễn giải sai, lịch tự động cần xác nhận bằng log; chưa triển khai công khai và chưa kiểm toán bảo mật toàn bộ.

## Checklist trước khi nộp

- [ ] Kiểm tra đăng nhập, lịch sử, FAQ, hỗ trợ, TTS trên bản đang triển khai.
- [ ] Kiểm tra lại 1 câu RAG từ tài liệu có hiệu lực và 1 câu Internet có nguồn.
- [ ] Xác nhận/ghi rõ trạng thái lịch đồng bộ tự động.
- [ ] README và cấu hình mẫu khớp phiên bản hiện tại; không commit .env thật.
- [ ] Kiểm tra git sạch, workflow export đúng phiên bản, không chứa credentials hoặc pinned data.
