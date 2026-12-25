import {
  createContext,
  useContext,
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

interface TabsContextValue {
  value: string
  setValue: (v: string) => void
  id: string
}

const TabsContext = createContext<TabsContextValue | undefined>(undefined)

interface TabsProps {
  defaultValue: string
  value?: string
  onValueChange?: (value: string) => void
  children: ReactNode
}

/**
 * Accessible tabs (compound component). Controlled or uncontrolled.
 * Subcomponents: `Tabs.List` wraps the strip, `Tabs.Trigger` is a button,
 * and `Tabs.Panel` renders only when its value matches.
 */
export function Tabs({
  defaultValue,
  value,
  onValueChange,
  children,
}: TabsProps): JSX.Element {
  const [internal, setInternal] = useState(defaultValue)
  const active = value ?? internal
  const id = useId()
  const setValue = (v: string): void => {
    if (value === undefined) setInternal(v)
    onValueChange?.(v)
  }

  return (
    <TabsContext.Provider value={{ value: active, setValue, id }}>
      {children}
    </TabsContext.Provider>
  )
}

function useTabs(): TabsContextValue {
  const ctx = useContext(TabsContext)
  if (!ctx) throw new Error('Tabs.* must be used within a <Tabs> root')
  return ctx
}

interface TabListProps {
  children: ReactNode
  ariaLabel?: string
}

/** Tab reaches the strip once; the arrows, Home and End move inside it. */
function moveBetweenTabs(e: KeyboardEvent<HTMLDivElement>): void {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
  const at = tabs.indexOf(document.activeElement as HTMLElement)
  const to = {
    ArrowRight: (at + 1) % tabs.length,
    ArrowLeft: (at - 1 + tabs.length) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[e.key]
  if (at < 0 || to === undefined) return
  e.preventDefault()
  tabs[to].click()
  // After the panel is in: a form in it may take the focus for itself.
  requestAnimationFrame(() => tabs[to].focus())
}

Tabs.List = function TabList({ children, ariaLabel }: TabListProps): JSX.Element {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="wm-tabs"
      onKeyDown={moveBetweenTabs}
    >
      {children}
    </div>
  )
}

interface TabTriggerProps {
  value: string
  children: ReactNode
}

Tabs.Trigger = function TabTrigger({
  value,
  children,
}: TabTriggerProps): JSX.Element {
  const { value: active, setValue, id } = useTabs()
  const selected = active === value
  return (
    <button
      type="button"
      role="tab"
      id={`${id}-tab-${value}`}
      aria-selected={selected}
      aria-controls={selected ? `${id}-panel` : undefined}
      tabIndex={selected ? 0 : -1}
      className="wm-tab"
      onClick={() => setValue(value)}
    >
      {children}
    </button>
  )
}

interface TabPanelProps {
  value: string
  children: ReactNode
}

Tabs.Panel = function TabPanel({
  value,
  children,
}: TabPanelProps): JSX.Element | null {
  const { value: active, id } = useTabs()
  if (active !== value) return null
  return (
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${value}`}>
      {children}
    </div>
  )
}
