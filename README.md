# VKU AI Student Support

Trợ lý AI hỗ trợ sinh viên Trường Đại học Công nghệ Thông tin và Truyền thông Việt – Hàn (VKU). Dự án học tập kết hợp tự động hóa n8n, Google Gemini, kho tri thức có kiểm duyệt và tìm kiếm Internet. Hệ thống không phải kênh thông báo chính thức của nhà trường.

## 1. Chức năng

**Sinh viên:** đăng ký, đăng nhập, đăng xuất; hỏi đáp bằng tiếng Việt; trò chuyện theo ngữ cảnh gần nhất; xem FAQ, lịch sử và nguồn tham khảo; nghe câu trả lời; gửi yêu cầu hỗ trợ. Giao diện hiển thị Markdown, bảng và khối mã.

**Quản trị viên:** quản lý FAQ và yêu cầu hỗ trợ; xem và đối chiếu tài liệu thu thập; ghi nhận kiểm duyệt, ngày hiệu lực; phê duyệt/kích hoạt hoặc từ chối/ngừng sử dụng tài liệu RAG.

**Trợ lý AI:**

- FAQ và tìm kiếm đoạn dữ liệu đã được kiểm duyệt trong PostgreSQL (RAG).
- Google Gemini tạo câu trả lời dựa trên ngữ cảnh và nguồn phù hợp.
- Nếu cần và sinh viên cho phép, backend tìm kiếm Internet bằng Tavily. AI tổng hợp các trích đoạn trả về và hệ thống hiển thị liên kết nguồn thật.
- Hỗ trợ kiến thức tổng quát, chào hỏi, câu hỏi tiếp nối, yêu cầu làm rõ và phản hồi khi thiếu căn cứ.
- Ưu tiên website VKU với câu hỏi về trường; giới hạn về tên miền tài liệu chính thức đã nhận diện đối với một số chủ đề kỹ thuật.
- Phân biệt rõ tài liệu được kiểm duyệt, nguồn Internet chưa kiểm duyệt và kiến thức mô hình.

## 2. Công nghệ và kiến trúc

| Thành phần | Công nghệ |
|---|---|
| Frontend | React, Vite, Nginx, React Markdown, remark-gfm |
| Backend | Node.js, Express |
| Cơ sở dữ liệu | PostgreSQL 16 |
| Tự động hóa | n8n |
| AI | Google Gemini |
| Tìm kiếm Internet | Tavily Search API |
| OCR | Dịch vụ Python chạy trong container riêng |
| Text-to-Speech | Dịch vụ TTS phía backend (gTTS) |
| Triển khai | Docker, Docker Compose trên Ubuntu |
| Mã nguồn | Git, GitHub |

```mermaid
flowchart TD
    U[Sinh viên / Quản trị viên] --> F[React + Nginx]
    F --> B[Express API]
    B --> P[(PostgreSQL)]
    B --> N[n8n Gemini RAG]
    N --> P
    N --> G[Google Gemini]
    B --> T[Tavily Search API]
    T --> B
    C[n8n thu thập website và PDF] --> V[Website VKU]
    C --> O[Dịch vụ OCR]
    C --> P
    A[Kiểm duyệt tài liệu] --> P
```

Backend kiểm tra các mã nguồn mà AI trích dẫn trước khi trả kết quả và lưu lịch sử. Khi cần tìm kiếm Internet, backend có thể gọi workflow Gemini lần thứ hai với kết quả Tavily; không dùng URL tự tạo của mô hình làm nguồn đáng tin cậy.

### Các dịch vụ

| Service | Container | Địa chỉ trên máy chủ |
|---|---|---|
| frontend | vku-frontend | http://localhost:8080 |
| backend | vku-backend | http://localhost:3001 |
| n8n | vku-n8n | http://localhost:5678 |
| postgres | vku-postgres | localhost:5432 |
| ocr-service | vku-ocr-service | Cổng nội bộ 8000 |

Các cổng đã công bố trong cấu hình đang được giới hạn về loopback của máy chủ. Chưa triển khai truy cập công khai hoặc HTTPS.

## 3. Cấu trúc repository

```text
vku-ai-student-support/
├── backend/
│   ├── server.js
│   └── scripts/create-admin.js
├── frontend/
│   ├── src/pages/
│   └── src/components/
├── database/
│   ├── schema.sql
│   └── migrations/          # 001 đến 017
├── ocr-service/
├── n8n/
│   ├── vku-gemini-rag-workflow.json
│   ├── vku-official-website-sync.json
│   ├── vku-official-pdf-collector.json
│   ├── vku-official-data-collector.json
│   └── VKU AI - Student Question Processing.json
├── docs/DEMO.md
├── .env.example
├── compose.yaml
└── README.md
```

## 4. Cài đặt và cấu hình

Yêu cầu: Ubuntu hoặc môi trường Linux tương thích, Git, Docker Engine, Docker Compose; Node.js/npm nếu build hoặc phát triển ngoài Docker. Cần có tài khoản và thông tin xác thực Google Gemini; Tavily tùy chọn cho chức năng tìm kiếm Internet.

### 4.1. Tải mã nguồn

```bash
git clone https://github.com/TranMinhQuan2611/vku-ai-student-support.git
cd vku-ai-student-support
```

### 4.2. Tạo cấu hình riêng

Chỉ tạo `.env` nếu chưa tồn tại.

```bash
if [ ! -e .env ]; then cp .env.example .env; fi
chmod 600 .env
nano .env
```

| Biến | Ý nghĩa |
|---|---|
| POSTGRES_PASSWORD | Mật khẩu PostgreSQL; đặt bí mật riêng khi cài mới |
| SESSION_SECRET | Bí mật phiên đăng nhập; tạo chuỗi ngẫu nhiên dài, không dùng giá trị mẫu |
| TAVILY_API_KEY | API key Tavily; có thể để trống nếu không dùng Internet search |

Có thể tạo từng bí mật mới bằng `openssl rand -hex 32` trên máy cá nhân, nếu đã cài OpenSSL. Không chia sẻ giá trị thật. Không đưa `.env` hoặc credentials của n8n lên GitHub. Với hệ thống đang sử dụng, giữ mật khẩu cơ sở dữ liệu và SESSION_SECRET hiện có; sửa biến môi trường không đồng nghĩa với đổi mật khẩu trên database đã khởi tạo.

### 4.3. Khởi tạo PostgreSQL — chỉ cho cài đặt mới, database trống

Compose hiện không gắn script vào `docker-entrypoint-initdb.d`, vì vậy cần khởi tạo schema/migration riêng. **Không chạy phần này trên hệ thống đã có dữ liệu.**

```bash
docker compose up -d postgres
docker compose ps
```

Đợi PostgreSQL đạt trạng thái khỏe mạnh. Từ thư mục gốc repository, thực hiện:

```bash
(
  set -e
  tables=$(docker exec vku-postgres psql -U vku_user -d vku_student_support -Atc \
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")
  if [ "$tables" != "0" ]; then
    echo "Database không trống hoặc chưa truy cập được; dừng khởi tạo."
    exit 1
  fi
  docker exec -i vku-postgres psql -U vku_user -d vku_student_support -v ON_ERROR_STOP=1 < database/schema.sql
  for migration in database/migrations/*.sql; do
    echo "Apply: $migration"
    docker exec -i vku-postgres psql -U vku_user -d vku_student_support -v ON_ERROR_STOP=1 < "$migration"
  done
)
```

Chạy lần lượt theo số thứ tự của migration. Nếu lỗi, dừng, xem lỗi và kiểm tra trạng thái hiện tại trước khi tiếp tục; không chạy lại tất cả một cách tùy ý. Hệ thống phát triển hiện tại đã có schema/migration đến 017; quy trình khởi tạo từ database hoàn toàn mới chưa được kiểm thử lại trên máy sạch sau mốc cuối.

### 4.4. Khởi động các dịch vụ

```bash
docker compose up -d --build
docker compose ps
```

Mở n8n ở http://localhost:5678, thiết lập tài khoản người quản trị n8n nếu cài mới.

### 4.5. Cấu hình workflow n8n

Import các JSON từ thư mục `n8n/` trên giao diện n8n:

| Workflow | Mục đích |
|---|---|
| vku-gemini-rag-workflow.json | Workflow hỏi đáp chính, hỗ trợ RAG, hội thoại, kết quả Internet |
| vku-official-pdf-collector.json | Thu thập PDF, OCR và lưu đoạn dữ liệu |
| vku-official-website-sync.json | Đồng bộ các nhóm thông báo VKU, chạy thủ công hoặc theo lịch |
| vku-official-data-collector.json | Collector ở mốc trước, giữ để tham khảo |
| VKU AI - Student Question Processing.json | Workflow xử lý câu hỏi ở mốc trước, giữ để tham khảo |

Gán credentials PostgreSQL vào các node cần SQL: host `postgres` trong mạng Compose, port `5432`, database `vku_student_support`, user `vku_user` và mật khẩu trong cấu hình riêng. Tạo credential Google Gemini trong n8n rồi gán cho node Google Gemini Chat Model theo API key của bạn. Kiểm tra URL OCR nội bộ trong workflow PDF. Các export không lưu credentials thực tế.

Publish workflow Gemini RAG và kiểm tra đường dẫn production webhook `/webhook/student-ai-gemini` khớp với `N8N_WEBHOOK_URL` của backend. Để đồng bộ website tự động, publish workflow Website Sync và kiểm tra node Website Hourly Schedule. Nguồn phải bật đồng bộ và đến hạn chạy; không bật đồng thời collector cũ dùng cùng nguồn nếu không cần.

Tạo tài khoản quản trị viên ứng dụng bằng script `backend/scripts/create-admin.js` (khác với tài khoản n8n); kiểm tra cách nhận tham số của chính script trước khi chạy trong backend container, không dùng mật khẩu mặc định hoặc đưa mật khẩu lên repository. Quy trình tạo tài khoản mới từ đầu chưa được thử lại ở mốc tài liệu này.

## 5. Sử dụng hệ thống

- Sinh viên: http://localhost:8080
- Đăng nhập: http://localhost:8080/student/login
- Đăng ký: http://localhost:8080/student/register
- Quản trị viên: http://localhost:8080/admin/login
- Dashboard quản trị: http://localhost:8080/admin/dashboard

Trong chat, bật/tắt **Tìm Internet khi cần** tùy nhu cầu. Khi bật, từ khóa truy vấn có thể gửi đến dịch vụ tìm kiếm bên ngoài. Không nhập mật khẩu, mã OTP hoặc thông tin riêng tư vào câu hỏi. Bộ nhận diện thông tin nhạy cảm chỉ mang tính hỗ trợ, không thay thế việc tự bảo vệ dữ liệu.

### Các trạng thái nguồn

| grounding_status | Ý nghĩa |
|---|---|
| cited | Có nguồn FAQ (F) hoặc đoạn kho tri thức (K) được hệ thống chấp nhận |
| web | Có nguồn Internet (W), chưa được quản trị viên kiểm duyệt |
| general | Kiến thức mô hình, chưa đối chiếu nguồn ngoài |
| conversation | Lời chào, cảm ơn hoặc hội thoại thông thường |
| clarification | Cần làm rõ câu hỏi |
| insufficient | Chưa đủ căn cứ để trả lời |
| legacy | Bản ghi từ phiên bản cũ |

Trích dẫn đúng mã nguồn không đảm bảo mọi suy luận của AI là chính xác. Đối chiếu tài liệu gốc khi cần thông tin quan trọng.

## 6. Thu thập và quản lý kho tri thức

1. Chạy workflow PDF hoặc Website Sync phù hợp.
2. Tài liệu được lưu trong PostgreSQL và chia thành các đoạn phục vụ truy xuất RAG. Nội dung giống nhau được xử lý để tránh tạo bản ghi trùng.
3. Dữ liệu mới ở trạng thái chờ duyệt, chưa kích hoạt RAG.
4. Admin mở tài liệu gốc, đối chiếu nội dung trích xuất (đặc biệt PDF/OCR), kiểm tra hiệu lực, nhập ghi chú rồi xác nhận kiểm duyệt.
5. Chỉ phê duyệt tài liệu đủ căn cứ. Tài liệu đã hết hạn hoặc thay đổi cần kiểm tra lại; không duyệt hàng loạt thông báo chưa xác minh.

Kiểm tra dữ liệu và kết quả đồng bộ:

```bash
docker exec vku-postgres psql -U vku_user -d vku_student_support \
-c "SELECT document_type, verification_status, COUNT(*) FROM knowledge_documents GROUP BY 1,2;" \
-c "SELECT grounding_status, COUNT(*) FROM chat_history GROUP BY 1;" \
-c "SELECT sync_type, status, COUNT(*) FROM knowledge_sync_logs WHERE metadata->>'collector' = 'website-v2' GROUP BY 1,2;"
```

`scheduled | success` chỉ được ghi nhận khi một lần đồng bộ theo lịch đã hoàn thành thực tế. Node lịch chạy mỗi giờ và lựa chọn nguồn đủ điều kiện theo `sync_enabled`, thời điểm đồng bộ gần nhất và `sync_interval_minutes`.

## 7. Phát triển, kiểm thử và vận hành

```bash
node --check backend/server.js
(cd frontend && npm ci && npm run build)
docker compose up -d --build --no-deps backend frontend
docker compose ps
```

Xem log khi cần:

```bash
docker logs --tail 40 vku-backend
docker logs --tail 40 vku-n8n
```

Kiểm tra dependency frontend bằng `cd frontend && npm audit`. Không chạy cập nhật cưỡng bức khi chưa đánh giá ảnh hưởng và kiểm thử lại. Khi tắt hệ thống dùng `docker compose stop`; tránh xóa volume dữ liệu.

Workflow thay đổi cần export JSON mới, kiểm tra đúng phiên bản/mốc, loại bỏ credentials và pinned data trước khi commit. Không export secret hoặc lịch sử thực thi chứa dữ liệu người dùng.

## 8. Trạng thái kiểm thử ghi nhận ngày 21/12/2026

- Đã kiểm thử thực tế đăng nhập sinh viên, hội thoại đa chế độ, ngữ cảnh, trích nguồn FAQ, Tavily và RAG tài liệu VKU đã duyệt.
- Đã kiểm thử admin kích hoạt tài liệu, truy xuất nguồn K từ PostgreSQL, nguồn W từ Internet và hiển thị bảng/code Markdown.
- Đã kiểm tra lưu trạng thái và nguồn vào lịch sử PostgreSQL.
- Docker đã triển khai 5 dịch vụ trên máy phát triển.
- Kho tri thức: 11 tài liệu (1 HTML đã duyệt, 9 HTML và 1 PDF chờ duyệt), 96 đoạn tại lần thống kê gần nhất.
- Website Sync có 4 lần chạy thủ công thành công; lịch tự động đã xây dựng nhưng chưa có log `scheduled | success` trong kết quả thống kê hiện có.
- Frontend build thành công; npm audit frontend báo 0 lỗ hổng tại lần kiểm tra ngày 21/12/2026. Có cảnh báo kích thước bundle lớn hơn 500 kB. Đây không phải xác nhận an toàn toàn hệ thống.
- Phần FAQ/RAG chỉ được dùng như tiện ích hỗ trợ, không thay thế quy định chính thức. Tài liệu chưa được duyệt không được coi là đã xác minh.
- Chưa triển khai công khai, chưa kiểm toán bảo mật toàn hệ thống, chưa nghiệm thu việc cài mới toàn bộ từ đầu.
- Xem [kịch bản demo và checklist kiểm thử](docs/DEMO.md).

## 9. Mã nguồn và mục đích

Repository: [TranMinhQuan2611/vku-ai-student-support](https://github.com/TranMinhQuan2611/vku-ai-student-support). Nhánh phát triển: `main`.

Dự án phục vụ học tập và nghiên cứu; không thu thập dữ liệu từ khu vực yêu cầu đăng nhập khi chưa được phép. Giữ riêng dữ liệu cá nhân, secret, bản sao lưu và cấu hình môi trường; không đưa chúng lên mạng công khai.
