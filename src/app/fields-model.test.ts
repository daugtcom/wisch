import { describe, expect, it } from 'vitest'
import type { LayoutField } from '../core/layouts/fields'
import {
  deriveFormFields,
  newListItem,
  pickerOptions,
  problemsByField,
  type FieldSpec,
} from './fields-model'

const declared: Record<string, LayoutField> = {
  title: { type: 'string', required: true, label: 'Title' },
  intro: { type: 'text', required: false, help: 'Shown below the heading.' },
  date: { type: 'date', required: true },
  express: { type: 'boolean', required: false, default: false },
  currency: { type: 'string', required: false, default: 'EUR' },
  recipient: {
    type: 'object',
    required: false,
    fields: {
      name: { type: 'string', required: true, label: 'Recipient' },
      address: { type: 'string', required: false },
    },
  },
  items: {
    type: 'list',
    required: true,
    of: {
      description: { type: 'string', required: true },
      quantity: { type: 'number', required: true },
    },
  },
  billing: {
    type: 'object',
    required: false,
    fields: {
      email: { type: 'string', required: false },
      vat_id: { type: 'string', required: false },
    },
  },
}

const data = {
  profile: 'daugt',
  theme: 'modern',
  layout: 'invoice',
  title: 'Invoice 1',
  date: '2026-12-21',
  recipient: { name: 'Alex', address: 'Main St 1', phone: '123' },
  items: [{ description: 'Design', quantity: 2, note: 'rush' }],
  billing: { email: 'a@b.test' },
  priority: 3,
  paid: true,
  note: 'Line one\nLine two',
  tags: ['a', 'b'],
  address: { city: 'Vienna', zip: 1010 },
}

function spec(fields: FieldSpec[], name: string): FieldSpec {
  const found = fields.find(field => field.name === name)
  if (!found) throw new Error(`missing spec ${name}`)
  return found
}

describe('deriveFormFields', () => {
  it('lists declared fields in declaration order and extras after them', () => {
    const fields = deriveFormFields(declared, data)
    expect(fields.map(field => field.name)).toEqual([
      'title',
      'intro',
      'date',
      'express',
      'currency',
      'recipient',
      'items',
      'billing',
      'priority',
      'paid',
      'note',
      'tags',
      'address',
    ])
    expect(fields.every(field => field.declared)).toBe(false)
    expect(fields.filter(field => !field.declared).map(field => field.name)).toEqual([
      'priority',
      'paid',
      'note',
      'tags',
      'address',
    ])
  })

  it('carries labels, help, required and defaults from the declaration', () => {
    const fields = deriveFormFields(declared, data)
    expect(spec(fields, 'title')).toMatchObject({ label: 'Title', required: true, type: 'string' })
    expect(spec(fields, 'intro')).toMatchObject({
      label: 'Intro',
      type: 'text',
      help: 'Shown below the heading.',
    })
    expect(spec(fields, 'express')).toMatchObject({ hasDefault: true, defaultValue: false })
    expect(spec(fields, 'currency')).toMatchObject({ hasDefault: true, defaultValue: 'EUR' })
    expect(spec(fields, 'recipient').label).toBe('Recipient')
    expect(spec(fields, 'billing').label).toBe('Billing')
  })

  it('adds extra fields nested in declared objects and list items', () => {
    const fields = deriveFormFields(declared, data)
    const recipient = spec(fields, 'recipient')
    expect(recipient.fields?.map(field => field.name)).toEqual(['name', 'address', 'phone'])
    expect(recipient.fields?.find(field => field.name === 'name')).toMatchObject({
      label: 'Recipient',
      required: true,
      declared: true,
    })
    expect(recipient.fields?.find(field => field.name === 'phone')).toMatchObject({
      type: 'string',
      declared: false,
    })
    const items = spec(fields, 'items')
    expect(items.of?.map(field => field.name)).toEqual(['description', 'quantity', 'note'])
    expect(items.of?.find(field => field.name === 'quantity')).toMatchObject({ type: 'number', required: true })
    expect(items.of?.find(field => field.name === 'note')).toMatchObject({ type: 'string', declared: false })
  })

  it('infers types for extra fields: number, boolean, text, date, list, object', () => {
    const fields = deriveFormFields({}, data)
    expect(fields.map(field => [field.name, field.type])).toEqual([
      ['title', 'string'],
      ['date', 'date'],
      ['recipient', 'object'],
      ['items', 'list'],
      ['billing', 'object'],
      ['priority', 'number'],
      ['paid', 'boolean'],
      ['note', 'text'],
      ['tags', 'list'],
      ['address', 'object'],
    ])
    const address = spec(fields, 'address')
    expect(address.fields?.map(field => [field.name, field.type])).toEqual([
      ['city', 'string'],
      ['zip', 'number'],
    ])
    const items = spec(fields, 'items')
    expect(items.of?.map(field => [field.name, field.type])).toEqual([
      ['description', 'string'],
      ['quantity', 'number'],
      ['note', 'string'],
    ])
  })

  it('includes no declared fields when the layout has none', () => {
    const fields = deriveFormFields({}, { title: 'Offer', recipient: { name: 'Alex' } })
    expect(fields.map(field => field.name)).toEqual(['title', 'recipient'])
    expect(spec(fields, 'recipient').fields?.map(field => field.name)).toEqual(['name'])
  })

  it('hides the picker keys at the top level', () => {
    const fields = deriveFormFields({}, { profile: 'p', theme: 't', layout: 'l', title: 'T' })
    expect(fields.map(field => field.name)).toEqual(['title'])
  })

  it('creates new list items from the item declaration', () => {
    const fields = deriveFormFields(declared, {})
    const items = spec(fields, 'items')
    expect(newListItem(items)).toEqual({ description: '', quantity: null })
    const extra = spec(deriveFormFields({}, { entries: [{ n: 1, ok: true, name: 'x' }] }), 'entries')
    expect(newListItem(extra)).toEqual({ n: null, ok: false, name: '' })
  })
})

describe('problemsByField', () => {
  it('groups missing required and wrong type problems by field path', () => {
    const problems = problemsByField(declared, {
      title: '',
      recipient: {},
      items: [{ description: 'Design', quantity: 'two' }],
    })
    expect(problems.get('title')?.map(problem => problem.code)).toEqual(['missing-required-field'])
    expect(problems.get('date')?.map(problem => problem.code)).toEqual(['missing-required-field'])
    expect(problems.get('recipient.name')?.map(problem => problem.code)).toEqual([
      'missing-required-field',
    ])
    expect(problems.get('items.0.quantity')?.map(problem => problem.code)).toEqual([
      'wrong-field-type',
    ])
    expect(problems.has('express')).toBe(false)
    expect(problems.has('currency')).toBe(false)
  })

  it('accepts computed fields from formulas', () => {
    const withTotal: Record<string, LayoutField> = {
      items: declared.items,
      total: { type: 'number', required: true },
    }
    const invoice = {
      items: [
        { description: 'A', quantity: 2, price: 10 },
        { description: 'B', quantity: 1, price: 5 },
      ],
      total: '=items[0].quantity + 1',
    }
    expect(problemsByField(withTotal, invoice).size).toBe(0)
  })
})

describe('pickerOptions', () => {
  it('includes workspace entries and built-in themes and layouts', () => {
    const files = [
      { kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' },
      { kind: 'theme', id: 'classic', path: 'themes/classic/theme.json' },
      { kind: 'theme', id: 'brand', path: 'themes/brand/theme.json' },
      { kind: 'layout', id: 'invoice', path: 'layouts/invoice.typ' },
      { kind: 'layout', id: 'custom', path: 'layouts/custom.typ' },
      { kind: 'document', path: 'Offer.md' },
    ] as const
    expect(pickerOptions(files)).toEqual({
      profiles: ['daugt'],
      themes: ['classic', 'modern', 'compact', 'brand'],
      layouts: ['plain', 'letter', 'proposal', 'agreement', 'invoice', 'custom'],
    })
  })
})
