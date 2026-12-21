/** The "passt" mark: the document has no problems. Pressed once when it appears. */
export function Stamp({ size = 'small' }: { size?: 'small' | 'large' }) {
  return (
    <span className="stamp" data-size={size} role="img" aria-label="passt: no problems" title="No problems">
      passt
    </span>
  )
}
