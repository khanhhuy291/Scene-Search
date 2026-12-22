import React from 'react'
import { useNavigate } from 'react-router-dom'
import { StatusNotice as DatasetNotice } from '../common/StatusNotice'

import { useAuth } from '../../context/AuthContext'
import { useLanguage } from '../../context/LanguageContext'

export { StatusNotice as DatasetNotice } from '../common/StatusNotice'

export const DatasetRequestError = ({ error, title, onRetry, onRefresh }) => {
  const { isVietnamese } = useLanguage()
  const { logout } = useAuth()
  const navigate = useNavigate()
  const text = (vi, en) => isVietnamese ? vi : en
  const invalidMessage = text('Dữ liệu hoặc tùy chọn chưa hợp lệ. Hãy kiểm tra lại trước khi thử lại.', 'The data or options are invalid. Review them before retrying.')
  const messages = {
    401: text('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục.', 'Your session expired. Sign in again to continue.'),
    403: text('Bạn không có quyền thực hiện thao tác này. Hãy kiểm tra tài khoản đang dùng.', 'You do not have permission for this action. Check the account you are using.'),
    404: text('Dataset không còn khả dụng. Hãy tải lại dữ liệu để kiểm tra.', 'This dataset is no longer available. Refresh the data to check.'),
    409: text('Dataset đã thay đổi. Hãy tải lại dữ liệu mới nhất trước khi tiếp tục.', 'This dataset changed. Refresh the latest data before continuing.'),
    400: invalidMessage,
    422: invalidMessage
  }
  const stale = [404, 409].includes(error.status)
  const message = messages[error.status] || (error.status == null || error.status === 0
    ? text('Không kết nối được máy chủ. Hãy kiểm tra kết nối rồi thử lại.', 'Could not connect to the server. Check your connection and retry.')
    : text('Máy chủ chưa thể hoàn tất yêu cầu. Hãy thử lại sau.', 'The server could not complete the request. Please retry later.'))
  const signIn = async () => { await logout(); navigate('/auth?mode=login') }
  return <DatasetNotice tone="error" title={title}>
    <p>{message}</p>
    {error.status === 401
      ? <button type="button" onClick={signIn} className="scene-button scene-button-sm scene-button-secondary">{text('Đăng nhập lại', 'Sign in again')}</button>
      : stale && onRefresh
        ? <button type="button" onClick={onRefresh} className="scene-button scene-button-sm scene-button-secondary">{text('Tải lại dữ liệu', 'Refresh data')}</button>
        : ![403, 404, 409].includes(error.status) && onRetry
          ? <button type="button" onClick={onRetry} className="scene-button scene-button-sm scene-button-primary">{text('Thử lại', 'Retry')}</button>
          : null}
  </DatasetNotice>
}
