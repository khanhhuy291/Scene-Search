const labels = {
  all: ['Tất cả', 'All'], pending: ['Chờ tiếp nhận', 'Pending'], queued: ['Đã xếp hàng', 'Queued'],
  processing: ['Đang xử lý', 'Processing'], retrying: ['Đang thử lại', 'Retrying'],
  completed: ['Hoàn tất', 'Completed'], reused: ['Tái sử dụng', 'Reused'],
  failed: ['Thất bại', 'Failed'], cancelled: ['Đã hủy', 'Cancelled']
}

export const ingestionStatusLabel = (status, isVietnamese) => labels[status]?.[isVietnamese ? 0 : 1] || (isVietnamese ? 'Chưa rõ' : 'Unknown')
