/** The quiet daugt credit: start screen footer and the editor's status bar. */
export function Credit() {
  return (
    <a className="credit" href="https://daugt.com" target="_blank" rel="noopener noreferrer">
      Provided by <span className="credit-mark">
        <svg aria-hidden="true" viewBox="0 0 160 168" width="17" height="18" fill="currentColor">
          <path d="M109 22 H133 L115 128 C111 140 92 146 68 146 H59 C37 146 25 134 25 114 C25 101 28 88 33 74 C38 59 46 52 61 52 H67 C78 52 82 59 79 71 L74 94 C72 103 67 108 58 108 H51 C46 108 44 110 44 113 C44 116 46 118 51 118 H57 C70 118 78 110 81 96 L93 38 C95 28 100 22 109 22 Z" />
        </svg>
        daugt
      </span>
    </a>
  )
}
