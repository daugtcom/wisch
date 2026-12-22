import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { BUILTIN_THEME_DEFINITIONS, BUILTIN_THEME_IDS } from '../core/theme'
import { loadBuiltinThemeFonts } from '../render/builtin-fonts'
import { createRenderer } from '../render'
import { createPreview } from '../render/preview'
import sample from '../render/sample.typ?raw'
import logo from '../render/logo.svg?raw'

export const Route = createFileRoute('/spike/typst')({
  component: TypstSpike,
})

const files = { 'logo.svg': new TextEncoder().encode(logo) }

function TypstSpike() {
  const [source, setSource] = useState(sample)
  const [fonts, setFonts] = useState<Uint8Array[]>([])
  const [builtinTheme, setBuiltinTheme] = useState('')
  const [status, setStatus] = useState('Rendering…')
  const [download, setDownload] = useState<string>()
  const output = useRef<HTMLDivElement>(null)
  const renderer = useRef<ReturnType<typeof createRenderer>>(null)
  const preview = useRef<ReturnType<typeof createPreview>>(null)

  useEffect(() => {
    renderer.current = createRenderer()
    preview.current = createPreview()
    return () => {
      renderer.current?.dispose()
      preview.current?.dispose()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let url: string | undefined
    setDownload(undefined)
    setStatus('Rendering…')
    async function render() {
      const start = performance.now()
      const bytes = await renderer.current!.renderPdf(source, files, fonts)
      if (cancelled) return
      const compiled = performance.now()
      // PDF.js takes ownership of the buffer.
      const blob = new Blob([bytes.slice()], { type: 'application/pdf' })
      const pages = await preview.current!.paint(bytes)
      if (cancelled) return
      output.current!.replaceChildren(...pages)
      url = URL.createObjectURL(blob)
      setDownload(url)
      setStatus(`${pages.length} pages · PDF ${Math.round(compiled - start)} ms · total ${Math.round(performance.now() - start)} ms`)
    }
    const timer = setTimeout(() => {
      render().catch(error => {
        if (!cancelled) setStatus(String(error))
      })
    }, source === sample ? 0 : 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [source, fonts])

  return (
    <main style={{ fontFamily: 'system-ui', padding: '1rem' }}>
      <h1>Typst preview</h1>
      <p>
        <output>{status}</output>{' '}
        {download && <a href={download} download="orchard.pdf">Download PDF</a>}{' '}
        <label>
          Built-in theme{' '}
          <select
            aria-label="Built-in theme"
            value={builtinTheme}
            onChange={async event => {
              const id = event.target.value
              setBuiltinTheme(id)
              setFonts(await loadBuiltinThemeFonts(id))
            }}
          >
            <option value="">None</option>
            {BUILTIN_THEME_IDS.map(id => (
              <option key={id} value={id}>{BUILTIN_THEME_DEFINITIONS[id].name}</option>
            ))}
          </select>
        </label>{' '}
        <label>
          Font files{' '}
          <input
            type="file"
            accept=".ttf,.otf"
            multiple
            onChange={async event => {
              const selected = [...(event.currentTarget.files ?? [])]
              setFonts(await Promise.all(selected.map(async file => new Uint8Array(await file.arrayBuffer()))))
            }}
          />
        </label>
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
        <textarea
          aria-label="Typst source"
          spellCheck={false}
          value={source}
          onChange={event => setSource(event.target.value)}
          style={{ flex: '1 1 24rem', height: '75vh', padding: '1rem' }}
        />
        <div ref={output} style={{ flex: '1 1 30rem', height: '75vh', overflow: 'auto', background: '#ddd', padding: '1rem' }} />
      </div>
    </main>
  )
}
