import { canonicalize } from 'json-canonicalize'
import type { Book, Entry, Expense, Money, Parts, Transfer } from '../model'
import { byId, integer } from './amounts'
import { checkDate } from './validate'

type Event = Entry<Money>
type ExpenseRow = Book['expenses'][number]
type History = {
  original: ExpenseRow
  edits: { event: Event; expense: Expense }[]
  voids: Event[]
}
// A voided child must not be re-created on the next catch-up. Keep this small
// replay detail on the book (including across structuredClone), not global state.
type Replay = Book & { voidedOccurrences?: string[] }

function order(a: Event, b: Event) {
  return a.seq - b.seq || byId(a.id, b.id)
}

function covers(heads: Event[], others: Event[], index: Map<string, Event>) {
  const missing = new Set(others.map(e => e.id))
  const todo = heads.flatMap(e => e.parents)
  const visited = new Set<string>()
  while (todo.length && missing.size) {
    const id = todo.pop()!
    if (visited.has(id)) continue
    visited.add(id)
    missing.delete(id)
    const event = index.get(id)
    if (event) todo.push(...event.parents)
  }
  return !missing.size
}

function resolve({ original, edits, voids }: History, book: Replay, index: Map<string, Event>) {
  const { title, occurrence } = original.expense
  if (voids.length) {
    if (edits.length && !covers(voids, edits.map(e => e.event), index))
      book.warnings.push(`Conflict on “${title}”: void kept over an edit.`)
    if (occurrence) (book.voidedOccurrences ??= []).push(occurrence)
    return
  }
  // seq is the verified causal height. Two peers may replay siblings in
  // different orders; never use arrival order, local time or locale here.
  edits.sort((a, b) => order(a.event, b.event))
  const winner = edits.pop()
  if (winner && edits.length && !covers([winner.event], edits.map(e => e.event), index))
    book.warnings.push(`Conflicting edits to “${title}”. Showing “${winner.expense.title}”; review history.`)
  book.expenses.push(winner ? { ...original, expense: winner.expense } : original)
}

function simplify(currency: string, amounts: Parts): Transfer[] {
  const rows = Object.entries(amounts).map(([id, n]) => ({ id, n: Math.abs(n), credit: n > 0 }))
    .filter(row => row.n).sort((a, b) => b.n - a.n || byId(a.id, b.id))
  const creditors = rows.filter(row => row.credit)
  const debtors = rows.filter(row => !row.credit)
  const transfers: Transfer[] = []
  let i = 0, j = 0
  while (i < debtors.length && j < creditors.length) {
    const from = debtors[i], to = creditors[j]
    const amount = Math.min(from.n, to.n)
    transfers.push({ from: from.id, to: to.id, amount, currency })
    from.n -= amount
    to.n -= amount
    if (!from.n) i++
    if (!to.n) j++
  }
  return transfers
}

function balance(book: Book) {
  const net = new Map<string, Map<string, bigint>>()
  function add(currency: string, person: string, amount: number) {
    const users = net.get(currency) ?? new Map<string, bigint>()
    net.set(currency, users)
    users.set(person, (users.get(person) ?? 0n) + BigInt(amount))
  }
  for (const { expense } of book.expenses) {
    for (const [id, n] of Object.entries(expense.paid)) add(expense.currency, id, n)
    for (const [id, n] of Object.entries(expense.owed)) add(expense.currency, id, -n)
  }
  for (const { payment: p } of book.payments) {
    add(p.currency, p.from, p.amount)
    add(p.currency, p.to, -p.amount)
  }
  for (const code of [...net.keys()].sort()) {
    const users = [...net.get(code)!].sort(([a], [b]) => byId(a, b))
    const amounts: Parts = Object.fromEntries(users.map(([id, n]) => [id, integer(n, `${code} balance`)]))
    book.balances[code] = amounts
    book.transfers.push(...simplify(code, amounts))
  }
}

export function project(entries: Event[]): Book {
  const book: Replay = { expenses: [], payments: [], balances: {}, transfers: [], warnings: [] }
  const index = new Map(entries.map(e => [e.id, e]))
  const histories = new Map<string, History>()
  const targets = new Map<string, History>()
  const reversed = new Set<string>()
  for (const event of index.values()) {
    const { id, payload: p, actor } = event
    if (p.type === 'SettlementRecorded') {
      book.payments.push({ id, payment: p.payment, actor })
    } else if (p.type === 'SettlementReversed') {
      reversed.add(p.target)
    } else if (p.type === 'ExpenseCreated') {
      const { expense } = p
      const key = expense.occurrence ? `due:${expense.occurrence}` : `id:${id}`
      const original = { id, actor, expense }
      const history = histories.get(key)
      if (history) {
        // Both offline peers can create the same occurrence. Later revisions
        // targeting either event must still affect the one logical expense.
        if (canonicalize(history.original.expense) !== canonicalize(expense))
          book.warnings.push(`Conflicting recurring expense ${expense.occurrence}; counted once.`)
        if (id < history.original.id) history.original = original
        targets.set(id, history)
      } else {
        const row = { original, edits: [], voids: [] }
        histories.set(key, row)
        targets.set(id, row)
      }
    } else {
      const history = targets.get(p.target)
      if (!history) {
        book.warnings.push(`Missing expense for revision ${id}.`)
      } else if (p.type !== 'ExpenseEdited') {
        history.voids.push(event)
      } else if (p.expense.occurrence !== history.original.expense.occurrence) {
        book.warnings.push(`Ignored a change to the occurrence ID of “${history.original.expense.title}”.`)
      } else {
        history.edits.push({ event, expense: p.expense })
      }
    }
  }
  for (const history of histories.values()) resolve(history, book, index)
  book.payments = book.payments.filter(row => !reversed.has(row.id))
  book.payments.sort((a, b) => byId(b.payment.date, a.payment.date) || byId(a.id, b.id))
  book.expenses.sort((a, b) => byId(b.expense.date, a.expense.date) || byId(a.id, b.id))
  book.warnings = [...new Set(book.warnings)].sort()
  book.voidedOccurrences?.sort()
  balance(book)
  return book
}

export function nextDue(book: Book, today: string): Expense[] {
  checkDate(today)
  const seen = new Set((book as Replay).voidedOccurrences)
  for (const { expense } of book.expenses) if (expense.occurrence) seen.add(expense.occurrence)
  const due: Expense[] = []
  for (const { id, expense } of book.expenses) {
    const { repeat, receipt: _receipt, ...template } = expense
    if (!repeat || expense.occurrence || expense.date >= today) continue
    const cursor = new Date(expense.date)
    const anchor = cursor.getUTCDate()
    const end = Date.parse(today)
    while (cursor.getTime() < end) {
      if (repeat === 'weekly') cursor.setUTCDate(cursor.getUTCDate() + 7)
      else {
        // Jan 31 → Feb 28/29 → Mar 31, without local-time DST drift.
        cursor.setUTCMonth(cursor.getUTCMonth() + 2, 0)
        cursor.setUTCDate(Math.min(anchor, cursor.getUTCDate()))
      }
      if (cursor.getTime() > end) break
      const date = cursor.toISOString().slice(0, 10)
      const occurrence = `${id}:${date}`
      if (seen.has(occurrence)) continue
      seen.add(occurrence)
      due.push({ ...template, date, occurrence, paid: { ...template.paid },
        owed: { ...template.owed }, weights: { ...template.weights } })
    }
  }
  return due.sort((a, b) => byId(a.date, b.date) || byId(a.occurrence!, b.occurrence!))
}
