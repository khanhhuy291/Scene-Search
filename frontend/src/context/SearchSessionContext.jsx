import React, { createContext, useContext, useMemo } from 'react'
import { useAuth } from './AuthContext'

const SearchSessionContext = createContext(null)

export const SearchSessionProvider = ({ children }) => {
  const { user } = useAuth()
  const session = `${user?.id || ''}:${user?.role || ''}`
  const cache = useMemo(() => ({ session, current: null }), [session])
  return <SearchSessionContext.Provider key={cache.session} value={cache}>{children}</SearchSessionContext.Provider>
}

export const useSearchSession = () => {
  const cache = useContext(SearchSessionContext)
  if (!cache) throw new Error('useSearchSession must be used within a SearchSessionProvider')
  return cache
}
