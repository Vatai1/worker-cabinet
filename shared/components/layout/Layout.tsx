import { Outlet } from 'react-router-dom'
import { Toaster } from 'sonner'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { AppBanner } from '@/shared/components/AppBanner'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { ImpersonationBanner } from '@/shared/components/TestSwitcher'
import { ShapesCanvas } from '@/shared/components/three/ShapesCanvas'
import { useUIStore } from '@/shared/store/uiStore'

export function Layout() {
  const backdrop3d = useUIStore((state) => state.backdrop3d)
  return (
    <div className="flex h-screen overflow-hidden gradient-bg pt-[var(--impersonation-offset)]">
      <ImpersonationBanner />
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden lg:ml-[288px]">
        <div className="sticky top-0 z-30">
          <AppBanner />
          <Header />
        </div>
        <main className="relative flex-1 overflow-y-auto">
          {backdrop3d && (
            <div aria-hidden className="backdrop-shell">
              <ShapesCanvas className="h-full w-full opacity-50" density={0.5} />
            </div>
          )}
          <div className="relative mx-auto max-w-7xl p-6 lg:p-12 has-[[data-timesheet-page]]:max-w-none has-[[data-timesheet-page]]:px-3 lg:has-[[data-timesheet-page]]:px-6">
            <Outlet />
          </div>
        </main>
      </div>
      <Toaster position="top-right" richColors closeButton />
      <ConfirmDialog />
    </div>
  )
}
