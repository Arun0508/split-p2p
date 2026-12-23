import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Alerts } from './Alerts'
import { friends, matches, transactions, type Friend, type PageProps } from './data'
import { amount, count, Empty, Records, SearchField } from './shared'

function Dues({ rows }: { rows: Friend['totals'] }) {
  if (!rows.length) return <small>No direct payment</small>
  return <span className="tr-dues">
    {rows.map(({ amount: value, currency, direction }) => {
      const sending = direction === 'send'
      const Icon = sending ? ArrowUpRight : ArrowDownLeft
      return <span className={`tr-${direction}`} key={`${direction}-${currency}`}>
        <Icon size={15} aria-hidden />
        <span>{sending ? 'Send' : 'Receive'} · {currency} <strong>{amount(value, currency)}</strong></span>
      </span>
    })}
  </span>
}

function Detail({ friend, me, open }: { friend: Friend } & Pick<PageProps, 'me' | 'open'>) {
  const rows = transactions(friend.shared.map(item => item.group), me, friend.person.id)
  return <div className="tr-detail">
    <h3>Shared groups</h3>
    {friend.shared.map(({ group, dues }) =>
      <button type="button" className="tr-line" key={group.id} onClick={() => open(group.id)}>
        <span className="tr-fill"><bdi>{group.name}</bdi>
          {!group.roles.has(friend.person.id) && <small>Former member</small>}
          <Dues rows={dues} />
        </span>
        <ChevronRight size={18} aria-hidden />
      </button>)}
    <h3>Shared records</h3>
    {rows.length ? <Records rows={rows} open={open} /> : <small>No expenses or payments together yet.</small>}
  </div>
}

const filters = { all: 'Everyone', send: 'You send', receive: 'You receive' }

export function Friends({ groups, me, open }: PageProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<keyof typeof filters>('all')
  const [expanded, setExpanded] = useState('')
  const people = useMemo(() => friends(groups, me), [groups, me])
  const visible = people.filter(friend => {
    const names = friend.shared.map(({ group }) => group.name)
    return (filter === 'all' || friend.totals.some(due => due.direction === filter)) &&
      matches([friend.person.name, friend.person.id, ...names].join(' '), query)
  })
  return <div className="tr-view">
    <Alerts groups={groups} me={me} />
    {!people.length ? <Empty icon={UsersRound} title="Meet through a group">
      {groups.length ? 'Invite someone to a group to see shared payments here.' :
        'Create or join a group to start sharing expenses with friends.'}
    </Empty> : <>
      <SearchField query={query} setQuery={setQuery} label="Search friends or groups" />
      <div className="tr-segments" role="group" aria-label="Payment direction">
        {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
          <button type="button" key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>
            {filters[key]}
          </button>)}
      </div>
      <div>
        <h2 aria-live="polite">{count(visible.length, 'friend')}</h2>
        <small>Suggested payments stay separate by group and currency.</small>
      </div>
      {!visible.length && <Empty icon={UsersRound} title="No matching friends"
        reset={() => { setQuery(''); setFilter('all') }}>Try another name or payment direction.</Empty>}
      {visible.map(friend => {
        const { id, avatar, name } = friend.person
        const active = expanded === id
        return <section className="tr-box tr-friend" key={id}>
          <button type="button" className="tr-profile" aria-expanded={active}
            onClick={() => setExpanded(active ? '' : id)}>
            <span className="tr-symbol" aria-hidden>{avatar || [...name][0]}</span>
            <span className="tr-fill">
              <strong><bdi>{name}</bdi></strong>
              <small>{count(friend.shared.length, 'group')} · {id.slice(0, 7)}</small>
              <Dues rows={friend.totals} />
            </span>
            <ChevronDown size={18} aria-hidden />
          </button>
          {active && <Detail friend={friend} me={me} open={open} />}
        </section>
      })}
    </>}
    {!people.length && groups.map(group =>
      <button type="button" key={group.id} onClick={() => open(group.id)}>
        <bdi>{group.name}</bdi><ChevronRight size={16} aria-hidden />
      </button>)}
  </div>
}
