# Agent Search đang triển khai

Tài liệu này mô tả mã trong checkout tại thời điểm rà soát ngày 10/12/2026. Thiết kế tri-tier ở phần sau là đề xuất lịch sử. Phần mô tả dưới đây là hành vi của Agent Search hiện tại.

## 1. Mục đích và cách sử dụng

Agent Search bổ sung bước phân tích query và kiểm tra bằng chứng cho tìm kiếm scene. Người dùng chọn **Agent Search** trong mục **Chiến lược tìm kiếm / Search strategy** trên trang Search, sau đó chọn một trong năm mode vector. **Direct Search** là strategy mặc định.

Hai lựa chọn điều khiển hai phần khác nhau của pipeline.

| Trường | Vai trò |
| --- | --- |
| `strategy` | `direct` chạy vector search trực tiếp. `agentic` chạy planner, retrieval và verifier. |
| `mode` | Chọn vector và cách xếp hạng ứng viên, gồm `siglip`, `qwen`, `caption`, `siglip_qwen_rrf`, `qwen_caption_rrf`. |
| `min_score` | Ngưỡng cosine áp dụng riêng cho mỗi nhánh trước RRF. Giá trị `0` tắt ngưỡng. |
| `filters` | Các điều kiện metadata do client cung cấp và được áp dụng trong Qdrant. |
| `limit` | Số video tối đa trong một trang, từ 1 đến 100. |

Ví dụ request gửi đến API.

```bash
curl -sS http://localhost:5173/api/v1/search \
  -H 'Content-Type: application/json' \
  -d '{
    "query": "car entering tunnel then stopping at red light",
    "strategy": "agentic",
    "mode": "siglip_qwen_rrf",
    "limit": 3,
    "min_score": 0.25
  }'
```

UI mặc định chọn `siglip_qwen_rrf`, 24 video và `min_score=0.25`. API mặc định `limit=20`. Khi request bỏ `mode`, backend dùng cấu hình `SEARCH_MODE`. Ngưỡng cosine là tham số tìm kiếm, không phải xác suất điều kiện đúng. Xem [searchOptions.js](../frontend/src/lib/searchOptions.js), [search.py](../app/schemas/search.py) và [config.py](../app/core/config.py).

## 2. Luồng thực thi

```mermaid
flowchart TD
    A["Search UI hoặc API request"] --> B["SceneSearchEngine.search"]
    B --> C["Lấy active publication theo video và filter"]
    C -->|Không có publication| Z["Trả kết quả rỗng"]
    C -->|strategy direct| D["Retrieval theo query gốc"]
    C -->|strategy agentic| P["LangGraph planner"]
    P --> R["Retrieval theo retrieval_query"]
    R --> V["Verifier theo observation và temporal observation"]
    V --> G["Ưu tiên supported rồi unknown, gom chunk theo video"]
    D --> G
    G --> H["Cursor và kiểm tra lại publication / payload"]
    H --> I["Response và evidence trên UI"]
```

`POST /api/v1/search` gọi `SceneSearchEngine.search()`. Engine xác định các ingestion run đang publish, sau đó gọi LangGraph nếu strategy là `agentic`. Graph hiện có ba node chạy tuần tự `planner → retrieve → verify`. Mỗi node cập nhật state của graph. Xem [search API](../app/api/v1/search.py), [engine](../app/search/engine.py) và [agent.py](../app/search/agent.py).

### 2.1. Planner

Planner gửi câu hỏi tới endpoint OpenAI-compatible `/chat/completions` được cấu hình bằng `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` và `LLM_TIMEOUT`. Code yêu cầu JSON, đặt temperature bằng 0 rồi validate bằng Pydantic `QueryPlan`. Kết quả gồm `retrieval_query` và từ 1 đến 16 `conditions`. Mỗi condition có `kind`, `concept`, `scope` và có thể có `minimum_count`. Giá trị `scope` mặc định là `instant`. Xem [schema](../app/schemas/search_plan.py).

Ví dụ sau minh họa một kế hoạch có thể được model tạo ra. Nội dung thực tế phụ thuộc phản hồi LLM.

```json
{
  "retrieval_query": "car entering tunnel then stopping at red light",
  "conditions": [
    {
      "kind": "temporal",
      "concept": "car entering tunnel then stopping at red light",
      "minimum_count": null,
      "scope": "chunk"
    }
  ]
}
```

Planner được hướng dẫn giữ nguyên các điều kiện và dùng tên concept chuẩn cho các đối tượng. LLM có thể phân tích thiếu, thêm hoặc diễn đạt khác điều người dùng muốn. Danh sách **Search conditions** trên UI và trường `plan` trong API cho phép kiểm tra cách planner hiểu query.

### 2.2. Chunk retrieval

`retrieve_chunks()` encode `retrieval_query`, tìm tối đa 1.500 chunk mỗi nhánh trong Qdrant và dùng cosine hoặc RRF theo mode. Với hai nhánh Qwen image và caption, cùng một Qwen text embedding được sử dụng cho cả hai. Mode có hai nhánh kết hợp thứ hạng bằng RRF với `k=60`. Xem [engine](../app/search/engine.py) và [fusion.py](../app/search/fusion.py).

Truy vấn áp dụng đồng thời publication đang phục vụ, `privacy_status=verified`, embedding version và các filter do client gửi. Caption tower yêu cầu `caption_embedding_status=ready`. Nếu một nhánh được chọn gặp lỗi, request thất bại. Các điều kiện do planner suy ra được verifier sử dụng, còn metadata filter áp dụng tại Qdrant đến từ request.

### 2.3. Dữ liệu ingestion dùng để kiểm tra

Một Qdrant point đại diện một retrieval chunk. Payload chứa khoảng thời gian, IDs và metadata. Metadata có thể chứa các observation theo frame và `temporal_observations` do VLM sinh từ chuỗi ảnh đã chọn. Mỗi temporal observation có mô tả và các frame/timestamp được tham chiếu theo thứ tự. [Indexer](../app/pipelines/ingestion/indexer.py), [scene evidence schema](../app/schemas/scene_evidence.py) và [metadata extractor](../app/pipelines/ingestion/metadata_extractor.py).

`objects` cấp chunk là hợp của các observation. `object_counts` cấp chunk lấy giá trị lớn nhất của từng loại. Vì vậy verifier kiểm tra đồng xuất hiện và số lượng trong **cùng observation**. Phủ định tại một frame chỉ có phạm vi frame đó. Số frame được chọn không chứng minh nội dung của toàn bộ thời gian giữa các frame. [scene_metadata.py](../app/pipelines/ingestion/scene_metadata.py).

### 2.4. Evidence verifier

Verifier đánh giá từng observation thành công cùng với temporal evidence của chunk. Các điều kiện tại một thời điểm được kiểm tra trên cùng observation. Một temporal condition được so với danh sách `temporal_observations` của chunk.

| `kind` | Cách kiểm tra trong phiên bản hiện tại |
| --- | --- |
| `present` | So `concept` với `present_concepts` và `absent_concepts` của observation. |
| `absent` | Đảo cách đánh giá của `present` tại observation. Với `scope=chunk`, kết quả là `unknown`. |
| `count` | `supported` khi `object_counts[concept]` trong observation lớn hơn hoặc bằng `minimum_count`. Không có count hoặc count thấp hơn ngưỡng trả `unknown`. |
| `spatial` | `supported` khi toàn bộ cụm `concept` khớp trong caption của observation sau chuẩn hóa chữ thường và dấu câu. |
| `temporal` | `supported` khi toàn bộ cụm `concept` khớp trong một mô tả `temporal_observations`. Evidence trả frame và timestamp mà mô tả đó tham chiếu. |
| `unresolved` | `unknown`. |

`supported` nghĩa là metadata có bằng chứng thỏa quy tắc hiện tại. `contradicted` nghĩa là một observation ghi nhận concept đối lập với điều kiện `present` hoặc `absent`. `unknown` nghĩa là chưa tìm được bằng chứng đủ để kết luận theo quy tắc đó. Các kết luận này dựa trên metadata VLM, cần đối chiếu video khi đánh giá chất lượng.

Với một chunk, verifier chọn đánh giá tốt nhất theo thứ tự `supported > unknown > contradicted`, sau đó ưu tiên đánh giá có nhiều condition `supported` hơn. Code luôn thêm một ứng viên observation rỗng, vì vậy với các điều kiện tức thời, bằng chứng mâu thuẫn ở các frame được chọn vẫn có thể dẫn đến kết quả tổng thể `unknown`. Điều này quan trọng khi diễn giải việc loại trừ.

Temporal và spatial hiện kiểm tra **cụm từ nguyên văn sau chuẩn hóa**, không phân tích đồng nghĩa hay suy luận thứ tự từ hai observation độc lập. Chẳng hạn mô tả `a car enters a tunnel and stops at a red light` có thể không khớp `car entering tunnel then stopping at red light`. Các trường hợp này trả `unknown`. Code không đọc thêm chunk lân cận hoặc gọi VLM xem lại hình khi search.

### 2.5. Xếp hạng, gom video và phân trang

Engine bỏ chunk có trạng thái tổng thể `contradicted`, ưu tiên chunk `supported` trước `unknown` và giữ thứ tự retrieval trong mỗi nhóm. Sau đó engine gom chunk theo video. Chunk đầu tiên của mỗi video quyết định vị trí và điểm của video. Các chunk còn lại của video xuất hiện trong `matched_moments`, sắp theo timestamp.

`score` tiếp tục là điểm cosine hoặc RRF của chunk đại diện, không phải điểm xác suất hay điểm evidence. Khi `explain=true`, `score_breakdown` chứa đóng góp retrieval. Mỗi moment Agent có `evidence` với trạng thái, frame/timestamp và điều kiện. UI có thể hiện `evidence_text` cùng các timestamp tham chiếu.

`total` đếm video sau khi gom. `total_chunks` đếm chunk còn lại trong pool được truy xuất sau bước evidence. Số liệu bị giới hạn bởi pool tối đa 1.500 chunk mỗi nhánh, nên `exhaustive=false`. `below_threshold` phản ánh việc các nhánh retrieval không trả ứng viên trên cutoff, không đo riêng hiệu quả verifier.

Cursor gắn với query, filters, publication, model, plan và thứ hạng. Mỗi trang chạy lại planner và retrieval. Nếu plan, publication hoặc thứ hạng đổi, cursor có thể bị từ chối và cần tìm lại từ trang đầu. Engine kiểm tra lại payload của các moment trên trang và active publication trước khi trả kết quả. Trang đầu được thử lại một lần nếu publication đổi.

## 3. Lỗi planner và vận hành local

Planner dùng timeout bằng giá trị lớn hơn giữa `LLM_TIMEOUT` và 60 giây. Khi HTTP timeout, planner thử lại một lần. Hai lần timeout có thể khiến request chờ khoảng hai phút. Lỗi timeout, HTTP status hoặc phản hồi JSON không hợp lệ được ghi loại lỗi trong log API. API trả `503` cùng thông báo planner unavailable khi planner không hoàn thành. Các lỗi search khác cũng có thể trả `503`, vì vậy cần đọc `detail` và log để xác định thành phần.

```bash
docker compose --env-file app/.env ps
docker compose --env-file app/.env logs --since 15m api
```

Khi đã sửa source và cần chạy bản mới trên Compose local, build lại service tương ứng.

```bash
docker compose --env-file app/.env up -d --no-deps --build api frontend
```

Frontend tại `http://localhost:5173/search` có thể cần tải lại bằng Ctrl+Shift+R sau khi build. Việc build/recreate API gây gián đoạn ngắn các request đang xử lý.

## 4. Những gì đã kiểm tra

Các lần kiểm tra trong quá trình triển khai ngày 10/12/2026 gồm các kết quả sau.

- Nhóm test Agent reasoning, search engine và API có 49 test đạt. Sau khi thêm retry, nhóm test reasoning và API có 26 test đạt, gồm test giả lập timeout và retry.
- Một truy vấn thực tế `car entering tunnel then stopping at red light` qua Agent Search trả HTTP 200 trong 22,8 giây và có 321 video ứng viên. Planner trả một condition `temporal` cho toàn câu. Số video này không phải số video đã xác nhận đúng sự kiện.
- Sau cập nhật retry, truy vấn `rainy road` qua Agent Search trả HTTP 200, 2 kết quả trên trang và mất 12,6 giây.
- Model có lần vượt timeout 10 giây trước đây. Planner hiện có timeout tối thiểu 60 giây và thử lại một lần khi timeout.

Các số đo trên là những lần chạy đơn lẻ, phụ thuộc corpus, model, hệ thống và thời điểm. Chưa có benchmark gán nhãn để kết luận mức tăng Recall@K, precision của `supported`, chất lượng temporal hoặc chi phí so với Direct Search.

Các mục còn cần phát triển và đánh giá gồm hiểu diễn đạt tương đương cho quan hệ không gian/thời gian, kiểm tra hành động có thứ tự trên bằng chứng nhiều frame, tìm ngữ cảnh qua chunk liền kề, VLM verification theo yêu cầu và pagination dựa trên search session ổn định. Chất lượng metadata đầu vào và khả năng model hiểu đúng điều kiện cần được đánh giá trên tập query có nhãn.

---

# Phụ lục. Đề xuất tri-tier trước đây

> Historical design proposal. The implemented MVP uses a structured planner, published chunk retrieval and same-frame evidence verification. See the [current search options](../README.md#2-proposed-solution-giải-pháp).

## 1. Overview & Motivation

Traditional video search systems in **SceneSearch (P-081)** map user natural language queries directly into the joint embedding space of vision-language models (SigLIP / Qwen). While effective for simple single-object descriptions, this paradigm exposes three major vulnerabilities in real-world driving video retrieval:

1. **Text-to-Video Semantic Representation Gap**: Users frequently search using colloquial action verbs, temporal cues, or short phrases (e.g., *"car suddenly swerves to avoid collision"*, *"motorcycle cutting off a bus in heavy traffic"*). Vision models such as `ViT-B-16-SigLIP` are trained predominantly on detailed, descriptive English dashcam captions (`forward dashcam POV`). Raw short queries often yield low cosine similarity without contextual expansion.
2. **Out-of-Domain (OOD) Garbage Retrieval**: When users submit queries unrelated to traffic, vehicles, or road environments (e.g., finance, programming, cooking recipes, poetry, fantasy heroes), unconstrained vector search still attempts to surface top nearest neighbors from the corpus, generating misleading false positives.
3. **Over-Constrained Zero-Hit Scenarios**: Queries specifying multiple strict exclusion constraints (e.g., *"rainy street without cars without pedestrians"*) often eliminate all viable candidate videos due to caption noise or imperfect metadata extraction.

---

## 2. Tri-Tier Architecture Overview

```mermaid
flowchart TD
    User["👤 User / Web Frontend"] -->|"1. POST /api/v1/search"| APIRoute["🌐 FastAPI Endpoint<br/>(api/v1/search.py)"]
    APIRoute -->|"2. Call search()"| Engine["⚙️ SceneSearchEngine<br/>(search/engine.py)"]
    Engine -->|"3. Delegate"| Orchestrator["🧠 TriTierAgentOrchestrator<br/>(search/agent.py)"]

    %% TIER 1 & 2: GATEWAY
    subgraph TIER_GATEWAY ["TIER 1 & 2: SINGLE-PASS INTELLIGENT GATEWAY"]
        Orchestrator -->|"4. Check Lexical"| FastRegex{"Tier 0: Lexical Filter<br/>(spiderman, pizza...)"}
        FastRegex -->|"Match OOD Keywords"| FastOOD["🚫 Instant OOD Rejection (0ms)"]
        FastRegex -->|"Valid / Needs Evaluation"| LLMCall["🤖 NVIDIA NIM LLM<br/>(meta/llama-3.1-8b-instruct)"]
        
        LLMCall -->|"Single-Pass JSON Output"| LLMDecision{"is_driving_scene ?"}
        LLMDecision -->|"FALSE (OOD)"| SmartReject["🚫 Smart OOD Rejection + Explanation"]
        LLMDecision -->|"TRUE (In-Domain)"| RouteDecision{"Contains HyDE Caption ?"}
        
        RouteDecision -->|"No"| FastPathSignal["⚡ Route: Fast-Path"]
        RouteDecision -->|"Yes"| HyDESignal["✨ Route: Agentic-Path (Visual-HyDE POV)"]
    end

    FastOOD --> InstantReturn["Return honest empty results (0 hits)"]
    SmartReject --> InstantReturn
    InstantReturn --> APIResponse["📦 SearchResponse JSON"]

    %% TIER 3: RETRIEVAL
    subgraph TIER_RETRIEVAL ["TIER 3: MULTI-TOWER RETRIEVAL & FUSION"]
        FastPathSignal --> VisualTower["🗼 Visual Tower (SigLIP 768d)"]
        FastPathSignal --> CaptionTower["🗼 Caption Tower (Qwen 2048d)"]
        HyDESignal --> VisualTower
        HyDESignal --> CaptionTower
        
        VisualTower --> QdrantDB[("Qdrant Remote (collection 'Scences')")]
        CaptionTower --> QdrantDB
        
        QdrantDB --> Fusion["🔀 Reciprocal Rank Fusion (RRF)"]
        CatalogScan["📋 In-Memory Catalog Scan (29,742 keyframes)"] --> FilterStep["🔍 Apply NegEx & Floor >= 0.09"]
        Fusion --> FilterStep
    end

    %% REFLECTION LOOP
    subgraph TIER_REFLECTION ["TIER 4: EVALUATION & ADAPTIVE REFLECTION"]
        FilterStep --> Evaluator{"📊 RetrievalEvaluator<br/>Zero hits due to strict exclusions?"}
        Evaluator -->|"Has exclusions & total_videos = 0"| RelaxRule["🔄 Adaptive Relaxation<br/>(Relax non-essential exclusions)"]
        RelaxRule -->|"Retry loop #1"| VisualTower
        Evaluator -->|"Adequate results / Max loops reached"| FinalOutcome["🎯 Optimal Search Outcome"]
    end

    FinalOutcome --> MinIO["🖼️ Attach MinIO Presigned URLs"]
    MinIO --> APIResponse
    APIResponse -->|"HTTP 200 OK"| User
```

---

## 3. Core Component Specifications

### 3.1. Single-Pass Intelligent Gateway & Guardrail (`search/router.py`)
Unifies domain classification, intent routing, and Visual-HyDE generation into a **single LLM roundtrip** with structured JSON output:
- **Tier 0 (Zero-Latency Lexical Filter)**: Rapidly rejects obvious non-domain keywords (e.g., `spiderman`, `crypto`, `nấu phở`, `pizza`) in `< 1ms`.
- **Tier 1 (LLM Zero-Shot Domain Guardrail)**: For abstract or conversational out-of-domain queries (finance, healthcare, coding, literature), the LLM classifies `is_driving_scene: false` and provides a succinct refusal explanation.
- **Tier 2 (Visual-HyDE Expansion)**: For complex driving behaviors or multilingual queries (Vietnamese/English), the LLM generates a 2-3 sentence hypothetical front-facing dashcam description (`POV dashcam caption`) rich in visual and lighting details.

### 3.2. Multi-Tower Vector Search & In-Memory Filtering (`search/engine.py`, `search/fusion.py`)
- **SigLIP Visual Tower**: Encodes the synthetic HyDE text into 768-dimensional embeddings and queries the remote Qdrant `siglip` vector index.
- **In-Memory Catalog Scan**: Performs instantaneous verification across 29,742 keyframes in RAM to enforce exact NegEx constraints (`required` and `excluded` attributes).
- **Reciprocal Rank Fusion (RRF)**: Combines ranked lists across active modalities using the standard formula $RRF(d) = \sum \frac{w_i}{k + r_i(d)}$.
- **Calibrated Similarity Floor**: Maintains a calibrated threshold of `SEARCH_VISUAL_FLOOR = 0.09` to filter out low-confidence matches.

### 3.3. Evaluator & Adaptive Reflection Loop (`search/evaluator.py`, `search/agent.py`)
- Evaluates candidate distribution, similarity floors, and constraint compliance.
- When queries with strict negative constraints return 0 hits, the evaluator triggers **Adaptive Relaxation**, systematically softening non-essential exclusions and retrying retrieval (capped at 1 reflection loop to bound latency under $\le 1.2\text{s}$).

---

## 4. Environment Configuration (`app/.env`)

The LLM client conforms to standard **OpenAI-Compatible REST APIs**, supporting **NVIDIA NIM**, **OpenAI**, **Groq**, and **Ollama**:

### NVIDIA NIM Configuration (Recommended):
```env
# Enable Agentic Search & HyDE
SEARCH_AGENTIC_ENABLED=true
SEARCH_HYDE_ENABLED=true
SEARCH_DOMAIN_GUARDRAIL_ENABLED=true

# NVIDIA NIM API Settings
LLM_BASE_URL=https://integrate.api.nvidia.com/v1
LLM_API_KEY=nvapi-your-nvidia-api-key-here
LLM_MODEL=meta/llama-3.1-8b-instruct
```

### OpenAI Configuration:
```env
SEARCH_AGENTIC_ENABLED=true
SEARCH_HYDE_ENABLED=true
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=sk-your-openai-api-key
LLM_MODEL=gpt-4o-mini
```

---

## 5. Verification & Benchmark Testing

### Run Automated 14-Scenario Benchmark Suite:
```bash
cd app && .venv/bin/python ../scripts/test_nvidia_llm.py
```

### Run Interactive Testing Mode:
```bash
cd app && .venv/bin/python ../scripts/test_nvidia_llm.py -i
```

### Run Unit Test Suite:
```bash
cd app && .venv/bin/python -m pytest tests/unit/test_agentic_search.py tests/unit/test_eval_runner.py -v
```
*(Result: 31/31 tests PASSED, 100% coverage).*
