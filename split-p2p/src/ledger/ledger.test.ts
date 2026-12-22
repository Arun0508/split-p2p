import { describe, expect, it } from 'vitest'
import type { Entry, Expense, Money, Parts, Payment } from '../model'
import { allocate, decimal, parseUnits, precision, total } from './amounts'
import { evenInputs, parsePaid, parseSplit } from './draft'
import { money, nextDue, project, validateMoney } from './index'

const people = ['a', 'b', 'c']
const item: Expense = {
  title: 'Lunch', category: 'Food', date: '2024-01-31', currency: 'USD', amount: 101,
  paid: { a: 101 }, split: 'equal', weights: { b: 1, a: 1 }, owed: { a: 51, b: 50 },
}
const payment: Payment = { currency: 'USD', amount: 50, from: 'b', to: 'a', date: '2024-02-01' }
function event(id: string, payload: Money, ...parents: Entry<Money>[]): Entry<Money> {
  validateMoney(payload, people)
  return { v: 1, id, actor: 'a', group: 'group', device: 'phone', time: 0, sig: '',
    parents: parents.map(e => e.id), seq: 1 + Math.max(0, ...parents.map(e => e.seq)), payload }
}
function create(id: string, expense: Expense = item, ...parents: Entry<Money>[]) {
  return event(id, { type: 'ExpenseCreated', expense }, ...parents)
}
const original = create('expense')
const settlement = event('payment', { type: 'SettlementRecorded', payment })

describe('integer money', () => {
  it('reads currency precision without floats and formats the last safe minor unit', () => {
    expect(parseUnits('0,29', precision('USD'), 'Amount')).toBe(29)
    expect(parseUnits('.001', precision('KWD'), 'Amount')).toBe(1)
    expect(parseUnits('9', precision('JPY'), 'Amount')).toBe(9)
    expect(decimal(-29, 2)).toBe('-0.29')
    expect(money(Number.MAX_SAFE_INTEGER, 'USD').replace(/\D/g, '')).toBe('9007199254740991')
    for (const invalid of ['1.5', '1e2', '-1', '', '9007199254740992', '1,000.24'])
      expect(() => parseUnits(invalid, 0, 'Amount')).toThrow()
  })

  it('apportions remainders by ID, including smaller totals than participant counts', () => {
    expect(allocate(1, 'equal', { c: 1, b: 1, a: 1 })).toEqual({ a: 1, b: 0, c: 0 })
    expect(allocate(5, 'shares', { c: 3, b: 2, a: 2 })).toEqual({ a: 2, b: 1, c: 2 })
    expect(allocate(21, 'percent', { a: 2500, b: 7500 })).toEqual({ a: 5, b: 16 })
    const max = Number.MAX_SAFE_INTEGER
    const weights = { a: max - 1, b: max, c: 2 }
    for (const amount of [1, 17, max - 1, max]) {
      const owed = allocate(amount, 'shares', weights)
      expect(total(owed)).toBe(BigInt(amount))
      expect(owed).toEqual(allocate(amount, 'shares', { c: 2, b: max, a: max - 1 }))
    }
  })

  it('preserves exact amounts, percentage precision and multi-payer drafts', () => {
    expect(parsePaid('', { a: '1.01', b: '2', c: '' }, 301, 2, 'USD')).toEqual({ a: 101, b: 200 })
    const exact = evenInputs('exact', people, 101, 2)
    expect(parseSplit('exact', people, exact, 101, 2, 'USD').owed).toEqual({ a: 34, b: 34, c: 33 })
    const percent = evenInputs('percent', people, 101, 2)
    expect(parseSplit('percent', people, percent, 101, 2, 'USD').weights).toEqual({ a: 3334, b: 3333, c: 3333 })
    expect(() => parsePaid('', { a: '1' }, 101, 2, 'USD')).toThrow(/left to assign/)
    expect(() => parseSplit('percent', ['a'], { a: '100.01' }, 101, 2, 'USD')).toThrow(/over the total/)
  })

  it('rejects malformed or inconsistent payloads, not just unequal totals', () => {
    const invalid = [
      { amount: 0 }, { amount: 1.1 }, { amount: Number.MAX_SAFE_INTEGER + 1 },
      { title: '  ' }, { currency: 'usd' }, { date: '2023-02-29' }, { paid: { a: 100 } },
      { paid: { a: 102, b: -1 } }, { paid: { stranger: 101 } }, { owed: { a: 50, b: 51 } },
      { weights: { a: 2, b: 2 } }, { weights: { a: 1, b: 1, c: 1 } }, { split: 'percent' },
      { split: 'shares', weights: { a: 0 } }, { split: 'exact' }, { split: 'other' },
      { repeat: 'yearly' }, { occurrence: 'missing-date' }, { occurrence: 'id:2024-01-31', repeat: 'weekly' },
      { receipt: 'https://example.org' }, { receipt: 'data:image/svg+xml;base64,PCE+' },
      { receipt: 'data:image/jpeg;base64,QUJD' }, { receipt: 'data:image/jpeg;base64,' + 'a'.repeat(192 * 1024) },
    ]
    for (const change of invalid)
      expect(() => validateMoney({ type: 'ExpenseCreated', expense: { ...item, ...change } }, people)).toThrow()
    for (const change of [{ from: 'a' }, { to: 'x' }, { amount: NaN }, { date: 'yesterday' }, { extra: true }])
      expect(() => validateMoney({ type: 'SettlementRecorded', payment: { ...payment, ...change } }, people)).toThrow()
    for (const payload of [null, {}, { type: 'SettlementReversed', target: '' }, { type: 'ExpenseVoided' }])
      expect(() => validateMoney(payload, people)).toThrow()
  })
})

describe('ledger replay', () => {
  it('converges on concurrent edits, respects causal successors and lets a void win', () => {
    const edit = (id: string, ...parents: Entry<Money>[]) => event(id, {
      type: 'ExpenseEdited', target: original.id, expense: { ...item, title: id },
    }, ...parents)
    const l = edit('left', original), r = edit('right', original)
    const book = project([original, r, l])
    expect(book).toEqual(project([original, l, r]))
    expect(book.expenses[0].expense.title).toBe('right')
    expect(book.warnings.join()).toMatch(/conflict/i)
    const merged = edit('after', r, l)
    expect(project([original, r, l, merged]).warnings).toEqual([])
    expect(project([original, r, l, merged]).expenses[0].expense.title).toBe('after')
    const voided = event('void', { type: 'ExpenseVoided', target: original.id }, l)
    const removed = project([original, l, voided, r])
    expect(removed.expenses).toEqual([])
    expect(removed.warnings.join()).toMatch(/void/i)
  })

  it('keeps historical settlements independent of edits and voids; reverses each only once', () => {
    expect(project([original, settlement, settlement]).balances.USD).toEqual({ a: 0, b: 0 })
    const edited = event('revision', {
      type: 'ExpenseEdited', target: original.id, expense: { ...item, paid: { c: 101 } },
    }, settlement, original)
    expect(project([original, settlement, edited]).balances.USD).toEqual({ a: -101, b: 0, c: 101 })
    const voided = event('void', { type: 'ExpenseVoided', target: original.id }, original)
    const remaining = project([original, settlement, voided])
    expect(remaining.payments).toHaveLength(1)
    expect(remaining.transfers).toEqual([{ from: 'a', to: 'b', amount: 50, currency: 'USD' }])
    const undo = { type: 'SettlementReversed', target: settlement.id } as const
    const reversed = project([original, settlement, event('r1', undo, settlement), event('r2', undo, settlement)])
    expect(reversed).toEqual(project([original]))
  })

  it('simplifies separately by currency and produces transfers that zero every balance', () => {
    const entries = [original, create('two', { ...item, paid: { b: 35, c: 66 } }),
      create('yen', { ...item, currency: 'JPY', paid: { c: 101 } })]
    const book = project(entries)
    expect(book).toEqual(project([...entries].reverse()))
    expect(book.balances).toEqual({ USD: { a: -1, b: -65, c: 66 }, JPY: { a: -51, b: -50, c: 101 } })
    const net: Record<string, Parts> = structuredClone(book.balances)
    for (const { from, to, amount, currency } of book.transfers) {
      expect(amount).toBeGreaterThan(0)
      net[currency][from] += amount
      net[currency][to] -= amount
    }
    for (const row of Object.values(net)) expect(Object.values(row).every(n => n === 0)).toBe(true)
  })

  it('catches up anchored calendar dates, deduplicates offline copies, and remembers voided occurrences', () => {
    const root = create('rent', { ...item, repeat: 'monthly' })
    const due = nextDue(project([root]), '2024-04-30')
    expect(due.map(e => e.date)).toEqual(['2024-02-29', '2024-03-31', '2024-04-30'])
    expect(due.every(e => !e.repeat && e.occurrence === `rent:${e.date}`)).toBe(true)
    const feb1 = create('f1', due[0], root), feb2 = create('f2', due[0], root)
    const same = project([root, feb2, feb1])
    expect(same).toEqual(project([root, feb1, feb2]))
    expect(same.expenses).toHaveLength(2)
    expect(nextDue(same, '2024-04-30')).toEqual(due.slice(1))
    const voided = event('cancel', { type: 'ExpenseVoided', target: feb2.id }, feb2)
    const book = project([root, feb2, voided, feb1])
    expect(book.expenses).toHaveLength(1)
    expect(nextDue(structuredClone(book), '2024-04-30')).toEqual(due.slice(1))
    const weekly = create('weekly', { ...item, date: '2024-03-03', repeat: 'weekly' })
    expect(nextDue(project([weekly]), '2024-03-17').map(e => e.date)).toEqual(['2024-03-10', '2024-03-17'])
  })
})
