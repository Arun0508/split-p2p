import { describe, expect, it } from 'vitest'
import type { Group } from '../groups'
import { project } from '../ledger/project'
import type { Device, Entry, Expense, Money } from '../model'
import { audit } from './audit'
import { csv, friends, matches, summarize, transactions } from './data'

const person = (id: string, name: string): Device => ({
  id, name, avatar: '', sign: `sign-${id}`, label: 'Phone', root: '', box: '', cert: '',
})
const me = person('me', 'Kit')
const sam = person('sam', 'Sam')
const ali = person('ali', 'Ali')
const dinner: Expense = {
  title: 'Dinner', category: 'Food', amount: 1200, currency: 'USD', date: '2026-01-01',
  paid: { me: 1200 }, owed: { me: 600, sam: 600 }, weights: { me: 1, sam: 1 }, split: 'equal',
  receipt: 'private-image',
}
const created = (fields: Partial<Expense> = {}): Money => ({
  type: 'ExpenseCreated', expense: { ...dinner, ...fields },
})
const settlement: Money = {
  type: 'SettlementRecorded',
  payment: { from: 'sam', to: 'me', date: '2026-01-31', amount: 500, currency: 'USD' },
}

function fixture(id: string, payloads: Money[], held: string[] = []): Group {
  const entries: Entry<Money>[] = payloads.map((payload, i) => ({
    v: 1, group: id, id: `${id}${i}`, actor: 'sam', device: sam.sign, payload, sig: 'private-signature',
    parents: i ? [`${id}${i - 1}`] : [], seq: i + 1, time: Date.UTC(2026, 2, i + 1),
  }))
  return {
    id, entries, name: id, owner: me.id, currency: 'USD',
    members: new Map([me, sam, ali].map(d => [d.id, d])),
    roles: new Map([[me.id, 'admin'], [sam.id, 'member']]), devices: new Map([[sam.sign, sam]]),
    revoked: new Set(), invitations: new Set(), controls: [], heads: [],
    held: entries.filter(e => held.includes(e.id)),
    book: project(entries.filter(e => !held.includes(e.id))),
  }
}

describe('derived reports', () => {
  it('uses projected expense dates, separates currencies and never adds settlements to spending', () => {
    const group = fixture('trip', [
      created({ date: '2025-11-30' }),
      created(),
      { type: 'ExpenseEdited', target: 'trip1', expense: { ...dinner, category: 'Travel' } },
      created({ currency: 'EUR' }),
      settlement,
      created({ title: 'Held' }),
      created(),
      { type: 'ExpenseVoided', target: 'trip6' },
    ], ['trip5'])
    const rows = transactions([group], 'me')
    const { totals, trend, categories, period } = summarize(rows, 'USD', '2026-01', 'share')
    expect(totals).toEqual({ amount: 1200n, share: 600n, paid: 1200n, expenses: 1, sent: 0n, received: 500n })
    expect(categories).toEqual([['Travel', 600n]])
    expect(period.map(r => r.id)).toEqual(['trip4', 'trip1'])
    expect(trend.slice(-3)).toEqual([['2025-11', 600n], ['2025-12', 0n], ['2026-01', 600n]])
    expect(summarize(rows, 'EUR', '', 'amount').totals.amount).toEqual(1200n)
    expect(summarize(rows, 'USD', '', 'amount').totals.amount).toEqual(2400n)
    expect(transactions([group], 'ali', 'sam')).toHaveLength(0)
  })

  it('preserves exact minor units beyond a safe aggregate', () => {
    const amount = Number.MAX_SAFE_INTEGER
    const big = created({ amount, paid: { me: amount }, owed: { me: amount }, weights: { me: 1 } })
    const rows = transactions([fixture('large', [big, big, big])], 'me')
    expect(summarize(rows, 'USD', '', 'amount').totals.amount).toBe(BigInt(amount) * 3n)
  })

  it('keeps opposite group instructions and currencies distinct by member ID, not display name', () => {
    const one = fixture('a', [created(), created({ currency: 'EUR' })])
    const two = fixture('b', [created({ paid: { sam: 1200 } })])
    const three = fixture('c', [created()])
    one.members.set('ali', person('ali', 'Sam'))
    const people = friends([one, two, three], 'me')
    expect(people).toHaveLength(2)
    const friend = people.find(f => f.person.id === 'sam')!
    expect(friend.totals).toEqual([
      { currency: 'EUR', direction: 'receive', amount: 600n },
      { currency: 'USD', direction: 'receive', amount: 1200n },
      { currency: 'USD', direction: 'send', amount: 600n },
    ])
    expect(friend.shared[0].dues[1].amount).toBe(600n)
    expect(people.find(f => f.person.id === 'ali')?.totals).toEqual([])
  })

  it('keeps reversals and held conflicts searchable in signed history, not in active records', () => {
    const group = fixture('trip', [
      settlement, { type: 'SettlementReversed', target: 'trip0' },
      created(), { type: 'ExpenseVoided', target: 'trip2' },
    ], ['trip2', 'trip3'])
    group.entries.push({ ...group.entries[0], id: 'role', payload: { type: 'RoleChanged', member: 'ali', role: 'viewer' } })
    const events = audit([group], 'me')
    expect(events[0]).toMatchObject({ id: 'trip3', action: 'Expense voided', held: true })
    expect(events.filter(e => matches(e.search, 'sam HELD dinner')).map(e => e.id)).toEqual(['trip3', 'trip2'])
    expect(events.find(e => matches(e.search, 'trip0 Kit reversed'))?.id).toBe('trip1')
    expect(events.find(e => matches(e.search, 'Ali viewer'))?.kind).toBe('Group')
    expect(events.some(e => e.search.includes('private-'))).toBe(false)
    expect(transactions([group], 'me')).toEqual([])
  })
})

describe('CSV downloads', () => {
  it('quotes delimiters and neutralizes spreadsheet formulas after controls and invisible prefixes', () => {
    const group = fixture('a', [created({ title: '=HYPERLINK("a,b")', category: ' \u200b＋1' }), settlement])
    group.name = '\t\r\n@formula'
    group.members.set('sam', person('sam', '-formula'))
    const sheet = csv(transactions([group], 'me'))
    expect(sheet.split('\r\n')).toHaveLength(4)
    expect(sheet).toContain(`"'=HYPERLINK(""a,b"")"`)
    expect(sheet).toContain(`"' \u200b＋1"`)
    expect(sheet).toContain(`"'   @formula"`)
    expect(sheet).toContain(`"'-formula","Kit","0.00","5.00"`)
    expect(sheet).not.toMatch(/private-|sign-sam/)
  })

  it('uses decimal amounts at the currency precision without locale-dependent formatting', () => {
    const group = fixture('a', [created({ currency: 'JPY' }), created({ currency: 'KWD' })])
    const sheet = csv(transactions([group], 'me'))
    expect(sheet).toContain('"JPY","1200","1200","600"')
    expect(sheet).toContain('"KWD","1.200","1.200","0.600"')
  })
})
