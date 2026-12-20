import { describe, it, expect } from 'vitest'
import { documentLabel } from './index'

describe('documentLabel', () => {
  it('strips .md extension', () => {
    expect(documentLabel('hello.md')).toBe('hello')
    expect(documentLabel('Wisch.md')).toBe('Wisch')
    expect(documentLabel('file.txt')).toBe('file.txt')
  })
})
