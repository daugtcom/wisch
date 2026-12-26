import { expect, it } from 'vitest'
import { MemoryWorkspace } from '../core/storage'
import { tabRecoveryStore } from './tab-recovery'

it('retires all drafts for the bookmark when another draft cannot be verified', async () => {
  const disk = new MemoryWorkspace({ 'letter.md': 'Letter' }).open()
  const letter = await disk.read('letter.md')
  if (!letter.ok) throw new Error('Expected the letter to exist')

  const tab = tabRecoveryStore('folder-with-several-drafts')
  tab.save('letter.md', 'Edited letter', letter.value.versionTag)
  tab.save('notes.md', 'Edited notes', 'version-before-replacement')

  await tab.checkOtherDrafts(disk, 'letter.md')
  expect(tab.restore('letter.md', letter.value.versionTag)).toBeUndefined()
  expect(tabRecoveryStore('folder-with-several-drafts')).not.toBe(tab)
  // A late cleanup from the retired editor cannot put its draft back.
  tab.save('letter.md', 'Late draft', letter.value.versionTag)
  expect(tab.restore('letter.md', letter.value.versionTag)).toBeUndefined()
})

it('keeps newer typing when a save finishes after the editor closed', () => {
  const tab = tabRecoveryStore('folder-closed-mid-save')
  tab.save('letter.md', 'Saved and newer text', 'v1')
  tab.save('notes.md', 'Saved notes', 'v1')

  tab.wrote('letter.md', 'Saved', 'v1', 'v2')
  tab.wrote('notes.md', 'Saved notes', 'v1', 'v2')

  expect(tab.restore('notes.md', 'v2')).toBeUndefined()
  expect(tab.restore('letter.md', 'v2')).toBe('Saved and newer text')
})
