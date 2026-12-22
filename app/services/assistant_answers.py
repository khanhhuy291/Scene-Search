"""Focused help answers checked against routes, schemas and frontend workflows.

The model selects IDs; these texts, not generated prose, explain product facts.
Selection is still fallible. Unknown/ambiguous requests get a clarification.
"""

import re
from dataclasses import dataclass

from services.assistant_knowledge import plain


@dataclass(frozen=True)
class AnswerCard:
    id: str
    topic: str
    text: str
    keywords: tuple[str, ...]


CARDS = (
    AnswerCard(
        "assistant.scope",
        "overview",
        "Chat hướng dẫn sử dụng SceneSearch, gợi ý query và đọc một số trạng thái được phép. "
        "Chat không tự tìm scene, xem ảnh/video, bật worker, xử lý lại, xóa dữ liệu hoặc đổi quyền.",
        ("chatbox", "tro ly", "tu tim kiem", "xoa video", "bat worker", "tu thuc hien"),
    ),
    AnswerCard(
        "assistant.data",
        "overview",
        "Chat gửi câu hỏi, ngữ cảnh hội thoại gần và hướng dẫn được chọn tới model qua backend. "
        "Nếu cần và có quyền, một số trạng thái tổng hợp cũng được cung cấp. "
        "Chat không tự gửi video, ảnh hoặc toàn bộ Qdrant cho model.",
        ("gui du lieu", "doc du lieu", "model doc", "gui anh", "gui video", "doc video", "data"),
    ),
    AnswerCard(
        "assistant.api",
        "overview",
        "Giao diện gọi POST /api/v1/chat của SceneSearch; backend gọi API model bên ngoài rồi kiểm tra kết quả. "
        "Khóa model được dùng ở backend, không gửi xuống trình duyệt.",
        ("call api", "goi api", "api o dau", "api key o dau", "backend goi"),
    ),
    AnswerCard(
        "overview.features",
        "overview",
        "SceneSearch giúp tìm đoạn video lái xe bằng mô tả tiếng Việt hoặc tiếng Anh. "
        "Kết quả có ảnh đại diện và mốc thời gian để xem lại. "
        "Engineer lưu khoảnh khắc và xuất dataset; admin tiếp nhận video và quản trị.",
        ("scenesearch", "he thong", "lam gi", "lam duoc", "chuc nang", "gioi thieu"),
    ),
    AnswerCard(
        "search.steps",
        "search",
        "Mở Tìm kiếm, nhập mô tả cảnh, chọn mode rồi gửi. "
        "Mở thẻ video và chọn mốc thời gian để xem đoạn tương ứng.",
        ("cach tim kiem", "search", "tim kiem", "xem video", "xem scene", "mo video"),
    ),
    AnswerCard(
        "search.score",
        "search",
        "Điểm trên thẻ là điểm tương đồng/xếp hạng, không phải xác suất scene đúng. "
        "Bạn cần xem ảnh hoặc đoạn video để kiểm tra mức phù hợp với query.",
        ("diem", "score", "xac suat", "phan tram dung"),
    ),
    AnswerCard(
        "modes.compare",
        "modes",
        "SigLIP dùng biểu diễn hình ảnh SigLIP; Qwen dùng biểu diễn Qwen để so với query. "
        "Đó là hai nguồn biểu diễn khác nhau; chưa có căn cứ để nói một mode luôn tốt hơn.",
        ("qwen", "siglip"),
    ),
    AnswerCard(
        "modes.list",
        "modes",
        "Hiện có năm mode: siglip, qwen, caption, siglip_qwen_rrf và qwen_caption_rrf.",
        ("nhung mode", "bao nhieu mode", "cac mode", "cac che do", "danh sach mode"),
    ),
    AnswerCard(
        "modes.caption",
        "modes",
        "Mode caption so query với vector của caption đã lưu. "
        "Nó phụ thuộc vào caption và vector caption đã được tạo cho đoạn video.",
        ("caption", "mo ta", "vector caption"),
    ),
    AnswerCard(
        "modes.rrf",
        "modes",
        "siglip_qwen_rrf kết hợp thứ hạng SigLIP và Qwen; qwen_caption_rrf kết hợp Qwen và caption. "
        "RRF kết hợp thứ hạng từ hai nguồn, không cộng trực tiếp hai điểm có thang đo khác nhau.",
        ("rrf", "ket hop", "thu hang", "siglip_qwen_rrf", "qwen_caption_rrf"),
    ),
    AnswerCard(
        "modes.choice",
        "modes",
        "Chưa có mode nào được xác nhận luôn nhanh nhất hoặc đúng nhất cho mọi query. "
        "Hãy thử cùng query trên các mode và kiểm tra video; chat không có số đo để cam kết mức cải thiện.",
        ("tot nhat", "nhanh nhat", "mode nao", "che do nao", "nen chon", "chinh xac hon"),
    ),
    AnswerCard(
        "modes.options",
        "modes",
        "Chọn Agent Search ở Search strategy để kiểm tra bằng chứng theo frame. "
        "Bạn chọn trực tiếp một trong năm mode tìm kiếm đang có.",
        ("hyde", "agentic", "rerank", "reranker", "hybrid"),
    ),
    AnswerCard(
        "query.structure",
        "query",
        "Viết đối tượng + hành động + bối cảnh; giữ các điều kiện bắt buộc như hướng chuyển động, màu, loại xe, ngày/đêm hoặc phủ định. "
        "Ví dụ cách diễn đạt: Một ô tô màu đỏ đi qua ngã tư.",
        ("query", "cau tim", "viet cau", "cach viet", "dien dat", "goi y"),
    ),
    AnswerCard(
        "query.draft",
        "query",
        "Các câu dưới đây là bản nháp query. Hãy kiểm tra chúng còn đúng các điều kiện bạn muốn, rồi chọn Dùng câu này để tìm.",
        (
            "giup toi viet query",
            "goi y query",
            "tim canh",
            "tim xe",
            "pedestrian",
            "tu trai sang phai",
        ),
    ),
    AnswerCard(
        "empty.checks",
        "empty",
        "Kiểm tra query, mode, bộ lọc và trạng thái embedding. "
        "Video phải được xử lý và công bố theo pipeline hiện tại mới được tìm thấy. "
        "Kết quả rỗng không chứng minh toàn kho không có sự kiện bạn hỏi.",
        ("khong co ket qua", "khong tim thay", "tra rong", "khong ra", "no results", "empty"),
    ),
    AnswerCard(
        "empty.legacy",
        "empty",
        "Dữ liệu legacy còn lưu không có nghĩa đã được công bố cho luồng tìm kiếm mới. "
        "Admin cần kiểm tra publication và việc xử lý theo pipeline hiện tại trước khi kết luận do query.",
        ("legacy", "ban cu", "du lieu cu", "pipeline moi"),
    ),
    AnswerCard(
        "datasets.steps",
        "datasets",
        "Đăng nhập engineer, bấm LƯU/KEEP ở kết quả tìm kiếm, rồi mở Bản nháp dataset. "
        "Kiểm tra video và mốc thời gian, bỏ mục không cần bằng thùng rác, rồi bấm LƯU DATASET.",
        ("luu scene", "luu canh", "luu ket qua", "tao dataset", "luu dataset", "ban nhap", "draft"),
    ),
    AnswerCard(
        "datasets.title",
        "datasets",
        "Tên dataset được tạo theo query đầu tiên. Giao diện bản nháp hiện chưa có ô nhập tên riêng.",
        ("ten dataset", "doi ten", "dat ten", "nhap ten", "ten ban nhap"),
    ),
    AnswerCard(
        "datasets.export",
        "datasets",
        "Mở Tập dữ liệu, chọn dataset đã lưu rồi tải manifest JSONL, video ZIP hoặc bundle. "
        "Bạn cần đăng nhập và có quyền truy cập dữ liệu xuất.",
        ("xuat", "tai ve", "jsonl", "zip", "bundle", "download"),
    ),
    AnswerCard(
        "datasets.storage",
        "datasets",
        "Danh sách dataset và bản nháp được lưu trong localStorage của trình duyệt. "
        "Hãy dùng cùng trình duyệt/tài khoản và tránh xóa dữ liệu trang; danh sách này không tự đồng bộ giữa các máy.",
        ("localstorage", "mat dataset", "trinh duyet", "dong bo", "may khac", "luu o dau"),
    ),
    AnswerCard(
        "datasets.roles",
        "datasets",
        "Chức năng tạo bản nháp dataset dành cho engineer. Admin có chức năng tiếp nhận/quản trị và không có quyền tạo bản nháp engineer trong giao diện này.",
        ("admin tao dataset", "quyen dataset", "engineer", "admin"),
    ),
    AnswerCard(
        "ingestion.steps",
        "ingestion",
        "Admin mở Nạp video (/ingest), tải video và đăng ký xử lý. "
        "Chọn VIEW ở tác vụ để xem tiến độ và đầu ra thực tế; tạo tác vụ chưa đồng nghĩa xử lý xong.",
        ("upload", "ingest", "nhap video", "tai video", "tien do", "tac vu"),
    ),
    AnswerCard(
        "ingestion.reprocess",
        "ingestion",
        "Nếu video gốc còn trong MinIO, backend có thể reprocess từ nguồn đã lưu thay vì upload lại. "
        "Thao tác này cần quyền admin; chat không tự gọi reprocess hoặc gửi tác vụ.",
        ("reprocess", "xu ly lai", "upload lai", "video goc"),
    ),
    AnswerCard(
        "ingestion.duration",
        "ingestion",
        "Chat chưa có phép đo đủ để dự báo thời gian xử lý video hoặc cả kho. "
        "Hãy xem tiến độ tác vụ và đo một nhóm đại diện với cấu hình đang dùng.",
        ("xu ly bao lau", "bao gio xong", "thoi gian xu ly", "thoi gian hoan thanh"),
    ),
    AnswerCard(
        "account.roles",
        "account",
        "Engineer tìm kiếm và tạo dataset; admin tiếp nhận video và quản trị. "
        "Quyền do backend kiểm tra từ phiên đăng nhập, không thay đổi bằng lời yêu cầu trong chat.",
        ("quyen", "vai tro", "role", "admin", "engineer"),
    ),
    AnswerCard(
        "account.session",
        "account",
        "Nếu phiên hết hạn, hãy đăng nhập lại tại /auth. Chat không xem hoặc đặt lại mật khẩu của bạn.",
        ("het han", "dang nhap", "mat khau", "token"),
    ),
    AnswerCard(
        "account.register",
        "account",
        "Bạn đăng ký tại /auth; tài khoản đăng ký mới là engineer. Chat không tự cấp quyền admin.",
        ("dang ky", "register", "tao tai khoan"),
    ),
    AnswerCard(
        "latency.first_load",
        "latency",
        "Lần đầu nạp model có thể chậm hơn các lần sau. "
        "Query gọn và rõ ý giúp diễn đạt nhưng không bảo đảm nhanh hơn; cần đo trước khi nêu độ trễ hay phần trăm cải thiện.",
        ("cham", "nhanh", "lan dau", "latency", "toc do"),
    ),
    AnswerCard(
        "latency.429",
        "latency",
        "NVIDIA 429 là giới hạn tần suất gọi API. Nó có thể làm chậm hoặc gián đoạn lượt gọi AI; không chứng minh dữ liệu đã mất.",
        ("429", "rate limit", "gioi han tan suat"),
    ),
    AnswerCard(
        "latency.502",
        "latency",
        "502 là lỗi upstream; timeout là hết thời gian chờ. "
        "Với chat, khi không nhận được câu trả lời hợp lệ, hệ thống trả hướng dẫn có sẵn và thông báo lý do.",
        ("502", "timeout", "loi upstream"),
    ),
    AnswerCard(
        "status.scope",
        "overview",
        "Chat chỉ đọc một số trạng thái được phép: số video có publication và trạng thái embedding; admin xem thêm số tác vụ chờ/đang xử lý. "
        "Chat chưa đọc RAM, dung lượng ổ đĩa hoặc tiến độ/cờ tạm dừng của bộ điều phối ngoài ứng dụng.",
        (
            "trang thai",
            "hien tai",
            "bao nhieu video",
            "ram",
            "dung luong",
            "tam dung",
            "1000 video",
        ),
    ),
    AnswerCard(
        "clarify.topic",
        "overview",
        "Bạn đang hỏi về tìm kiếm, bản nháp dataset, tài khoản hay xử lý video? Hãy nêu thao tác hoặc lỗi bạn đang gặp.",
        (),
    ),
    AnswerCard(
        "clarify.scene",
        "query",
        "Bạn muốn tìm cảnh nào? Hãy nêu đối tượng, hành động và các điều kiện bắt buộc để tôi gợi ý query.",
        (),
    ),
    AnswerCard(
        "clarify.query_edit",
        "query",
        "Bạn muốn thêm, bỏ hoặc đổi điều kiện nào trong câu tìm hiện tại? "
        "Hãy nêu rõ điều kiện mới; tôi sẽ giữ các phần còn lại.",
        (),
    ),
    AnswerCard(
        "clarify.query_context",
        "query",
        "Tôi chưa có câu tìm cần sửa trong cuộc trò chuyện này. "
        "Bạn hãy gửi lại mô tả cảnh hoặc viết một query trước.",
        (),
    ),
)
CARD_BY_ID = {card.id: card for card in CARDS}


def select_answer_cards(message: str, history: list[str] | None = None) -> list[AnswerCard]:
    current, previous = plain(message), plain(" ".join((history or [])[-3:]))

    def score(card):
        return sum(
            (len(term.split()) + 1)
            * (
                4 * bool(re.search(r"\b" + re.escape(term) + r"\b", current))
                + bool(re.search(r"\b" + re.escape(term) + r"\b", previous))
            )
            for term in card.keywords
        )

    ranked = sorted(CARDS, key=score, reverse=True)
    selected = [card for card in ranked if score(card) > 0][:8]
    return list(
        {
            card.id: card
            for card in [
                *selected,
                CARD_BY_ID["clarify.topic"],
                CARD_BY_ID["clarify.scene"],
                CARD_BY_ID["query.draft"],
                *CARDS,
            ]
            if card.id not in {"clarify.query_edit", "clarify.query_context"}
        }.values()
    )


def primary_answer(cards: list[AnswerCard]) -> AnswerCard:
    return cards[0]


def display_cards(message: str, cards: list[AnswerCard]) -> list[AnswerCard]:
    if len(cards) < 2:
        return cards
    value = plain(message)
    second_is_requested = any(
        re.search(r"\b" + re.escape(term) + r"\b", value) for term in cards[1].keywords
    )
    if message.count("?") >= 2 or (
        re.search(r"\b(?:va|dong thoi|and)\b", value) and second_is_requested
    ):
        return cards
    return cards[:1]
