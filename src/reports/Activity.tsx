import { ArrowLeftRight, ChevronRight, History, ReceiptText, ShieldCheck, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { money } from '../ledger'
import { Alerts } from './Alerts'
import { audit } from './audit'
import { matches, type PageProps } from './data'
import { count, Empty, GroupFilter, SearchField } from './shared'

const icons = { Expenses: ReceiptText, Settlements: ArrowLeftRight, Group: UsersRound, Security: ShieldCheck }

export function Activity({ groups, me, open }: PageProps) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [selected, setSelected] = useState('')
  const [limit, setLimit] = useState(40)
  const groupId = groups.some(g => g.id === selected) ? selected : ''
  const entries = useMemo(() => audit(groups, me), [groups, me])
  const relevant = entries.filter(row => !groupId || row.groupId === groupId)
  const held = relevant.filter(row => row.held).length
  const filtered = relevant.filter(row =>
    (!kind || (kind === 'Held' ? row.held : row.kind === kind)) && matches(row.search, query))

  function filter(type: string, group: string, term: string) {
    setKind(type)
    setSelected(group)
    setQuery(term)
    setLimit(40)
  }

  return <div className="tr-view">
    <div className="tr-between">
      <h2>Signed history</h2>
      <Alerts groups={groups} me={me} settings />
    </div>
    {!entries.length ? <Empty icon={History} title="No activity yet">
      Group changes, expenses and settlements will appear here as you work or sync.
    </Empty> : <>
      <SearchField query={query} setQuery={text => filter(kind, groupId, text)}
        label="Search events, people or IDs" />
      <div className="tr-pair">
        <GroupFilter groups={groups} selected={groupId} select={id => filter(kind, id, query)} />
        <select value={kind} aria-label="Filter by event type"
          onChange={e => filter(e.target.value, groupId, query)}>
          <option value="">All events</option>
          {Object.keys(icons).map(name => <option key={name}>{name}</option>)}
          <option value="Held">Held only</option>
        </select>
      </div>
      {held > 0 && <button type="button" className="tr-held-filter"
        aria-pressed={kind === 'Held'} onClick={() => filter(kind === 'Held' ? '' : 'Held', groupId, '')}>
        {count(held, 'event')} held for review · {kind === 'Held' ? 'Show all' : 'View held'}
      </button>}
      <small aria-live="polite">{count(filtered.length, 'event')} · Signed time, newest first</small>
      {!filtered.length && <Empty icon={History} title="No events found" reset={() => filter('', '', '')}>
        Search another name, group, amount or event ID.
      </Empty>}
      <div className="tr-timeline">
        {filtered.slice(0, limit).map((row, i) => {
          const Icon = icons[row.kind]
          return <div key={row.id}>
            {row.day !== filtered[i - 1]?.day && <h3>{row.day}</h3>}
            <button className="tr-event" type="button" onClick={() => open(row.groupId, row.id)}>
              <span className="tr-symbol"><Icon size={18} aria-hidden /></span>
              <span className="tr-fill">
                <small><bdi>{row.author}</bdi> · {row.clock} · <bdi>{row.groupName}</bdi></small>
                <strong>{row.action}</strong>
                {row.detail && <bdi>{row.detail}</bdi>}
                {row.value && <strong>{money(row.value.amount, row.value.currency)} · {row.value.currency}</strong>}
                <small>#{row.seq} · {row.id.slice(0, 9)}</small>
                {row.held && <span className="tr-held">Held · not applied</span>}
              </span>
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        })}
      </div>
      {limit < filtered.length &&
        <button type="button" onClick={() => setLimit(limit + 40)}>Show older events</button>}
    </>}
  </div>
}
