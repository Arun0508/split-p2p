import type { Group } from '../groups'
import { decimal, precision } from '../ledger/amounts'
import type { Person } from '../model'

export type PageProps = {
  groups: Group[]
  me: string
  open: (groupId: string, eventId?: string) => void
}

export function matches(text: string, query: string) {
  const search = text.toLowerCase()
  return query.toLowerCase().trim().split(/\s+/).every(word => search.includes(word))
}

export function memberName(group: Group, id: string) {
  return group.members.get(id)?.name ?? `Member ${id.slice(0, 7)}`
}

export type Direction = 'send' | 'receive'
type Due = { currency: string; direction: Direction; amount: bigint }
export type Friend = {
  person: Person
  shared: { group: Group; dues: Due[] }[]
  totals: Due[]
}

// Simplified transfers are group-specific payment suggestions, not bilateral debts.
// In particular, do not cancel out opposite instructions from two different groups.
export function friends(groups: Group[], me: string) {
  const people = new Map<string, Friend>()
  for (const group of groups) {
    const byMember = new Map<string, Due[]>()
    for (const payment of group.book.transfers) {
      const { from, to, amount, currency } = payment
      if (from !== me && to !== me) continue
      const id = from === me ? to : from
      const dues = byMember.get(id) ?? []
      dues.push({ currency, direction: from === me ? 'send' : 'receive', amount: BigInt(amount) })
      byMember.set(id, dues)
    }
    for (const [id, person] of group.members) {
      if (id === me) continue
      const friend: Friend = people.get(id) ?? { person, shared: [], totals: [] }
      const dues = byMember.get(id) ?? []
      friend.shared.push({ group, dues })
      for (const due of dues) {
        const row = friend.totals.find(d => d.currency === due.currency && d.direction === due.direction)
        if (row) row.amount += due.amount
        else friend.totals.push({ ...due })
      }
      people.set(id, friend)
    }
  }
  return [...people.values()].sort((a, b) =>
    Number(!a.totals.length) - Number(!b.totals.length) || a.person.name.localeCompare(b.person.name))
}

// Only use the current projection. The signed log also contains superseded, void
// and held events; re-summing that log would silently inflate reports.
export function transactions(groups: Group[], me: string, friend?: string) {
  return groups.flatMap(group => {
    const base = { groupId: group.id, groupName: group.name }
    const expenses = group.book.expenses.flatMap(({ id, expense: e }) => {
      const involved = (who: string) => e.paid[who] > 0 || e.owed[who] > 0
      if (friend && !(involved(me) && involved(friend))) return []
      return [{
        ...base, id, kind: 'Expense' as const, date: e.date, title: e.title, category: e.category,
        amount: e.amount, currency: e.currency, paid: e.paid[me] ?? 0, share: e.owed[me] ?? 0,
        from: '', to: '', sent: 0, received: 0,
      }]
    })
    const payments = group.book.payments.flatMap(({ id, payment: p }) => {
      if (friend && !(p.from === me && p.to === friend || p.to === me && p.from === friend)) return []
      const from = memberName(group, p.from)
      const to = memberName(group, p.to)
      return [{
        ...base, id, kind: 'Settlement' as const, date: p.date, title: `${from} → ${to}`, category: '',
        amount: p.amount, currency: p.currency, paid: 0, share: 0, from, to,
        sent: p.from === me ? p.amount : 0, received: p.to === me ? p.amount : 0,
      }]
    })
    return [...expenses, ...payments]
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
}

export type Transaction = ReturnType<typeof transactions>[number]
export type Metric = 'amount' | 'share'

// Calendar keys, not timestamps: the expense date must not shift with time zone.
function monthWindow(end: string) {
  const date = new Date(`${end}-01T00:00:00Z`)
  const months: string[] = []
  while (months.length < 6 && date.getUTCFullYear() > 0) {
    months.unshift(date.toISOString().slice(0, 7))
    date.setUTCMonth(date.getUTCMonth() - 1)
  }
  return months
}

export function summarize(rows: Transaction[], currency: string, month: string, metric: Metric) {
  const items = rows.filter(row => row.currency === currency)
  const period = items.filter(row => row.date.startsWith(month))
  const categories = new Map<string, bigint>()
  const end = month || items[0]?.date.slice(0, 7)
  const trend = new Map((end ? monthWindow(end) : []).map(key => [key, 0n]))
  const totals = { amount: 0n, share: 0n, paid: 0n, sent: 0n, received: 0n, expenses: 0 }
  for (const item of items) {
    const key = item.date.slice(0, 7)
    if (item.kind === 'Expense' && trend.has(key)) {
      trend.set(key, trend.get(key)! + BigInt(item[metric]))
    }
  }
  for (const item of period) {
    if (item.kind === 'Settlement') {
      totals.sent += BigInt(item.sent)
      totals.received += BigInt(item.received)
      continue
    }
    totals.expenses++
    totals.amount += BigInt(item.amount)
    totals.share += BigInt(item.share)
    totals.paid += BigInt(item.paid)
    if (item[metric]) {
      const key = item.category.trim()
      categories.set(key, (categories.get(key) ?? 0n) + BigInt(item[metric]))
    }
  }
  return {
    period, totals, trend: [...trend],
    categories: [...categories].sort(([, a], [, b]) => Number(b - a)),
  }
}

function csvCell(value: string) {
  const text = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
  // Quoting protects delimiters but not formulas, including after invisible prefixes.
  const dangerous = /^[\s\p{Cf}]*[=+@-]/u.test(text.normalize('NFKC'))
  return `"${dangerous ? "'" : ''}${text.replaceAll('"', '""')}"`
}

export function csv(rows: Transaction[]) {
  const header = ['Date', 'Group', 'Type', 'Title', 'Category', 'Currency', 'Amount',
    'You paid', 'Your share', 'From', 'To', 'You sent', 'You received']
  const lines = rows.map(row => {
    const units = (amount: number) => decimal(amount, precision(row.currency))
    return [row.date, row.groupName, row.kind, row.title, row.category, row.currency,
      units(row.amount), units(row.paid), units(row.share), row.from, row.to,
      units(row.sent), units(row.received)]
  })
  return '\uFEFF' + [header, ...lines].map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
