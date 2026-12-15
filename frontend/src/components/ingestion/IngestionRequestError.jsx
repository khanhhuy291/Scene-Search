import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'
import { StatusNotice } from '../common/StatusNotice'

export const IngestionRequestError = ({ title, error, onRetry }) => {
  const { isVietnamese } = useLanguage()
  const { logout } = useAuth()
  const navigate = useNavigate()
  const text = (vi, en) => isVietnamese ? vi : en
  const messages = {
    401: text('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục.', 'Your session expired. Sign in again to continue.'),
    403: text('Bạn không có quyền thực hiện thao tác này. Hãy dùng tài khoản quản trị viên.', 'You do not have permission for this action. Use an administrator account.'),
    409: text('Video đang được xử lý hoặc trạng thái đã thay đổi. Hãy tải lại danh sách trước khi tiếp tục.', 'The video is already processing or its state changed. Refresh the list before continuing.'),
    413: text('Video vượt quá giới hạn 500 MB. Hãy chọn tệp nhỏ hơn.', 'The video exceeds the 500 MB limit. Choose a smaller file.'),
    415: text('Định dạng video không được hỗ trợ. Hãy chọn MP4, MOV, MKV hoặc WEBM.', 'Unsupported video format. Choose MP4, MOV, MKV or WEBM.'),
    422: text('Thông tin video chưa hợp lệ. Hãy kiểm tra tệp đã chọn.', 'The video data is invalid. Check the selected file.')
  }
  const message = messages[error.status] || (error.status == null || error.status === 0
    ? text('Không kết nối được máy chủ. Kiểm tra kết nối rồi thử lại.', 'Could not connect to the server. Check your connection and retry.')
    : text('Chưa thể hoàn tất yêu cầu. Hãy thử lại sau.', 'The service could not complete the request. Please retry later.'))
  return <StatusNotice tone="error" title={title}>
    <p>{message}</p>
    {error.status === 401 ? <button type="button" onClick={async () => { await logout(); navigate('/auth?mode=login') }} className="scene-button scene-button-sm scene-button-secondary">{text('Đăng nhập lại', 'Sign in again')}</button>
      : onRetry && ![403, 409, 413, 415, 422].includes(error.status) && <button type="button" onClick={onRetry} className="scene-button scene-button-sm scene-button-secondary">{text('Thử lại', 'Retry')}</button>}
  </StatusNotice>
}
