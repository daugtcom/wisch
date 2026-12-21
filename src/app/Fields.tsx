/** The frontmatter as a read-only list until the fields form arrives. Nested values flatten to `a.b`. */
export function Fields({ fields }: { fields: Record<string, unknown> }) {
  const rows = flatten(fields)
  return (
    <section className="fields" aria-labelledby="fields-title">
      <h2 className="pane-title" id="fields-title">Fields</h2>
      {rows.length === 0 ? (
        <p className="fields-empty">
          No fields yet. Fields come from the YAML block between <code>---</code> lines at the top of the document.
        </p>
      ) : (
        <dl className="fields-list">
          {rows.map(([key, value]) => (
            <div className="field" key={key}>
              <dt className="field-key">{key}</dt>
              <dd className="field-value" data-blank={value === '' ? '' : undefined}>{value === '' ? 'blank' : value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

function flatten(value: unknown, prefix = ''): [string, string][] {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
    const entries = Object.entries(value)
    if (entries.length === 0 && prefix) return [[prefix, '']]
    return entries.flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key))
  }
  if (value === null || value === undefined) return [[prefix, '']]
  if (value instanceof Date) return [[prefix, value.toISOString().slice(0, 10)]]
  if (Array.isArray(value)) return [[prefix, value.length === 1 ? '1 item' : `${value.length} items`]]
  return [[prefix, String(value)]]
}
