import {
  ChartSpline,
  FileInput,
  House,
  ListOrdered,
  LogOut,
  Plus,
  Repeat,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom'
import wimmLogoIcon from '../assets/images/wimm-logo-icon.png'
import wimmLogo from '../assets/images/wimm-logo.png'
import { useAuth } from '../context/auth-context'
import { useGlassStage } from '../glass/glass-surface'
import { announceEntrance, prefersReducedMotion } from '../glass/motion'
import { shortcut } from '../lib/shortcut'
import { QuickAddModal, type QuickAddTab } from './quick-add-modal'
import { Button } from './ui/button'

const NAV: { to: string; labelKey: string; icon: LucideIcon; end?: boolean }[] = [
  { to: '/', labelKey: 'nav.home', icon: House, end: true },
  { to: '/forecast', labelKey: 'nav.forecast', icon: ChartSpline },
  { to: '/transactions', labelKey: 'nav.transactions', icon: ListOrdered },
  { to: '/imports', labelKey: 'nav.imports', icon: FileInput },
  { to: '/recurrences', labelKey: 'nav.recurrences', icon: Repeat },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
]

const LEAVE_MS = 110

export function AppLayout(): JSX.Element {
  const { t } = useTranslation()
  const { logout, state, mode } = useAuth()
  const navigate = useNavigate()
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [initialTab, setInitialTab] = useState<QuickAddTab>('transaction')

  const openQuickAdd = useCallback((tab: QuickAddTab = 'transaction'): void => {
    setInitialTab(tab)
    setQuickAddOpen(true)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openQuickAdd('transaction')
      }
    }
    window.addEventListener('keydown', onKey)
    return (): void => window.removeEventListener('keydown', onKey)
  }, [openQuickAdd])

  const handleLogout = async (): Promise<void> => {
    await logout()
    navigate('/login')
  }

  const session = state.status === 'authenticated' ? state.user : null
  const context = useMemo(() => ({ openQuickAdd }), [openQuickAdd])

  return (
    <div className="mx-auto flex max-w-[1640px] items-start gap-3.5 px-3.5 text-fg">
      <aside className="wm-rail wm-glass my-3.5">
        <NavLink
          to="/"
          end
          className="mb-1 flex shrink-0 justify-center px-2 min-[1120px]:justify-start"
          title={t('layout.logoHome')}
          aria-label={t('layout.logoHome')}
        >
          <img src={wimmLogo} alt="" className="wm-rail__wide h-[26px] w-auto" decoding="async" />
          <img
            src={wimmLogoIcon}
            alt=""
            className="wm-rail__narrow h-5 w-auto max-w-10 object-contain"
            decoding="async"
          />
        </NavLink>
        <Button
          variant="primary"
          onClick={() => openQuickAdd('transaction')}
          title={t('layout.quickAddTitle', { shortcut: shortcut('K') })}
          aria-label={t('layout.add')}
          className="h-10 shrink-0"
        >
          <Plus className="size-4 shrink-0" strokeWidth={2.25} aria-hidden />
          <span className="wm-rail__wide">{t('layout.add')}</span>
          <kbd
            className="wm-rail__wide ml-0.5 rounded-xs bg-black/20 px-1.5 py-1 font-sans text-[0.7rem] font-semibold leading-none"
            aria-hidden
          >
            {shortcut('K')}
          </kbd>
        </Button>
        <RailLinks />
        <div className="mt-auto flex min-w-0 items-center justify-between gap-2 border-t border-line pl-2 pt-2.5 max-[1119px]:justify-center max-[1119px]:pl-0">
          {session ? (
            <span
              className="wm-rail__wide min-w-0 truncate py-2 text-wm-sm text-fg-muted"
              title={`${session.username} · ${session.email}`}
            >
              @{session.username}
            </span>
          ) : null}
          {/* Hidden in local mode: there is no session to end there, so
              `logout()` is a deliberate no-op and `/login` redirects away. A
              button that is present but silently does nothing is worse than
              no button -- it tells the user an action exists when it does
              not. While the mode is still resolving (`null`) the control
              stays hidden rather than flashing in and out. */}
          {mode?.mode === 'hosted' ? (
            <button
              type="button"
              onClick={() => void handleLogout()}
              title={t('layout.signOut')}
              aria-label={t('layout.signOut')}
              className="grid size-9 shrink-0 place-items-center rounded-sm border-0 bg-transparent text-fg-muted transition-colors duration-wm-fast hover:bg-surface-2 hover:text-fg"
            >
              <LogOut className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-1.5 pb-10 pt-5">
        <Screen context={context} />
      </main>
      <QuickAddModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        initialTab={initialTab}
      />
    </div>
  )
}

function RailLinks(): JSX.Element {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const active = NAV.findIndex((item) => matchPath({ path: item.to, end: item.end }, pathname))
  const previous = useRef(active)
  const direction = useRef<'up' | 'down' | undefined>(undefined)
  if (active !== previous.current) {
    direction.current = previous.current < 0 ? undefined : active > previous.current ? 'down' : 'up'
    previous.current = active
  }

  return (
    <nav className="wm-rail__links" aria-label={t('layout.primaryNavAria')}>
      {active >= 0 ? (
        <span
          aria-hidden
          className="wm-rail__pill"
          data-dir={direction.current}
          style={{
            top: `calc(${active} * var(--link-step))`,
            bottom: `calc(${NAV.length - 1 - active} * var(--link-step))`,
          }}
        />
      ) : null}
      {NAV.map(({ to, labelKey, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className="wm-rail__link" title={t(labelKey)}>
          <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="wm-rail__name">{t(labelKey)}</span>
        </NavLink>
      ))}
    </nav>
  )
}

/**
 * The current page. On navigation the old one fades for a moment, then its
 * plates flow into the new layout while the new content comes in.
 */
function Screen({ context }: { context: unknown }): ReactNode {
  const outlet = useOutlet(context)
  const { pathname } = useLocation()
  const stage = useGlassStage()
  const [shown, setShown] = useState(() => {
    announceEntrance()
    return pathname
  })
  const scrolledBy = useRef(0)
  const leaving = pathname !== shown
  const page = useRef(outlet)
  if (!leaving) page.current = outlet

  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(
      () => {
        scrolledBy.current = window.scrollY
        announceEntrance()
        setShown(pathname)
      },
      prefersReducedMotion() ? 0 : LEAVE_MS,
    )
    return () => clearTimeout(timer)
  }, [leaving, pathname])

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
    stage.current?.enter(scrolledBy.current)
  }, [shown, stage])

  return (
    <div key={shown} className="wm-screen" data-leaving={leaving || undefined}>
      {page.current}
    </div>
  )
}
