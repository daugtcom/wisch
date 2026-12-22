const FOCUSABLE = 'input:not([type="hidden"]), select, textarea, button, a[href]'

function escapeAttribute(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Focuses the Fields form control for `field` (for example `recipient.name`
 * or the `profile` picker). Falls back to the nearest parent field and then to
 * the Fields area. Returns whether something was focused.
 */
export function focusFieldsControl(field?: string): boolean {
  const root = document.querySelector<HTMLElement>('.fields')
  if (!root) return false

  const find = (value: string) => root.querySelector<HTMLElement>(`[data-field="${escapeAttribute(value)}"]`)
  let target: HTMLElement | null = null
  if (field) {
    target = find(field)
    if (!target) {
      const parts = field.split('.')
      for (let end = parts.length - 1; end >= 1 && !target; end--) {
        target = find(parts.slice(0, end).join('.'))
      }
      if (!target) target = find(parts[0])
    }
  }
  if (!target) target = root.querySelector<HTMLElement>('.fields-toggle')
  if (!target) target = root

  const focusTarget = target.matches(FOCUSABLE) || target.matches('input, select, textarea')
    ? target
    : target.querySelector<HTMLElement>(FOCUSABLE) ?? target
  if (focusTarget === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1')
  focusTarget.scrollIntoView({ block: 'center', inline: 'nearest' })
  focusTarget.focus({ preventScroll: true })
  return document.activeElement === focusTarget
}
