# SceneSearch Docker local / GPU VM

Dùng duy nhất `docker-compose.yml`. Tất cả `make local-up`, `make docker-up` và các alias deploy đều trỏ tới cùng stack source-build. Project mặc định là `scenesearch-local`, giữ nguyên volume Postgres, Redis, MinIO, Qdrant, model cache và privacy weights.

## Khởi động

Giữ file `app/.env` hiện có; chỉ sao chép `app/.env.example` nếu chưa có cấu hình. Chọn model/device và collection trong env, không sửa logic search trong Compose.

```bash
make config-check PYTHON=/path/to/python
make docker-up
make local-admin
```

Lệnh tương đương:

```bash
docker compose --env-file app/.env up -d --build
docker compose --env-file app/.env ps
docker compose --env-file app/.env logs --tail 100 embedding-api api worker
```

- UI: http://localhost:5173; đổi `HTTP_PORT` nếu cần.
- API: http://localhost:8000, OpenAPI tại `/docs`.
- Embedding API: http://localhost:8001; kiểm tra `/model/status` với API key nếu đã cấu hình. `/health` có thể xanh trong lúc model đang tải; chỉ `state=ready` mới xác nhận sẵn sàng inference.
- MinIO console: http://localhost:9001; Qdrant: http://localhost:6333/dashboard.
- Postgres và Redis nằm trong Docker network, không publish port ra host.

`HTTP_BIND_ADDRESS` mặc định `127.0.0.1`. Để truy cập UI từ máy khác, cấu hình địa chỉ bind trong `app/.env` rồi recreate container frontend.

## Search và ingestion

Xem [hợp đồng ingestion/search trong README](../README.md#ingestion-v3--search). Năm mode là `siglip`, `qwen`, `caption`, `siglip_qwen_rrf`, `qwen_caption_rrf`.

```bash
curl -s http://localhost:5173/api/v1/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"rainy street with cars","mode":"qwen_caption_rrf","limit":10,"explain":true}'
```

Caption được VLM sinh trong ingestion; Qwen text encoder tạo vector `caption` trong `scene_chunks`. Search không gọi VLM. Nếu corpus chỉ có schema legacy `scenes_local`, cần upload/re-ingest để tạo chunk/keyframe và publish ingestion mới; stack không tự chuyển đổi dữ liệu.

## Kiểm tra bản cập nhật 2026-11-28

- 103 test search/API/schema/RRF/evaluation/filter pass; 14 frontend test pass, ESLint/build/Ruff pass.
- Đã gọi năm mode qua Nginx/frontend: HTTP 200. Corpus local đang có 15 video legacy, 235 point trong `scenes_local`, chưa có publication v3, nên các lệnh này trả rỗng.
- Đã chạy `embed_frames`/`embed_frames_qwen`/`embed_scenes` với GPU thật và search cả năm mode bằng Qdrant in-memory: mỗi mode trả hai video fixture; kích thước vector là SigLIP 768, Qwen 2048, Caption 2048. Caption fixture là văn bản kiểm thử, không phải bằng chứng chất lượng retrieval hoặc VLM.
- Full suite hiện chưa xanh: hai file test ingestion import module đã bị xóa trước thay đổi này. Khi bỏ hai file đó, kết quả là 401 pass, 27 fail, 5 error, 2 skip. Đã kiểm tra snapshot HEAD gốc trong `/tmp`: các lỗi ngoài phạm vi search cũng có sẵn (media/dataset/catalog, schema/config ingestion, encoder/index/seed fixtures). Không sửa production ingestion để làm các test cũ xanh.

## Vận hành và giữ dữ liệu

```bash
make local-ps
make local-logs
make local-down
```

`local-down` dừng stack và giữ named volumes. Không dùng `down -v` khi muốn giữ corpus. Các container/volume thuộc dự án khác không bị thay đổi.

Nếu `nvidia-smi` thấy GPU nhưng CUDA không khởi tạo, kiểm tra lỗi model trước. Lần chạy trước đã có lỗi UVM trên host; khôi phục driver là việc riêng với cấu hình search. Không chuyển sang CPU hoặc đổi model một cách tự động.

## Theo dõi ingestion — cập nhật 2026-11-29

Mở `/ingest`, chọn **VIEW** trên job. Trang chi tiết đọc trạng thái thật từ `result.telemetry` trong PostgreSQL, poll mỗi 3 giây khi trang đang mở. Có tên bước, heartbeat, thời gian tổng/lần chạy/bước, số frame/chunk, VLM attempt/timeout và tối đa 200 sự kiện gần nhất. Job cũ không có telemetry được ghi rõ, không suy diễn bước từ phần trăm.

Các thao tác đồng bộ dài (decode/SigLIP/scene iterator, Qwen, pooling/caption embedding) chạy qua thread để heartbeat tiếp tục được ghi. Log stage/model/status không chứa API key hoặc ảnh/raw media. Mỗi lần retry giữ lịch sử sự kiện trước đó, đánh số attempt mới; khi lỗi, trạng thái vẫn giữ progress và counters của bước đang dở.

Sau khi publish, `result.qdrant` có video ID, ingestion run ID, tên collection và danh sách Point ID của chunk/keyframe thực tế. UI có ô copy từng collection và filter `video_id` + `ingestion_run_id` để dùng với `POST /collections/<collection>/points/scroll`. Upload trùng có thể lấy ID của publication đang có từ SQL; dữ liệu legacy chưa publish v3 không được gán ID giả.

Chẩn đoán job `f0904c63-413f-4ce3-b2f9-00ca3560cbb0` qua log worker hiện có:

- Nhận job lúc 2026-11-28 15:14:53 UTC.
- Retry vì `Vector preflight is temporarily unavailable` lúc 15:32:40 và 15:48:41 UTC.
- Sau đó có `Remote SigLIP embedding HTTP 503` với model đang ở trạng thái error; cuối cùng lúc 17:28:47 job thất bại với `Ingestion job no longer owns this video`. Job hiện có `video_id=NULL` trong bảng task.
- Khoảng thời gian đầu/cuối là gần 134 phút; không có metrics chia từng bước của lần chạy đó nên không quy toàn bộ thời gian cho một model.

Các nguồn chi phí theo code hiện tại: Qwen/VLM chạy theo từng chunk chồng lấn, VLM timeout 30 giây và tối đa 2 lần thử/request; bước video đầu ra decode/làm mờ/encode toàn bộ frame rồi decode lại để kiểm tra timeline. Worker Docker hiện không được cấp GPU, còn embedding-api được cấp GPU; không đổi tự động phần phân bổ GPU hoặc bỏ kiểm tra privacy để tăng tốc.

Xác minh thay đổi: nhóm test liên quan 72 pass, frontend 18 pass, lint/build pass. Có test chạy pipeline decode → scene/chunk → thumbnail/playback → representation trên video tổng hợp 16 frame (inference và external stores dùng stub), kiểm tra IDs trùng chính xác batch ghi index và heartbeat chạy khi có công việc đồng bộ. Không tự re-ingest video thật để benchmark và không khẳng định mức tăng tốc inference từ test tổng hợp.

## Current ingestion flow and measured bottleneck — 2026-11-29

The ingestion page retains its original card/timeline styling. Only a current-stage line, compact heartbeat/attempt text, collapsed processing details and collapsed Qdrant references are added. Labels and event descriptions are English; earlier persisted messages are translated for display.

Current data flow:

1. Browser upload to MinIO, checksum/registration and enqueue in Celery (`frontend/src/api/ingestion.js`, `app/api/v1/ingestion.py`).
2. Worker acquires the per-video lease, prepares models, checks ownership and collection schema, downloads/probes the source (`app/pipelines/ingestion/orchestrator.py`).
3. Decode source frames and convert to RGB, then sample at 1 fps. Run local YOLO privacy detection on the selected samples, blur them and encode SigLIP vectors remotely.
4. Detect/refine semantic scenes, split into 8-second retrieval chunks with 6-second stride. Write source/derivative samples as lossless PNG files and reload the active chunk (`frame_store.py`).
5. Process chunks sequentially: select keyframes, get Qwen image embeddings, request VLM caption/metadata for up to three selected frames, then pool image vectors and Qwen-embed valid caption text. Cached Qwen image vectors are reused for shared frames.
6. Reopen the source and run privacy detection/blur on EVERY original frame, resize and H.264 encode the complete video. Decode the output once more to verify timestamps (`playback_encoder.py`).
7. Upload playback/thumbnails, validate representation, write chunk/keyframe vectors to Qdrant, publish the active run in PostgreSQL and clean up temporary files.

Live run measured after completion:

- Task: `d201b36d-42dc-49e3-b626-d786f50450c2`, completed successfully.
- Source: 56.59 seconds, 1,696 decoded/playback frames; 57 samples, 10 chunks, 43 distinct indexed keyframes.
- Qdrant output: 53 points; 9 caption vectors. VLM: 9 successful chunks, 1 failed chunk, 11 requests. A successful ingestion can have partial metadata.
- Runtime: worker CUDA unavailable, embedding service GPU batch size 1. Worker request batch setting is 64, but individual chunks contain at most six retained keyframes. Configured VLM concurrency is 2; the orchestrator passes a one-element scene list and awaits each chunk, so different chunks are not processed concurrently.

| Measurement | Time |
|---|---:|
| Entire pipeline | 1,810.22 s (30m 10s) |
| Media generation: anonymization, encoding, verification, upload | 1,586.98 s (26m 27s), 87.7% of pipeline |
| Playback anonymization phase | 1,583.87 s |
| VLM | 88.92 s |
| Sample privacy | 44.61 s |
| Initial source decoding | 32.41 s |
| Qwen image encoding | 3.82 s |
| SigLIP encoding | 2.75 s |
| Caption text encoding | 0.61 s |
| Qdrant persistence | 0.55 s |
| SQL publication | 0.034 s |

These measurements include nested phases; do not add the media-generation row to its anonymization subphase. The observed bottleneck is full-frame output-video processing on the CPU. No per-call YOLO/blur/codec split was recorded, so the entire 1,584 seconds cannot be attributed to YOLO inference alone.

Optimization priority from this run:

1. Profile privacy detection, blur/resize and encode separately; test GPU/batched privacy inference against the available VRAM before changing resource allocation. Keep per-frame privacy verification.
2. Reduce redundant conversions and PNG round trips while retaining bounded memory and exact source timestamps.
3. Consider bounded concurrency across VLM chunks. With 8s chunks and 6s stride, a long homogeneous scene produces overlapping requests. Currently timeout is 30s/request, up to two attempts, processed per chunk.
4. Qdrant, vector pooling and caption embedding are low priority for this run: their measured cost is small. Increasing the worker image batch setting alone does not change the GPU service's batch size or the small number of keyframes per chunk.

The earlier ~134-minute failed job had Qdrant preflight retries and an embedding-service HTTP 503; those are infrastructure-failure evidence and should not be substituted for the timing breakdown of this completed run.
