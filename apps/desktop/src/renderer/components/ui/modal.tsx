import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

let openModals = 0

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  maxWidth?: number
  headerExtra?: ReactNode
}

/**
 * Modal primitive: fixed backdrop, ESC to close, click on backdrop closes,
 * focus starts inside (an `autoFocus` field wins), stays inside, and goes back
 * to where it was; body scroll locked.
 * Renders via portal so stacking contexts above the app shell don't clip it.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth,
  headerExtra,
}: ModalProps): JSX.Element | null {
  const { t } = useTranslation()
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const opener = useRef<Element | null>(null)
  const wasOpen = useRef(false)
  // Read while rendering: by the time an effect runs, `autoFocus` has moved it.
  if (open && !wasOpen.current) opener.current = document.activeElement
  wasOpen.current = open

  useEffect(() => {
    if (!open) return
    const original = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return (): void => {
      document.body.style.overflow = original
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handler = (e: globalThis.KeyboardEvent): void => {
      // A list that took this Escape may be gone before React hears of it.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', handler)
    return (): void => window.removeEventListener('keydown', handler)
  }, [open, onClose])

  useEffect(() => {
    if (!open) return
    const node = bodyRef.current
    if (!node || node.contains(document.activeElement)) return
    const first = node.querySelector<HTMLElement>(
      'input, select, textarea, button:not([data-wm-close])',
    )
    first?.focus()
  }, [open])

  // The page behind takes no focus while a dialog is over it.
  useEffect(() => {
    if (!open) return
    const page = document.getElementById('root')
    if (!page) return
    openModals++
    page.inert = true
    return (): void => {
      if (--openModals === 0) page.inert = false
      if (opener.current instanceof HTMLElement) opener.current.focus()
    }
  }, [open])

  const onBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>): void => {
      if (e.target === e.currentTarget) onClose()
    },
    [onClose],
  )

  const onDialogKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Stopped here, the key never reaches the window listener above. A list or
    // calendar open inside the dialog takes the first Escape for itself.
    if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    e.stopPropagation()
  }

  if (!open) return null

  return createPortal(
    <div
      className="wm-modal-backdrop"
      role="presentation"
      onMouseDown={onBackdropClick}
    >
      <div
        className="wm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={onDialogKey}
        style={maxWidth ? { maxWidth } : undefined}
      >
        <header className="wm-modal__header">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              flex: 1,
              minWidth: 0,
            }}
          >
            <h2 className="wm-modal__title">{title}</h2>
            {headerExtra}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="wm-modal__close"
            aria-label={t('common.close')}
            data-wm-close
          >
            ×
          </button>
        </header>
        <div className="wm-modal__body" ref={bodyRef}>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}
