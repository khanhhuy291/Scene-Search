import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { StatusNotice } from '../common/StatusNotice'

export const AdminRequestError = ({ error, onRetry, stale = false }) => {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const message = error?.status === 401 ? 'Your session expired. Sign in again to continue.'
    : error?.status === 403 ? 'This action requires an administrator account.'
      : 'Could not complete the request. Check your connection and retry.'
  return <StatusNotice tone="error" title="Request unavailable">
    <p>{message}</p>
    {stale && <p>Showing the last successful update. Data may be stale.</p>}
    {error?.status === 401
      ? <button type="button" className="scene-button scene-button-secondary scene-button-sm" onClick={async () => { await logout(); navigate('/auth?mode=login') }}>Sign in again</button>
      : error?.status !== 403 && onRetry && <button type="button" className="scene-button scene-button-secondary scene-button-sm" onClick={onRetry}>Retry</button>}
  </StatusNotice>
}
