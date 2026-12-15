import React, { useState, useRef } from 'react'
import {
  Search,
  Shield,
  User,
  UserPlus,
  Filter,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  UserX
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { StatusNotice } from '../common/StatusNotice'
import { AdminDialog } from './AdminDialog'
import { AdminRequestError } from './AdminRequestError'
import { useToast } from '../../context/ToastContext'

export const UserManagementTable = () => {
  const { usersList, usersLoading, usersError, refreshUsersList, toggleUserRole, toggleUserStatus, createUser } = useAuth()
  const { addToast } = useToast()

  const [actionError, setActionError] = useState(null)
  const [pendingUser, setPendingUser] = useState(null)
  const actionPending = useRef(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [currentPage, setCurrentPage] = useState(1)
  const pageSize = 5

  const [showAddModal, setShowAddModal] = useState(false)
  const submittingRef = useRef(false)
  const [isCreating, setIsCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRole, setNewRole] = useState('engineer')

  const filteredUsers = (usersList || []).filter((u) => {
    const name = u.display_name || u.name || ''
    const email = u.email || ''
    const matchesSearch =
      name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      email.toLowerCase().includes(searchQuery.toLowerCase())
    const matchesRole = roleFilter === 'all' || u.role === roleFilter
    return matchesSearch && matchesRole
  })

  const totalPages = Math.ceil(filteredUsers.length / pageSize) || 1
  const paginatedUsers = filteredUsers.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )

  const handleRoleToggle = async (user) => {
    const roleCycle = {
      engineer: 'admin',
      admin: 'engineer'
    }
    const nextRole = roleCycle[user.role] || 'engineer'
    if (actionPending.current) return
    actionPending.current = true
    setPendingUser(user.id)
    setActionError(null)
    try {
      await toggleUserRole(user.id, nextRole)
      addToast(`Updated ${(user.display_name || user.email)} role to ${nextRole.toUpperCase()}`, 'info')
    } catch (err) {
      setActionError(err)
    } finally { actionPending.current = false; setPendingUser(null) }
  }

  const handleStatusToggle = async (user) => {
    const nextStatus = !user.is_active
    if (actionPending.current) return
    actionPending.current = true
    setPendingUser(user.id)
    setActionError(null)
    try {
      await toggleUserStatus(user.id, nextStatus)
      addToast(`Updated ${(user.display_name || user.email)} status to ${nextStatus ? 'ACTIVE' : 'SUSPENDED'}`, 'info')
    } catch (err) {
      setActionError(err)
    } finally { actionPending.current = false; setPendingUser(null) }
  }

  const handleAddUser = async (e) => {
    e.preventDefault()
    if (submittingRef.current) return
    if (!newName.trim() || !newEmail.trim() || !newPassword) {
      addToast('Please fill out all user details', 'error')
      return
    }

    try {
      submittingRef.current = true
      setIsCreating(true)
      setActionError(null)
      await createUser(newName.trim(), newEmail.trim(), newPassword, newRole)
      addToast(`User ${newName} created successfully!`, 'success')
      setShowAddModal(false)
      setNewName('')
      setNewEmail('')
      setNewPassword('')
    } catch (err) {
      setActionError(err)
    } finally {
      submittingRef.current = false
      setIsCreating(false)
    }
  }

  return (
    <div className="space-y-6 font-mono animate-fadeIn">
      {actionError && !showAddModal && <AdminRequestError error={actionError} />}
      {usersError && <AdminRequestError error={usersError} onRetry={refreshUsersList} stale={Boolean(usersList?.length)} />}
      {usersLoading && <StatusNotice busy title="Loading user accounts" />}
      {/* Table Action Bar */}
      <div className="scene-panel flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 p-5 min-w-0">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-black absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Filter accounts by name or email" placeholder="FILTER ACCOUNTS BY NAME / EMAIL..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setCurrentPage(1)
            }}
            className="w-full bg-[#F7F4EE] dark:bg-stone-900 text-black dark:text-white text-xs font-bold pl-10 pr-4 py-2.5 border-2 border-black shadow-[2px_2px_0px_0px_#000] uppercase outline-none"
          />
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex flex-wrap items-center gap-1 bg-[#F7F4EE] dark:bg-stone-900 p-1 border-2 border-black text-xs">
            <Filter className="w-3.5 h-3.5 text-stone-600 dark:text-stone-400 ml-1" />
            <button
              type="button"
              aria-pressed={roleFilter === 'all'}
              onClick={() => { setRoleFilter('all'); setCurrentPage(1) }}
              className="scene-button scene-button-choice scene-button-sm"
            >
              ALL
            </button>
            <button
              type="button"
              aria-pressed={roleFilter === 'admin'}
              onClick={() => { setRoleFilter('admin'); setCurrentPage(1) }}
              className="scene-button scene-button-choice scene-button-sm"
            >
              ADMINS
            </button>
            <button
              type="button"
              aria-pressed={roleFilter === 'engineer'}
              onClick={() => { setRoleFilter('engineer'); setCurrentPage(1) }}
              className="scene-button scene-button-choice scene-button-sm"
            >
              ENGINEERS
            </button>
          </div>

          <button
            type="button"
            onClick={() => { setActionError(null); setShowAddModal(true) }}
            className="scene-button scene-button-primary scene-button-sm"
          >
            <UserPlus className="w-3.5 h-3.5" /> ADD USER
          </button>
        </div>
      </div>

      {/* Dense Brutalist Table */}
      <div className="scene-panel overflow-hidden min-w-0">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#F7F4EE] dark:bg-stone-900 text-black dark:text-white uppercase tracking-wider text-[11px] font-black border-b-2 border-black">
                <th className="py-3.5 px-6">USER DETAILS</th>
                <th className="py-3.5 px-6">ROLE</th>
                <th className="py-3.5 px-6">STATUS</th>
                <th className="py-3.5 px-6">REGISTERED</th>
                <th className="py-3.5 px-6 text-right">PRIVILEGES & ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-black/10">
              {paginatedUsers.length > 0 ? (
                paginatedUsers.map((u) => {
                  const displayName = u.display_name || u.name || 'Anonymous User'
                  const avatarUrl = u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.email}`
                  const isActive = u.is_active !== undefined ? u.is_active : u.status === 'active'
                  const createdDate = u.created_at ? new Date(u.created_at).toLocaleDateString() : (u.created || 'N/A')

                  return (
                    <tr key={u.id} className="hover:bg-[#F7F4EE] dark:hover:bg-stone-900 transition-colors">
                      <td className="py-4 px-6">
                        <div className="flex items-center gap-3">
                          <img
                            src={avatarUrl}
                            alt={displayName}
                            className="w-9 h-9 border border-black shrink-0 bg-stone-100"
                          />
                          <div>
                            <div className="font-black text-black dark:text-white text-sm">{displayName}</div>
                            <div className="text-stone-600 dark:text-stone-400 font-mono text-[11px]">{u.email}</div>
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-6">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-black uppercase border ${
                            u.role === 'admin'
                              ? 'bg-[#FF5500] text-black border-black shadow-[1px_1px_0px_0px_#000]'
                              : 'bg-white dark:bg-stone-800 text-black dark:text-white border-black'
                          }`}
                        >
                          {u.role === 'admin' ? <Shield className="w-3 h-3" /> : <User className="w-3 h-3" />}
                          {u.role}
                        </span>
                      </td>

                      <td className="py-4 px-6">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-black uppercase border ${
                            isActive
                              ? 'bg-[#00D084] text-black border-black shadow-[1px_1px_0px_0px_#000]'
                              : 'bg-red-100 text-red-900 border-red-600'
                          }`}
                        >
                          {isActive ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" />
                          )}
                          {isActive ? 'ACTIVE' : 'SUSPENDED'}
                        </span>
                      </td>

                      <td className="py-4 px-6 font-bold text-stone-600 dark:text-stone-400 text-xs">
                        {createdDate}
                      </td>

                      <td className="py-4 px-6 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={pendingUser !== null}
                            onClick={() => handleRoleToggle(u)}
                            className="scene-button scene-button-secondary scene-button-sm"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-orange-700 dark:text-orange-400" /> CHANGE ROLE
                          </button>

                          <button
                            type="button"
                            disabled={pendingUser !== null}
                            onClick={() => handleStatusToggle(u)}
                            className={`scene-button scene-button-sm ${isActive ? 'scene-button-danger' : 'scene-button-primary'}`}
                          >
                            <UserX className="w-3.5 h-3.5" />
                            {isActive ? 'SUSPEND' : 'ACTIVATE'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-stone-600 dark:text-stone-400 text-sm">
                    {usersError ? 'User accounts could not be loaded.' : usersLoading ? 'Loading user accounts…' : '[NO USERS MATCHING FILTER CRITERIA]'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="p-4 bg-[#F7F4EE] dark:bg-stone-900 border-t-2 border-black flex flex-wrap items-center justify-between gap-3 text-xs text-stone-600 dark:text-stone-400">
          <div>
            SHOWING <span className="font-black text-black dark:text-white">{usersError && !usersList?.length || usersLoading ? '—' : filteredUsers.length}</span> MATCHING LOADED ACCOUNTS
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage === 1}
              aria-label="Previous users page"
              onClick={() => setCurrentPage(currentPage - 1)}
              className="scene-button scene-button-secondary scene-button-sm"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-bold">
              PAGE {currentPage} OF {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage === totalPages}
              aria-label="Next users page"
              onClick={() => setCurrentPage(currentPage + 1)}
              className="scene-button scene-button-secondary scene-button-sm"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Add User Modal */}
      {showAddModal && (
        <AdminDialog title="Provision new account" busy={isCreating} onClose={() => setShowAddModal(false)}>
          {actionError && <AdminRequestError error={actionError} />}
            <form onSubmit={handleAddUser} className="space-y-4">
              <div>
                <label htmlFor="new-user-name" className="block text-[11px] font-black uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                  FULL NAME:
                </label>
                <input
                  type="text"
                  id="new-user-name"
                  disabled={isCreating}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Alex Rivera"
                  className="w-full bg-white dark:bg-stone-800 text-black dark:text-white text-xs font-bold px-3 py-2.5 border-2 border-black shadow-[2px_2px_0px_0px_#000] outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="new-user-email" className="block text-[11px] font-black uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                  EMAIL ADDRESS:
                </label>
                <input
                  type="email"
                  id="new-user-email"
                  disabled={isCreating}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="alex@scenesearch.ai"
                  className="w-full bg-white dark:bg-stone-800 text-black dark:text-white text-xs font-bold px-3 py-2.5 border-2 border-black shadow-[2px_2px_0px_0px_#000] outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="new-user-password" className="block text-[11px] font-black uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                  PASSWORD (MIN 8 CHARS):
                </label>
                <input
                  type="password"
                  minLength={8}
                  id="new-user-password"
                  disabled={isCreating}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-white dark:bg-stone-800 text-black dark:text-white text-xs font-bold px-3 py-2.5 border-2 border-black shadow-[2px_2px_0px_0px_#000] outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="new-user-role" className="block text-[11px] font-black uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1">
                  ACCESS ROLE:
                </label>
                <select
                  id="new-user-role"
                  disabled={isCreating}
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  className="w-full bg-white dark:bg-stone-800 text-black dark:text-white text-xs font-bold px-3 py-2.5 border-2 border-black shadow-[2px_2px_0px_0px_#000] outline-none uppercase"
                >
                  <option value="engineer">ENGINEER (Search & Annotation)</option>
                  <option value="admin">ADMINISTRATOR (Full Privileges)</option>
                </select>
              </div>

              <div className="flex gap-3 pt-3 border-t-2 border-black">
                <button
                  type="button"
                  disabled={isCreating}
                  onClick={() => setShowAddModal(false)}
                  className="scene-button scene-button-secondary scene-button-sm flex-1"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="scene-button scene-button-primary scene-button-sm flex-1"
                >
                  {isCreating ? 'CREATING...' : 'SAVE USER'}
                </button>
              </div>
            </form>
        </AdminDialog>
      )}
    </div>
  )
}
