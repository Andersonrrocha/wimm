import { createContext, useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { GlassStage } from './stage'

const StageContext = createContext<RefObject<GlassStage | null> | null>(null)

/** The landscape behind the whole app, and the glass under every `[data-glass]`. */
export function GlassSurface({ children }: { children: ReactNode }): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<GlassStage | null>(null)

  useEffect(() => {
    const created = new GlassStage(root.current!, canvas.current!)
    stage.current = created
    return () => {
      stage.current = null
      created.destroy()
    }
  }, [])

  return (
    <StageContext.Provider value={stage}>
      <div ref={root} className="wm-stage">
        <canvas ref={canvas} aria-hidden className="wm-stage__canvas" />
        {children}
      </div>
    </StageContext.Provider>
  )
}

export function useGlassStage(): RefObject<GlassStage | null> {
  const stage = useContext(StageContext)
  if (!stage) throw new Error('useGlassStage must be used inside <GlassSurface>')
  return stage
}
