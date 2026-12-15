# Hướng dẫn sử dụng Scene-Search trên AWS

Hướng dẫn này áp dụng cho VM AWS EC2 đã triển khai Scene-Search, được kiểm tra ngày 14/12/2026. Nếu IP, tên project hoặc volume thay đổi, kiểm tra lại trên VM trước khi dùng lệnh.

## 1. Thông tin hệ thống

| Thành phần | Cấu hình hiện tại |
|---|---|
| Thư mục project trên VM | `~/Scene-Search` |
| Nhánh Git | `dev` |
| Docker Compose project | `scenesearch-aws` |
| Compose files | `docker-compose.yml` và `docker-compose.aws-volumes.yml` |
| PostgreSQL volume | `scenesearch-final-postgres` |
| Qdrant volume | `scenesearch-final-qdrant` |
| MinIO volume | `scenesearch-aws_minio_data` |
| Hugging Face cache | `scenesearch-aws_huggingface_cache` |
| Privacy weights cache | `scenesearch-aws_privacy_weights_cache` |
| Frontend | `0.0.0.0:80` |
| API, Qdrant, MinIO | Chỉ bind trên `127.0.0.1` của VM |
| IP được kiểm tra | `13.236.182.170` |

Địa chỉ truy cập hiện tại: **http://13.236.182.170**. IP public có thể thay đổi khi EC2 dừng và khởi động lại nếu không gắn Elastic IP; kiểm tra lại trong AWS Console.

> Hai file Compose đều cần thiết trên VM này: file `docker-compose.aws-volumes.yml` trỏ PostgreSQL và Qdrant tới các volume đã restore. Dùng thiếu file hoặc sai project name có thể tạo stack khác với dữ liệu trống.

## 2. Kết nối SSH

Chạy trên **máy cá nhân**, thay đường dẫn key và IP nếu khác:

```bash
chmod 600 ~/.ssh/key-in-ubuntu.pem
ssh -i ~/.ssh/key-in-ubuntu.pem ubuntu@13.236.182.170
```

Nếu SSH timeout, kiểm tra EC2 đang chạy, public IP, kết nối mạng và inbound rule SSH TCP 22 trong Security Group. Chỉ cấp quyền SSH cho IP cần quản trị. Không gửi hoặc chia sẻ private key.

Các lệnh từ mục 3 trở đi chạy trên **VM AWS**, trừ khi ghi khác.

## 3. Chuẩn bị lệnh Compose

Chạy mỗi khi mở terminal SSH mới:

```bash
cd ~/Scene-Search

SS_COMPOSE=(
  docker compose
  --env-file app/.env
  -p scenesearch-aws
  -f docker-compose.yml
  -f docker-compose.aws-volumes.yml
)
```

`SS_COMPOSE` là biến mảng của Bash, chỉ tồn tại trong terminal hiện tại. Ví dụ `"${SS_COMPOSE[@]}" ps` tương đương gọi Docker Compose với đầy đủ các tham số trên.

## 4. Kiểm tra, khởi động và dừng

```bash
# Xem tất cả container, trạng thái và port
"${SS_COMPOSE[@]}" ps -a

# Khởi động stack, tạo container nếu cần
"${SS_COMPOSE[@]}" up -d

# Dừng stack và giữ container, dữ liệu
"${SS_COMPOSE[@]}" stop

# Khởi động lại các container đã được tạo và dừng
"${SS_COMPOSE[@]}" start

# Khởi động lại toàn bộ hoặc một dịch vụ
"${SS_COMPOSE[@]}" restart
"${SS_COMPOSE[@]}" restart worker
```

`stop` và `start` không xóa volumes. Các container được cấu hình restart policy phù hợp trong Compose; sau khi VM khởi động lại, kiểm tra lại bằng `ps -a` và các bước bên dưới. Dừng EC2 là thao tác riêng trong AWS Console, không phải `docker compose stop`.

**Không dùng `down --volumes`, `docker volume rm` hoặc `docker system prune --volumes` nếu muốn giữ dữ liệu.** Không dọn build cache/images tùy tiện khi chưa xác nhận tác động.

## 5. Theo dõi log và tài nguyên

```bash
# Xem log; Ctrl+C để thoát mà không dừng container
"${SS_COMPOSE[@]}" logs -f --tail 100
"${SS_COMPOSE[@]}" logs -f --tail 100 api
"${SS_COMPOSE[@]}" logs -f --tail 100 worker
"${SS_COMPOSE[@]}" logs -f --tail 100 embedding-api
"${SS_COMPOSE[@]}" logs -f --tail 100 qdrant

# Xem GPU, bộ nhớ, ổ đĩa và Docker
nvidia-smi
free -h
df -h /
docker system df
```

Ổ VM được kiểm tra còn khoảng 15 GiB ngày 14/12/2026. Giá trị thay đổi khi ingest hoặc build; kiểm tra thực tế và tăng dung lượng trước khi đầy. Các số image và build cache trong `docker system df` có thể dùng chung layer, không cộng trực tiếp để suy ra dung lượng ổ đĩa.

## 6. Kiểm tra ứng dụng và model

```bash
# Frontend và API trên VM
curl -I http://127.0.0.1/
curl -fsS http://127.0.0.1:8000/health

# Xem model đang load hay gặp lỗi
"${SS_COMPOSE[@]}" logs --tail 100 embedding-api
```

`/health` xanh chỉ cho biết service phản hồi, không đảm bảo model đã load. Lệnh dưới đây kiểm tra `/model/status` với key trong container mà không in key ra terminal:

```bash
"${SS_COMPOSE[@]}" exec -T embedding-api python -c '
import os, urllib.request
request = urllib.request.Request(
    "http://127.0.0.1:8001/model/status",
    headers={"X-API-Key": os.getenv("QWEN_EMBEDDING_API_KEY", "")},
)
print(urllib.request.urlopen(request, timeout=10).read().decode())
'
```

Chờ `state` là `ready` trước khi thử search/ingestion. Nếu lỗi, xem log và `nvidia-smi`; không xóa cache model khi chưa xác định nguyên nhân.

Kiểm tra collection và số point Qdrant:

```bash
curl -fsS http://127.0.0.1:6333/collections/scene_chunks | python3 -m json.tool
```

Sau migration, collection từng báo `grey` dù một truy vấn search thành công; trạng thái này cần tiếp tục theo dõi, không mặc định coi là khỏe hoàn toàn.

Thử search qua frontend/API:

```bash
curl -sS http://127.0.0.1/api/v1/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"cars on a road","mode":"qwen_caption_rrf","limit":3,"min_score":0}'
```

`min_score: 0` tắt cutoff cho truy vấn kiểm tra này. Kết quả phụ thuộc dữ liệu và model; HTTP thành công không tự chứng minh chất lượng tìm kiếm.

## 7. Cập nhật code và cấu hình

```bash
cd ~/Scene-Search
git status
git branch --show-current
git pull --ff-only
```

Kiểm tra trạng thái Git trước khi pull; không dùng `reset --hard` để bỏ qua thay đổi. File `docker-compose.aws-volumes.yml` là file cấu hình riêng trên VM, cần giữ lại.

Sau khi nạp lại biến `SS_COMPOSE` ở mục 3 nếu cần:

```bash
# Build lại sau khi cập nhật code, rồi khởi động
"${SS_COMPOSE[@]}" up -d --build
"${SS_COMPOSE[@]}" ps -a
```

Build có thể cần nhiều dung lượng và có thể thay đổi dependency; kiểm tra `df -h /` trước, sau đó xem log, model status và thử search. Không commit `app/.env` hoặc đưa secret vào log/tin nhắn.

Khi sửa `app/.env`, dùng `"${SS_COMPOSE[@]}" up -d` để Compose áp dụng cấu hình và recreate các container bị ảnh hưởng; `restart` không nạp lại môi trường container. Thay đổi thông số khởi tạo PostgreSQL/MinIO trên volume đã có dữ liệu cần được xử lý riêng.

## 8. Truy cập từ bên ngoài

Frontend hiện bind cổng 80 trên mọi interface. Security Group phải cho phép inbound TCP 80 từ nguồn được phép, và VM phải đang chạy. Kiểm tra bind trên VM:

```bash
"${SS_COMPOSE[@]}" port frontend 80
```

Truy cập hiện tại là **HTTP, chưa có HTTPS**. Dữ liệu đăng nhập gửi qua HTTP không được TLS mã hóa. Không dùng mật khẩu quan trọng qua Internet; cấu hình domain, reverse proxy và chứng chỉ TLS trước khi chia sẻ rộng hoặc đăng nhập an toàn. Chỉ mở port 443 trong Security Group không tự tạo HTTPS.

Trình duyệt upload video bằng URL ký của MinIO. Endpoint public MinIO hiện chưa được cấu hình cho người dùng từ Internet, vì vậy upload từ xa có thể không hoạt động dù trang và search mở được. Cần endpoint MinIO truy cập được qua HTTPS và kiểm thử upload trước khi dùng tính năng này từ bên ngoài. Không mở trực tiếp PostgreSQL, Redis, Qdrant hoặc MinIO ra Internet chỉ để truy cập giao diện.

### Truy cập qua SSH tunnel

Trên **máy cá nhân**:

```bash
ssh -i ~/.ssh/key-in-ubuntu.pem \
  -L 5173:127.0.0.1:80 \
  -L 9000:127.0.0.1:9000 \
  ubuntu@13.236.182.170
```

Giữ terminal mở rồi vào `http://localhost:5173` trên chính máy cá nhân đó. Tunnel 9000 phục vụ endpoint MinIO `localhost:9000` khi cấu hình tương ứng. Không chia sẻ private key cho người khác.

## 9. Dữ liệu và sao lưu

- PostgreSQL lưu thông tin ứng dụng và metadata.
- Qdrant lưu vector embedding và payload phục vụ tìm kiếm.
- MinIO lưu video và các object liên quan.
- Cache model có thể tải lại, nhưng không thay thế cho các volume dữ liệu trên.

Các volume AWS độc lập với máy local; thay đổi mới không tự đồng bộ giữa hai máy. File trong `~/scenesearch-migration-20261213` và `~/scenesearch-migration-final-20261213` là snapshot trong lần chuyển trước, không tự cập nhật. Không coi chúng là backup hiện hành sau khi AWS nhận thêm dữ liệu.

Trước khi sao lưu hoặc chuyển hệ thống, lập kế hoạch nhất quán cho cả PostgreSQL, Qdrant và MinIO; không sao chép thô các volume đang ghi. Không tự xóa snapshot hoặc volume cũ trước khi xác nhận bản backup và phạm vi cần giữ.
