import type { LayoutDeclaration } from '../fields'
import { parseLayoutFields } from '../fields'
import agreementSource from './agreement.typ?raw'
import invoiceSource from './invoice.typ?raw'
import letterSource from './letter.typ?raw'
import plainSource from './plain.typ?raw'
import proposalSource from './proposal.typ?raw'

export const BUILTIN_LAYOUT_IDS = ['plain', 'letter', 'proposal', 'agreement', 'invoice'] as const

export type BuiltinLayoutId = (typeof BUILTIN_LAYOUT_IDS)[number]

export interface BuiltinLayout {
  declaration: LayoutDeclaration
  source: string
}

function builtin(source: string): BuiltinLayout {
  return { declaration: parseLayoutFields(source).declaration, source }
}

/** The layouts shipped with Wisch, keyed by layout id. */
export const BUILTIN_LAYOUTS: Record<BuiltinLayoutId, BuiltinLayout> = {
  plain: builtin(plainSource),
  letter: builtin(letterSource),
  proposal: builtin(proposalSource),
  agreement: builtin(agreementSource),
  invoice: builtin(invoiceSource),
}
