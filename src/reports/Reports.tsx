import { ArrowUpRight, ChartColumn, Download } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Alerts } from './Alerts'
import { csv, summarize, transactions, type Metric, type PageProps, type Transaction } from './data'
import { amount, count, Empty, GroupFilter, Records } from './shared'

const metrics = { amount: 'Total spend', share: 'Your share' }

function monthLabel(month: string, short = false) {
  if (!month) return 'All time'
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
    timeZone: 'UTC', month: short ? 'short' : 'long', year: short ? undefined : 'numeric',
  })
}

function percent(value: bigint, total: bigint) {
  return total ? Number(value) / Number(total) * 100 : 0
}

function Export({ rows }: { rows: Transaction[] }) {
  const [error, setError] = useState(false)
  function download() {
    setError(false)
    try {
      const url = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'tandem-report.csv'
      document.body.append(link)
      try {
        link.click()
      } finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      }
    } catch {
      setError(true)
    }
  }
  return <div className="tr-stack">
    <small>CSV contains names and amounts for these records. It’s not encrypted. Keep it private.</small>
    <button type="button" onClick={download}><Download size={17} aria-hidden />Export CSV</button>
    {error && <small role="alert">Couldn’t download this report. Check your browser’s download settings.</small>}
  </div>
}

export function Reports({ groups, me, open }: PageProps) {
  const [selected, setSelected] = useState('')
  const [code, setCode] = useState('')
  const [period, setPeriod] = useState<string>()
  const [metric, setMetric] = useState<Metric>('amount')
  const group = groups.find(g => g.id === selected)
  const rows = useMemo(() => transactions(group ? [group] : groups, me), [groups, group, me])
  const currencies = [...new Set(rows.map(item => item.currency))]
  const currency = currencies.includes(code) ? code : currencies[0]
  const months = [...new Set(rows.filter(r => r.currency === currency).map(r => r.date.slice(0, 7)))]
  const month = period ?? months[0] ?? ''
  if (month && !months.includes(month)) months.unshift(month)
  const report = summarize(rows, currency, month, metric)
  const { totals, categories, trend } = report
  const peak = trend.reduce((max, [, n]) => n > max ? n : max, 0n)
  const other = metric === 'amount' ? 'share' : 'amount'
  const format = (n: bigint) => amount(n, currency)
  return <div className="tr-view">
    <Alerts groups={groups} me={me} />
    {groups.length > 0 && <div className="tr-pair tr-scope">
      <GroupFilter groups={groups} selected={group?.id ?? ''} select={id => {
        setSelected(id)
        setPeriod(undefined)
      }} />
      {!!rows.length && <select aria-label="Report currency" value={currency}
        onChange={e => { setCode(e.target.value); setPeriod(undefined) }}>
        {currencies.map(c => <option key={c}>{c}</option>)}
      </select>}
    </div>}
    {!rows.length ? <Empty icon={ChartColumn} title="Nothing to report yet">
      {groups.length ? 'Add an expense or settlement to start tracking monthly activity.' :
        'Join or create a group to see spending trends and monthly totals.'}
    </Empty> : <>
      <div className="tr-segments" role="group" aria-label="Chart amounts">
        {(['amount', 'share'] as const).map(key =>
          <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}>
            {metrics[key]}
          </button>)}
      </div>
      <section className="tr-summary tr-stack">
        <div className="tr-between">
          <select aria-label="Report month" value={month} onChange={e => setPeriod(e.target.value)}>
            <option value="">All time</option>
            {months.map(key => <option key={key} value={key}>{monthLabel(key)}</option>)}
          </select>
          <span>{currency}</span>
        </div>
        <div aria-live="polite">
          <h2>{metrics[metric]}</h2>
          <strong className="tr-total">{format(totals[metric])}</strong>
          <span>{count(totals.expenses, 'expense')} · Excludes settlements</span>
        </div>
        <div className="tr-pair">
          <span>{metrics[other]}<strong>{format(totals[other])}</strong></span>
          <span>You paid<strong>{format(totals.paid)}</strong></span>
        </div>
      </section>
      <section className="tr-box tr-stack">
        <h2>Monthly trend</h2>
        <small>{metrics[metric]} · {currency} · through {monthLabel(trend.at(-1)![0])}</small>
        <div className="tr-trend">
          {trend.map(([key, n]) => {
            const label = `${monthLabel(key)}: ${format(n)}`
            return <button type="button" key={key} title={label} aria-label={label} aria-pressed={month === key}
              onClick={() => setPeriod(key)}>
              <span className="tr-track">
                <span style={{ height: `${percent(n, peak)}%`, minHeight: n ? 4 : 0 }} />
              </span>
              {monthLabel(key, true)}
            </button>
          })}
        </div>
        <small>Tap a month for its report.</small>
      </section>
      {report.period.length > 0 ? <>
        <section className="tr-box tr-stack">
          <div className="tr-between"><h2>By category</h2><small>{metrics[metric]}</small></div>
          {categories.map(([name, n]) => {
            const width = percent(n, totals[metric])
            return <div key={name} className="tr-category">
              <div className="tr-between">
                <span><bdi>{name}</bdi> <small>{width < 1 ? '<1' : Math.round(width)}%</small></span>
                <strong>{format(n)}</strong>
              </div>
              <span className="tr-track"><span style={{ width: `${width}%` }} /></span>
            </div>
          })}
          {!categories.length && <small>No spending for this view.</small>}
        </section>
        <section className="tr-box tr-stack">
          <h2>Your settlements</h2>
          <div className="tr-pair">
            <span><small>Sent</small><strong>{format(totals.sent)}</strong></span>
            <span><small>Received</small><strong>{format(totals.received)}</strong></span>
          </div>
        </section>
        <section className="tr-box tr-stack">
          <h2>{count(report.period.length, 'record')}</h2>
          <Export rows={report.period} />
          <Records rows={report.period} open={open} />
        </section>
      </> : <Empty icon={ChartColumn} title="No records this month" reset={() => setPeriod('')}>
        Choose another month or view all time.
      </Empty>}
    </>}
    {group && <button type="button" onClick={() => open(group.id)}>
      Open <bdi>{group.name}</bdi> <ArrowUpRight size={17} aria-hidden />
    </button>}
  </div>
}
