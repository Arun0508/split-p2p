import { ArrowLeftRight, ChevronRight, ReceiptText, Search, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { money } from '../ledger'
import { precision } from '../ledger/amounts'
import type { PageProps, Transaction } from './data'

export function amount(value: bigint, currency: string) {
  if (value <= BigInt(Number.MAX_SAFE_INTEGER)) return money(Number(value), currency)
  // A sum of safe individual amounts can exceed the ledger's per-entry limit.
  const digits = precision(currency)
  const text = value.toString().padStart(digits + 1, '0')
  return `${currency} ${digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text}`
}

export function count(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export function Empty({ icon: Icon, title, children, reset }: {
  icon: LucideIcon; title: string; children: ReactNode; reset?: () => void
}) {
  return <section className="tr-box tr-empty">
    <span className="tr-symbol"><Icon size={26} aria-hidden /></span>
    <h2>{title}</h2>
    <p>{children}</p>
    {reset && <button type="button" onClick={reset}>Clear filters</button>}
  </section>
}

export function SearchField({ query, setQuery, label }: {
  query: string; setQuery: (input: string) => void; label: string
}) {
  return <label className="tr-search">
    <Search size={18} aria-hidden />
    <input type="search" aria-label={label} placeholder={label} value={query}
      autoComplete="off" onChange={e => setQuery(e.target.value)} />
  </label>
}

export function GroupFilter({ groups, selected, select }: {
  groups: PageProps['groups']; selected: string; select: (key: string) => void
}) {
  return <select aria-label="Filter by group" value={selected} onChange={e => select(e.target.value)}>
    <option value="">All groups</option>
    {groups.map(group => <option value={group.id} key={group.id}>{group.name}</option>)}
  </select>
}

export function Records({ rows, open }: { rows: Transaction[]; open: PageProps['open'] }) {
  const [limit, setLimit] = useState(20)
  return <div className="tr-records">
    {rows.slice(0, limit).map(row => {
      const Icon = row.kind === 'Expense' ? ReceiptText : ArrowLeftRight
      return <button type="button" className="tr-line" key={row.id} onClick={() => open(row.groupId, row.id)}>
        <Icon size={18} aria-label={row.kind} role="img" />
        <span className="tr-fill">
          <strong><bdi>{row.title}</bdi></strong>
          <small>{row.date} · <bdi>{row.groupName}</bdi></small>
        </span>
        <span className="tr-figure">{money(row.amount, row.currency)}<small>{row.currency}</small></span>
        <ChevronRight size={16} aria-hidden />
      </button>
    })}
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + 20)}>Show more records</button>}
  </div>
}
