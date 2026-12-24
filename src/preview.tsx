import { Eye, Maximize, Minimize, Minus, Plus } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { width, height, logo, type Page } from './layout.ts'

function Paper({ page, index, image }: { page: Page, index: number, image?: string }) {
  return <svg class="paper" viewBox={`0 0 ${width} ${height}`} aria-label={`Seite ${index + 1}`}>
    {image && <image href={image} {...logo} />}
    {page.map(op => op.kind === 'text'
      ? <text x={op.x} y={op.y} font-size={op.size} font-weight={op.bold ? 700 : 400}>{op.value}</text>
      : <rect x={op.x} y={op.y} width={op.width} height={op.height} fill={`rgb(${op.gray} ${op.gray} ${op.gray})`} />)}
  </svg>
}

export function Preview({ pages, image }: { pages: Page[], image?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(100)
  const [expanded, setExpanded] = useState(false)
  const [fit, setFit] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: size }]) => {
      setFit(Math.min(size.width, size.height * width / height))
    })
    observer.observe(box.current!)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false) }
    document.addEventListener('keydown', onKey)
    return () => {
      observer.disconnect()
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  return <section class={`preview ${expanded ? 'expanded' : ''}`} aria-label="PDF-Vorschau">
    <div class="toolbar">
      <span><Eye size={18} />Vorschau</span>
      <div class="zoom">
        <button title="Verkleinern" disabled={zoom <= 60} onClick={() => setZoom(zoom - 20)}><Minus /></button>
        <button title="An Seite anpassen" class="scale" onClick={() => setZoom(100)}>{zoom}%</button>
        <button title="Vergrößern" disabled={zoom >= 240} onClick={() => setZoom(zoom + 20)}><Plus /></button>
        <i />
        <button title={expanded ? 'Vollbild verlassen' : 'Vollbild'} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Minimize /> : <Maximize />}
        </button>
      </div>
    </div>
    <div class="viewport" ref={box}>
      <div class="papers" style={{ width: fit * zoom / 100 + 'px' }}>
        {pages.map((page, index) => <Paper page={page} index={index} image={image} />)}
      </div>
    </div>
  </section>
}
