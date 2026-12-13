import { FlaskConical } from 'lucide-react'
import { useLanguage } from '../../context/LanguageContext'

export function DemoNotice() {
  const { isVietnamese } = useLanguage()
  return (
    <div role="status" className="flex items-center justify-center gap-2 bg-[#FFD700] text-black border-b-2 border-black px-4 py-1.5 text-center font-mono text-[11px] font-black uppercase tracking-wider">
      <FlaskConical aria-hidden="true" className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
      <span>{isVietnamese ? 'Bản nháp lưu trên trình duyệt. Dataset đã lưu thuộc tài khoản. Tìm kiếm và tải xuống sử dụng dữ liệu hệ thống.' : 'Drafts stay in this browser. Saved datasets belong to your account. Search and downloads use live system data.'}</span>
    </div>
  )
}
