import type { Money, Parts } from '../model'
import { allocate, currencies, total } from './amounts'
import { checkReceipt } from './receipt'

type Data = Record<string, unknown>

function record(value: unknown, name: string): asserts value is Data {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw new Error(`${name} must be a plain object.`)
}

function fields(data: Data, allowed: string[]) {
  for (const key of Object.keys(data))
    if (!allowed.includes(key)) throw new Error(`Unexpected field: ${key}.`)
}

function text(value: unknown, name: string, limit: number): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\x00-\x1f\x7f]/.test(value))
    throw new Error(`${name} must be 1–${limit} characters without control characters.`)
}

export function checkDate(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000') ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    throw new Error('Choose a valid date (YYYY-MM-DD).')
}

function member(id: unknown, people: Set<string>) {
  if (typeof id !== 'string' || !id || !people.has(id)) throw new Error('Unknown participant.')
}

function parts(value: unknown, name: string, people: Set<string>): asserts value is Parts {
  record(value, name)
  if (!Object.keys(value).length) throw new Error(`${name} must include at least one person.`)
  for (const [id, n] of Object.entries(value)) {
    member(id, people)
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
      throw new Error(`${name} must contain non-negative safe integers.`)
  }
}

function common(data: Data) {
  checkDate(data.date)
  if (typeof data.currency !== 'string' || !currencies.includes(data.currency))
    throw new Error('Choose a valid three-letter currency code.')
  if (typeof data.amount !== 'number' || !Number.isSafeInteger(data.amount) || data.amount <= 0)
    throw new Error('Amount must be a positive safe integer in minor units.')
  return data.amount
}

function expense(data: unknown, people: Set<string>, creating: boolean) {
  record(data, 'Expense')
  fields(data, ['title', 'category', 'date', 'currency', 'amount', 'paid', 'owed', 'split',
    'weights', 'receipt', 'repeat', 'occurrence'])
  const amount = common(data)
  text(data.title, 'Title', 120)
  text(data.category, 'Category', 48)
  parts(data.paid, 'Paid amounts', people)
  parts(data.owed, 'Owed amounts', people)
  parts(data.weights, 'Split weights', people)
  if (total(data.paid) !== BigInt(amount)) throw new Error('Payments must add up to the expense.')
  const split = data.split
  if (split !== 'exact' && split !== 'equal' && split !== 'percent' && split !== 'shares')
    throw new Error('Unknown split method.')
  const expected = allocate(amount, split, data.weights)
  const owed = data.owed
  if (Object.keys(owed).length !== Object.keys(expected).length ||
      Object.entries(expected).some(([id, n]) => !Object.hasOwn(owed, id) || owed[id] !== n))
    throw new Error('Owed amounts do not match the split.')
  if (data.receipt !== undefined) checkReceipt(data.receipt)
  if (data.repeat !== undefined && data.repeat !== 'monthly' && data.repeat !== 'weekly')
    throw new Error('Repeat must be weekly or monthly.')
  if (data.occurrence !== undefined) {
    text(data.occurrence, 'Occurrence', 267)
    const date = data.occurrence.slice(-10)
    checkDate(date)
    if (data.repeat || !/^\S+:\d{4}-\d\d-\d\d$/.test(data.occurrence) || (creating && date !== data.date))
      throw new Error('Occurrence must identify a single scheduled expense and its due date.')
  }
}

export function validateMoney(payload: unknown, people: string[]): asserts payload is Money {
  record(payload, 'Money event')
  const ids = new Set(people)
  switch (payload.type) {
    case 'ExpenseCreated':
      fields(payload, ['type', 'expense'])
      return expense(payload.expense, ids, true)
    case 'ExpenseEdited':
      fields(payload, ['type', 'expense', 'target'])
      text(payload.target, 'Target', 256)
      return expense(payload.expense, ids, false)
    case 'ExpenseVoided':
    case 'SettlementReversed':
      fields(payload, ['type', 'target'])
      text(payload.target, 'Target', 256)
      return
    case 'SettlementRecorded': {
      fields(payload, ['type', 'payment'])
      const { payment } = payload
      record(payment, 'Settlement')
      fields(payment, ['from', 'to', 'amount', 'currency', 'date'])
      common(payment)
      member(payment.from, ids)
      member(payment.to, ids)
      if (payment.from === payment.to) throw new Error('Choose two different people for the settlement.')
      return
    }
    default:
      throw new Error('Unknown money event.')
  }
}
