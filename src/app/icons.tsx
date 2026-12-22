import type { SVGProps } from 'react'

// One family: 16px grid, 1.5 stroke, round joins, drawn for Wisch.
function Icon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    />
  )
}

export const FileIcon = () => (
  <Icon><path d="M4 1.75h5.25L12.5 5v9.25h-8.5z" /><path d="M9 1.75V5.25h3.5" /></Icon>
)

export const FolderIcon = () => (
  <Icon><path d="M1.75 3.25h4.5l1.5 1.5h6.5v8.5H1.75z" /></Icon>
)

export const ChevronDown = () => (
  <Icon><path d="m4 6 4 4 4-4" /></Icon>
)

export const ChevronRight = () => (
  <Icon><path d="m6 4 4 4-4 4" /></Icon>
)

export const DownloadIcon = () => (
  <Icon><path d="M8 2v8.5M4.5 7 8 10.5 11.5 7M2.5 13.75h11" /></Icon>
)

export const PlusIcon = () => (
  <Icon><path d="M8 3v10M3 8h10" /></Icon>
)

export const ListIcon = () => (
  <Icon><path d="M2.5 4h11M2.5 8h11M2.5 12h11" /></Icon>
)

export const CheckIcon = () => (
  <Icon><path d="m3.5 8.5 3 3 6-7" /></Icon>
)

export const ErrorIcon = () => (
  <Icon><circle cx="8" cy="8" r="6.25" /><path d="M8 4.75v3.75M8 11.05v.2" /></Icon>
)

export const WarningIcon = () => (
  <Icon><path d="M8 2.25 14.25 13.25H1.75z" /><path d="M8 6.1v3.2M8 11.3v.2" /></Icon>
)

/** A clock with a returning arrow, for opening History. */
export const HistoryIcon = () => (
  <Icon><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9L2.5 5.5" /><path d="M2.5 2.5v3h3" /><path d="M8 5v3.25l2 1.25" /></Icon>
)

export const CreatedIcon = () => (
  <Icon><path d="M3.25 1.75h6L12.75 5v9.25h-9.5z" /><path d="M9.25 1.75V5h3.5" /><path d="M8 7.25v4M6 9.25h4" /></Icon>
)

export const AgentEditIcon = () => (
  <Icon><path d="m10.6 2.4 3 3L6 13H3v-3z" /><path d="m9.2 3.8 3 3" /></Icon>
)

export const ExportIcon = () => (
  <Icon><path d="M8 2v8M4.75 6.75 8 10l3.25-3.25" /><path d="M2.75 11.25v2.5h10.5v-2.5" /></Icon>
)

export const IdleIcon = () => (
  <Icon><circle cx="8" cy="8" r="6.25" /><path d="M8 4.75V8l2.25 1.5" /></Icon>
)

export const NamedIcon = () => (
  <Icon><path d="M4 1.75h8v12.5L8 11.25l-4 3z" /></Icon>
)

export const SentIcon = () => (
  <Icon><path d="M14.25 1.75 1.5 6.9l4.6 1.9 1.9 4.6z" /><path d="m6.1 8.8 8.15-7.05" /></Icon>
)

/** A sheet of paper with a turned corner and a few lines, for empty desks. */
export const SheetMark = () => (
  <svg
    width="32"
    height="40"
    viewBox="0 0 32 40"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.25"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M5 3h15l7 7v27H5z" />
    <path d="M20 3v7h7" />
    <path d="M10 18h12M10 23h12M10 28h7" />
  </svg>
)
