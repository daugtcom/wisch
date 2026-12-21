import { normalizePath } from '../storage/provider'

/** Directory part of a normalized workspace path, or `''` at the root. */
export function dirname(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

/** Last segment of a normalized workspace path. */
export function basename(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? path : path.slice(slash + 1)
}

/** True for protocol-relative URLs and any URI scheme with at least two letters. */
export function isRemoteUrl(url: string): boolean {
  return url.startsWith('//') || /^[a-z][a-z0-9+.-]+:/i.test(url)
}

/** Splits a URL at its first `?` or `#`, keeping the suffix (query/fragment) as written. */
export function splitUrlSuffix(url: string): { path: string; suffix: string } {
  for (let i = 0; i < url.length; i++) {
    const char = url[i]
    if (char === '?' || char === '#') {
      return { path: url.slice(0, i), suffix: url.slice(i) }
    }
  }
  return { path: url, suffix: '' }
}

/** Percent-decodes a URL path, leaving it as written when the encoding is malformed. */
export function decodeUrlPath(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export interface ResolvedTarget {
  /** Normalized workspace path the URL points to. */
  workspacePath: string
  /** Query/fragment suffix that must be preserved when the URL is rewritten. */
  suffix: string
  /** True when the original URL path contained percent-encoding. */
  encoded: boolean
}

/**
 * Resolves a local URL written in a document against that document's folder.
 * Returns null for remote URLs, fragments, absolute paths and paths that are
 * invalid or escape the workspace.
 */
export function resolveTarget(documentPath: string, rawUrl: string): ResolvedTarget | null {
  if (rawUrl === '' || isRemoteUrl(rawUrl)) return null
  const { path: rawPath, suffix } = splitUrlSuffix(rawUrl)
  if (rawPath === '') return null
  if (
    rawPath.startsWith('/') ||
    rawPath.includes('\\') ||
    rawPath.includes('\0') ||
    /^[a-z]:/i.test(rawPath)
  ) {
    return null
  }
  const decoded = decodeUrlPath(rawPath)
  if (
    decoded.startsWith('/') ||
    decoded.includes('\\') ||
    decoded.includes('\0') ||
    /^[a-z]:/i.test(decoded)
  ) {
    return null
  }
  const base = dirname(documentPath)
  const joined = base ? `${base}/${decoded}` : decoded
  const normalized = normalizePath(joined)
  if (!normalized.ok) return null
  return {
    workspacePath: normalized.value,
    suffix,
    encoded: decoded !== rawPath,
  }
}

/** Computes a relative POSIX path from a directory to a file, such as `../../bids/img.png`. */
export function relativePath(fromDir: string, toPath: string): string {
  const from = fromDir === '' ? [] : fromDir.split('/')
  const to = toPath.split('/')
  let common = 0
  const limit = Math.min(from.length, to.length - 1)
  while (common < limit && from[common] === to[common]) common++
  const parts: string[] = []
  for (let i = common; i < from.length; i++) parts.push('..')
  for (let i = common; i < to.length; i++) parts.push(to[i])
  return parts.join('/')
}

/** Normalizes `relative` against `baseDir`; null when the result is invalid. */
export function joinRelative(baseDir: string, relative: string): string | null {
  const joined = baseDir ? `${baseDir}/${relative}` : relative
  const normalized = normalizePath(joined)
  return normalized.ok ? normalized.value : null
}

/**
 * Formats a relative path for a Markdown link or image destination. Keeps the
 * path as written unless the original URL was percent-encoded or the new path
 * contains characters that need encoding.
 */
export function encodeRelativePath(path: string, originallyEncoded: boolean): string {
  const needsEncoding = originallyEncoded || /[\s()<>]/.test(path)
  if (!needsEncoding) return path
  return path
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/')
}
