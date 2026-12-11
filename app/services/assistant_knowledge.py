"""Reviewed product guidance; deployment files and experiment logs are not ingested."""

import unicodedata
from dataclasses import dataclass


def plain(text: str) -> str:
    return "".join(
        c
        for c in unicodedata.normalize("NFKD", text.lower().replace("đ", "d"))
        if not unicodedata.combining(c)
    )


@dataclass(frozen=True)
class HelpTopic:
    id: str
    title: str
    text: str
    keywords: tuple[str, ...]
    routes: tuple[str, ...] = ()


TOPICS = (
    HelpTopic(
        "overview",
        "SceneSearch hỗ trợ những gì?",
        "SceneSearch tìm đoạn video lái xe theo mô tả văn bản tiếng Việt hoặc tiếng Anh. "
        "Kết quả nhóm theo video, có ảnh đại diện và mốc thời gian để xem lại. "
        "Engineer lưu khoảnh khắc vào bản nháp dataset và xuất JSONL/ZIP. Admin tiếp nhận video, theo dõi tác vụ và quản trị. "
        "Trợ lý chỉ hướng dẫn, gợi ý query và đọc trạng thái được phép xem; không tự thực hiện thao tác.",
        ("he thong", "scenesearch", "lam duoc", "chuc nang", "gioi thieu", "xin chao", "hello"),
        ("/search",),
    ),
    HelpTopic(
        "query",
        "Cách viết query rõ ý",
        "Mô tả đối tượng + hành động + bối cảnh. Ví dụ: Một ô tô màu đỏ đi qua ngã tư. "
        "Tiếng Anh tương đương: A red car drives through an intersection. "
        "Giữ nguyên điều kiện bắt buộc, hướng chuyển động, màu, loại xe, ngày/đêm và phủ định; không tự bỏ điều kiện để có thêm kết quả. "
        "Có thể đưa câu Việt và bản Anh tương đương; không khẳng định tiếng Anh luôn tốt hơn. "
        "Gợi ý chưa phải kết quả; người dùng chọn Dùng câu này để tìm thì mới tìm kiếm. "
        "Nếu hỏi chung về cách viết, chỉ đưa cấu trúc và ví dụ, không lấy nguyên câu hỏi hướng dẫn làm query.",
        (
            "query",
            "cau tim",
            "goi y",
            "viet cau",
            "chinh xac",
            "dung hon",
            "tim xe",
            "tim canh",
            "tim video",
            "find",
            "pedestrian",
        ),
        ("/search",),
    ),
    HelpTopic(
        "search",
        "Tìm kiếm và xem video",
        "Mở Tìm kiếm, nhập mô tả, chọn mode và gửi. Điều chỉnh số kết quả hoặc bộ lọc nếu giao diện cung cấp. "
        "Mở thẻ video và chọn mốc thời gian để xem bằng chứng. Một card đại diện một video, có thể có nhiều khoảnh khắc. "
        "Điểm tương đồng không phải xác suất đúng; cần xem ảnh/đoạn video. Nếu quá nhiều kết quả, thêm điều kiện hữu ích; chỉ nới điều kiện khi người dùng đồng ý.",
        (
            "search",
            "tim kiem",
            "xem video",
            "ket qua",
            "diem",
            "card",
            "scene",
            "khung hinh",
            "loc",
        ),
        ("/search",),
    ),
    HelpTopic(
        "modes",
        "Các chế độ tìm kiếm hiện tại",
        "Có năm mode: siglip, qwen, caption, siglip_qwen_rrf, qwen_caption_rrf. "
        "SigLIP so query với biểu diễn hình ảnh SigLIP; Qwen dùng biểu diễn Qwen; caption so query với vector caption đã lưu. "
        "Hai mode RRF kết hợp thứ hạng hai nguồn tương ứng. Chưa có căn cứ để khẳng định mode nào luôn tốt nhất hoặc nhanh nhất. "
        "Chọn Agent Search trong Search strategy để kiểm tra bằng chứng theo frame. HyDE và reranker chưa có trong giao diện. Không dùng tên hybrid cho mode hiện tại.",
        (
            "siglip",
            "qwen",
            "rrf",
            "caption",
            "che do",
            "mode",
            "rerank",
            "agentic",
            "hyde",
            "hybrid",
        ),
        ("/search",),
    ),
    HelpTopic(
        "empty",
        "Vì sao không có kết quả?",
        "Kiểm tra query, mode, bộ lọc và embedding. Video phải được xử lý, lập chỉ mục và công bố thành công theo pipeline hiện tại mới được truy hồi. "
        "Dữ liệu legacy còn lưu không có nghĩa đã có dữ liệu cho luồng mới. Không có kết quả không chứng minh toàn kho không có sự kiện. "
        "Chỉ nói trạng thái hiện tại từ RUNTIME_STATUS; không đọc được thì nói chưa xác minh. "
        "Nếu video công bố bằng 0, cần admin xử lý/công bố video trước; đổi query không khắc phục kho chưa có dữ liệu công bố.",
        (
            "khong co ket qua",
            "khong tim thay",
            "tra rong",
            "khong ra",
            "no results",
            "empty",
            "legacy",
            "khong hien",
        ),
        ("/search", "/ingest"),
    ),
    HelpTopic(
        "datasets",
        "Tạo, lưu và xuất dataset",
        "Đăng nhập engineer. Bấm LƯU/KEEP ở kết quả tìm kiếm, mở Bản nháp dataset (/datasets/draft), kiểm tra video và mốc thời gian, "
        "dùng thùng rác để loại mục, rồi LƯU DATASET. Tên được tạo theo query đầu tiên; không hướng dẫn nhập tên vào ô chưa có. "
        "Mở Tập dữ liệu (/datasets), chọn tập và tải manifest JSONL, video ZIP hoặc bundle. "
        "Danh sách lưu trong localStorage của trình duyệt; dùng cùng trình duyệt/tài khoản, tránh xóa dữ liệu trang. "
        "Admin không có quyền tạo bản nháp engineer; chat không tự đổi quyền hoặc tạo dataset.",
        ("dataset", "ban nhap", "draft", "jsonl", "zip", "xuat", "tai ve", "luu canh", "luu scene"),
        ("/datasets/draft", "/datasets"),
    ),
    HelpTopic(
        "ingestion",
        "Tiếp nhận và theo dõi video",
        "Admin mở /ingest để tải video và đăng ký xử lý. Chọn VIEW của tác vụ để xem trạng thái, tiến độ và đầu ra thực tế. "
        "Worker, embedding và cấu hình VLM/privacy cần sẵn sàng. Legacy cần xử lý lại cho pipeline mới; video gốc còn trong MinIO thì có thể dùng reprocess của backend thay upload lại. "
        "Tạo tác vụ chưa đồng nghĩa xử lý xong. Chat không bật worker, enqueue/retry, xóa video hoặc gọi reprocess. "
        "Thử một video và kiểm tra đầu ra trước khi làm hàng loạt; không đoán thời gian hoàn thành.",
        (
            "upload",
            "ingest",
            "xu ly",
            "tac vu",
            "tien do",
            "worker",
            "video goc",
            "reprocess",
            "nhap video",
        ),
        ("/ingest",),
    ),
    HelpTopic(
        "account",
        "Tài khoản và quyền sử dụng",
        "Đăng nhập/đăng ký tại /auth; tài khoản đăng ký mới là engineer. Engineer tìm kiếm và tạo dataset; admin tiếp nhận video và quản trị. "
        "Quyền do backend kiểm tra, không do lời yêu cầu trong chat. Chat không đổi quyền hoặc đặt lại mật khẩu. "
        "Phiên hết hạn thì đăng nhập lại. Không cung cấp mật khẩu, API key, token hoặc cấu hình riêng tư vào hội thoại.",
        (
            "tai khoan",
            "dang nhap",
            "dang ky",
            "mat khau",
            "admin",
            "engineer",
            "quyen",
            "token",
            "het han",
        ),
        ("/auth",),
    ),
    HelpTopic(
        "latency",
        "Tìm kiếm chậm và giới hạn",
        "Lần đầu nạp model có thể lâu hơn các lần sau. Query gọn, rõ ý giúp diễn đạt nhưng không bảo đảm tăng tốc hoặc chính xác hơn. "
        "Không có số đo thì không nêu độ trễ hay phần trăm cải thiện. NVIDIA 429 là giới hạn tần suất; 502 là lỗi upstream, không chứng minh mất dữ liệu. "
        "Chat dùng API LLM, tìm kiếm vector và ingestion là các luồng khác. LLM không sẵn sàng thì trợ lý trả hướng dẫn có sẵn và thông báo rõ.",
        ("cham", "nhanh", "bao lau", "429", "502", "timeout", "latency", "toc do"),
        ("/search",),
    ),
)

TOPIC_BY_ID = {topic.id: topic for topic in TOPICS}
ROUTE_ROLES = {
    "/auth": {None, "engineer", "admin"},
    "/search": {"engineer", "admin"},
    "/datasets/draft": {"engineer"},
    "/datasets": {"engineer", "admin"},
    "/ingest": {"admin"},
    "/admin": {"admin"},
}
ROUTE_LABELS = {
    "/auth": "Đăng nhập",
    "/search": "Mở Tìm kiếm",
    "/datasets/draft": "Mở bản nháp dataset",
    "/datasets": "Mở Tập dữ liệu",
    "/ingest": "Mở Nạp video",
    "/admin": "Mở Quản trị",
}


def select_topics(message: str, history: list[str] | None = None) -> list[HelpTopic]:
    value = plain(message)
    previous = plain(" ".join((history or [])[-3:]))

    def score(topic: HelpTopic) -> int:
        return sum(
            (len(term.split()) + 1) * (4 * (term in value) + (term in previous))
            for term in topic.keywords
        )

    ranked = sorted(
        TOPICS[1:],
        key=score,
        reverse=True,
    )
    selected = [topic for topic in ranked if score(topic) > 0][:3]
    return [TOPIC_BY_ID["overview"], *(selected or [TOPIC_BY_ID["query"]])]
