import { describe, expect, it } from 'vitest'
import {
  basename,
  dirname,
  encodeRelativePath,
  isRemoteUrl,
  joinRelative,
  relativePath,
  resolveTarget,
  splitUrlSuffix,
} from './paths'

describe('move path math', () => {
  it('splits directories and base names', () => {
    expect(dirname('bids/a/doc.md')).toBe('bids/a')
    expect(dirname('doc.md')).toBe('')
    expect(basename('bids/a/doc.md')).toBe('doc.md')
    expect(basename('doc.md')).toBe('doc.md')
  })

  it('computes relative paths between folders and files', () => {
    expect(relativePath('bids/a', 'bids/img.png')).toBe('../img.png')
    expect(relativePath('archive/2026', 'bids/img.png')).toBe('../../bids/img.png')
    expect(relativePath('archive/2026', 'archive/2026/media/pic.png')).toBe('media/pic.png')
    expect(relativePath('', 'img.png')).toBe('img.png')
    expect(relativePath('bids/a', 'bids/a/doc2.md')).toBe('doc2.md')
  })

  it('joins relative paths and rejects escapes', () => {
    expect(joinRelative('archive/2026', '../img.png')).toBe('archive/img.png')
    expect(joinRelative('', 'img.png')).toBe('img.png')
    expect(joinRelative('', '../img.png')).toBeNull()
    expect(joinRelative('a', '../../x.png')).toBeNull()
  })

  it('resolves local targets relative to the document folder', () => {
    expect(resolveTarget('bids/a/doc.md', '../img.png')).toEqual({
      workspacePath: 'bids/img.png',
      suffix: '',
      encoded: false,
    })
    expect(resolveTarget('notes/other.md', '../bids/a/doc.md#top')).toEqual({
      workspacePath: 'bids/a/doc.md',
      suffix: '#top',
      encoded: false,
    })
    expect(resolveTarget('bids/a/doc.md', 'site%20plan.png')).toEqual({
      workspacePath: 'bids/a/site plan.png',
      suffix: '',
      encoded: true,
    })
  })

  it('skips remote, fragment, absolute and escaping targets', () => {
    expect(resolveTarget('doc.md', 'https://example.com/a.png')).toBeNull()
    expect(resolveTarget('doc.md', '//example.com/a.png')).toBeNull()
    expect(resolveTarget('doc.md', '#heading')).toBeNull()
    expect(resolveTarget('doc.md', '/a.png')).toBeNull()
    expect(resolveTarget('doc.md', '../a.png')).toBeNull()
    expect(resolveTarget('doc.md', 'C:/a.png')).toBeNull()
    expect(resolveTarget('doc.md', 'a\\b.png')).toBeNull()
  })

  it('detects remote URLs and splits suffixes', () => {
    expect(isRemoteUrl('https://example.com')).toBe(true)
    expect(isRemoteUrl('//example.com')).toBe(true)
    expect(isRemoteUrl('img.png')).toBe(false)
    expect(splitUrlSuffix('../doc.md#a?b')).toEqual({ path: '../doc.md', suffix: '#a?b' })
    expect(splitUrlSuffix('img.png')).toEqual({ path: 'img.png', suffix: '' })
  })

  it('encodes relative paths only when needed', () => {
    expect(encodeRelativePath('../../bids/img.png', false)).toBe('../../bids/img.png')
    expect(encodeRelativePath('../site plan.png', false)).toBe('../site%20plan.png')
    expect(encodeRelativePath('Bildä.png', true)).toBe('Bild%C3%A4.png')
  })
})
