import { WischMark } from './WischMark'

/** Centred mark and line while a screen waits for data or the core. */
export function LoadingScreen({ label = 'Loading Wisch…' }: { label?: string }) {
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <span className="loading-mark" aria-hidden="true"><WischMark /></span>
      <p className="loading-text">{label}</p>
    </div>
  )
}
