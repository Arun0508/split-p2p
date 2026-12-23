import { useId, useState, type FormEvent } from 'react'
import { ArrowLeftRight, Check, ImagePlus, Trash2 } from 'lucide-react'
import type { EditorProps, Expense, Money, Split } from '../model'
import { currencies, decimal, money, precision } from './amounts'
import { evenInputs, formatInputs, message, parseAmount, parsePaid, parseSplit, preview, scaleOf } from './draft'
import { compressReceipt } from './receipt'
import { validateMoney } from './validate'
import './editor.css'

const categories = ['General', 'Food', 'Groceries', 'Transport', 'Travel', 'Stay', 'Rent', 'Utilities',
  'Entertainment', 'Shopping', 'Health', 'Other']
const methods = { equal: 'Equal', exact: 'Exact', percent: 'Percent', shares: 'Shares' }
const splits = Object.keys(methods) as Split[]

function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

export function Editor(props: EditorProps) {
  return <Form key={props.target ?? (props.payment ? 'payment' : 'expense')} {...props} />
}

function Form({ people, me, currency: defaultCurrency, original, payment, onSave, target }: EditorProps) {
  const radioName = useId()
  const ids = people.map(person => person.id)
  const self = ids.includes(me) ? me : ids[0] ?? ''
  const source = payment ?? original
  const [currency, setCurrency] = useState(source?.currency ?? defaultCurrency)
  const digits = precision(currency)
  const [amountText, setAmount] = useState(() => source?.amount ? decimal(source.amount, digits) : '')
  const [date, setDate] = useState(() => source?.date ?? today())
  const [from, setFrom] = useState(payment?.from ?? (payment?.to === self ? ids.find(id => id !== self) : self) ?? '')
  const [to, setTo] = useState(payment?.to ?? ids.find(id => id !== from) ?? '')
  const [title, setTitle] = useState(original?.title ?? '')
  const [category, setCategory] = useState(original?.category ?? categories[0])
  const [repeat, setRepeat] = useState<Expense['repeat']>(original?.repeat)
  const [receipt, setReceipt] = useState(original?.receipt)
  const [compressing, setCompressing] = useState(false)
  const [receiptError, setReceiptError] = useState('')
  const [payer, setPayer] = useState(() => {
    const paid = Object.keys(original?.paid ?? {})
    return paid.length > 1 ? '' : paid[0] ?? self
  })
  const [paidInputs, setPaidInputs] = useState(() => formatInputs(original?.paid ?? {}, digits))
  const [selected, setSelected] = useState(() => original ? Object.keys(original.weights) : ids)
  const [split, setSplit] = useState<Split>(original?.split ?? 'equal')
  const [weights, setWeights] = useState(() => formatInputs(original?.weights ?? {}, scaleOf(split, digits)))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const parsed = preview(() => parseAmount(amountText, digits))
  const amount = parsed.value
  const paid = amount && !payment ? preview(() => parsePaid(payer, paidInputs, amount, digits, currency)) : undefined
  const shares = amount && !payment ? preview(() => parseSplit(split, selected, weights, amount, digits, currency)) : undefined
  const options = people.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === me ? ' (you)' : ''}</option>)
  const busy = saving || compressing
  const precisionHint = digits ? `Up to ${digits} decimal places` : 'Whole numbers only'

  function toggle(id: string) {
    if (selected.includes(id)) setSelected(selected.filter(other => other !== id))
    else {
      setSelected([...selected, id])
      if (!Object.hasOwn(weights, id)) setWeights({ ...weights, [id]: split === 'shares' ? '1' : '' })
    }
  }

  async function upload(file: File) {
    setCompressing(true)
    setReceiptError('')
    try {
      setReceipt(await compressReceipt(file))
    } catch (err) {
      setReceiptError(message(err))
    } finally {
      setCompressing(false)
    }
  }

  function payload(): Money {
    if (!amount) throw new Error(parsed.error)
    if (payment) return { type: 'SettlementRecorded', payment: { from, to, currency, amount, date } }
    if (!title.trim()) throw new Error('Enter a title for the expense.')
    if (!!original !== !!target) throw new Error('The original expense is unavailable. Reopen it and try again.')
    if (!paid?.value) throw new Error(paid?.error)
    if (!shares?.value) throw new Error(shares?.error)
    const expense: Expense = {
      title: title.trim(), category, date, currency, amount, split, paid: paid.value, ...shares.value,
      ...(repeat && { repeat }), ...(receipt && { receipt }),
      ...(original?.occurrence && { occurrence: original.occurrence }),
    }
    return target ? { type: 'ExpenseEdited', target, expense } : { type: 'ExpenseCreated', expense }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setError('')
    try {
      const data = payload()
      validateMoney(data, ids)
      setSaving(true)
      await onSave(data)
    } catch (err) {
      setError(message(err))
    } finally {
      setSaving(false)
    }
  }

  return <form className="ledger-editor stack" onSubmit={submit} onChange={() => setError('')} noValidate>
    <fieldset className="stack" disabled={saving}>
      {!payment && <label>Title
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="What was it for?"
          required maxLength={120} autoComplete="off" />
      </label>}
      <div className="le-amount">
        <label>Amount
          <input inputMode={digits ? 'decimal' : 'numeric'} autoComplete="off" required maxLength={32}
            value={amountText} placeholder={decimal(0, digits)} onChange={e => setAmount(e.target.value)}
            aria-invalid={!!amountText && !amount} aria-describedby={`${radioName}-precision`} />
        </label>
        <label>Currency
          <select aria-label="Currency" value={currency} onChange={e => setCurrency(e.target.value)}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select>
        </label>
        <small className={amountText && !amount ? 'error' : ''} id={`${radioName}-precision`}>
          {amountText && !amount ? parsed.error : `${currency} · ${precisionHint}`}
        </small>
      </div>

      {payment ? <div className="le-direction">
        <label>From<select aria-label="From" value={from} onChange={e => setFrom(e.target.value)}>{options}</select></label>
        <button type="button" className="icon" aria-label="Swap sender and recipient"
          onClick={() => { setFrom(to); setTo(from) }}><ArrowLeftRight aria-hidden size={18} /></button>
        <label>To<select aria-label="To" value={to} onChange={e => setTo(e.target.value)}>{options}</select></label>
        {(!to || from === to) && <small className="error">Choose two different people.</small>}
      </div> : <>
        <div className="le-pair">
          <label>Paid by
            <select aria-label="Paid by" value={payer} onChange={e => setPayer(e.target.value)}>
              {options}
              <option value="">Multiple people</option>
            </select>
          </label>
          <label>Category
            <select aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
              {[...new Set([...categories, category])].map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
        </div>
        {!payer && <fieldset className="le-panel">
          <legend>Paid amounts · {currency}</legend>
          {people.map(({ id, name }) => <label key={id} className="le-entry">
            <span>{name}</span>
            <input aria-label={`Paid by ${name}`} value={paidInputs[id] ?? ''} placeholder={decimal(0, digits)}
              inputMode={digits ? 'decimal' : 'numeric'} maxLength={32}
              onChange={e => setPaidInputs({ ...paidInputs, [id]: e.target.value })} />
          </label>)}
          <small role="status" className={paid?.error ? 'error' : ''}>
            {paid?.error || (paid ? 'Full amount assigned' : 'Leave non-payers blank.')}
          </small>
        </fieldset>}

        <fieldset className="le-panel">
          <legend>Split between</legend>
          <div className="le-methods">
            {splits.map(method => <label key={method}>
              <input type="radio" name={radioName} checked={split === method} value={method}
                onChange={() => {
                  setSplit(method)
                  setWeights(evenInputs(method, selected, amount ?? 0, digits))
                }} />
              <span>{methods[method]}</span>
            </label>)}
          </div>
          <div className="le-tools">
            <small>{selected.length} of {people.length} selected</small>
            {split !== 'equal' && <button type="button"
              onClick={() => setWeights(evenInputs(split, selected, amount ?? 0, digits))}>Split evenly</button>}
            <button type="button" onClick={() => {
              const next = selected.length === ids.length ? [] : ids
              setSelected(next)
              setWeights(evenInputs(split, next, amount ?? 0, digits))
            }}>{selected.length === ids.length ? 'Clear' : 'All'}</button>
          </div>
          {people.map(({ id, name }) => {
            const included = selected.includes(id)
            const owed = shares?.value?.owed[id]
            return <div key={id} className="le-entry">
              <label className="le-person">
                <input type="checkbox" checked={included} onChange={() => toggle(id)} />
                <span>{name}{id === me ? ' (you)' : ''}</span>
              </label>
              {included && split !== 'equal' && <div className="le-weight">
                <input inputMode={scaleOf(split, digits) ? 'decimal' : 'numeric'} maxLength={32}
                  aria-label={`${methods[split]} for ${name}`} value={weights[id] ?? ''}
                  onChange={e => setWeights({ ...weights, [id]: e.target.value })} />
                {split === 'percent' && <span>%</span>}
              </div>}
              {owed !== undefined && split !== 'exact' && <span className="le-owed">{money(owed, currency)}</span>}
            </div>
          })}
          <small role="status" className={shares?.error ? 'error' : ''}>
            {shares?.error || (shares?.value ? `Total · ${money(amount!, currency)}` : 'Choose who shares this expense.')}
          </small>
        </fieldset>
      </>}

      <div className="le-pair">
        <label>Date<input type="date" value={date} required onChange={e => setDate(e.target.value)} /></label>
        {!payment && !original?.occurrence && <label>Repeat
          <select aria-label="Repeat" value={repeat ?? ''} onChange={e => setRepeat(e.target.value as Expense['repeat'] || undefined)}>
            <option value="">Never</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
          </select>
        </label>}
      </div>
      {original?.occurrence && <small>Editing only this occurrence.</small>}
      {!payment && <div className="le-receipt">
        {receipt && <img src={receipt} alt="Attached receipt" />}
        <label>
          <ImagePlus size={18} aria-hidden />
          {compressing ? 'Compressing…' : receipt ? 'Replace receipt' : 'Add receipt'}
          <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Receipt" disabled={busy}
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void upload(file)
            }} />
        </label>
        {receipt && <button className="icon danger" aria-label="Remove receipt" type="button" disabled={busy}
          onClick={() => { setReceipt(undefined); setReceiptError('') }}><Trash2 size={17} aria-hidden /></button>}
        <small>{repeat ? 'Receipt stays with this expense only.' : 'JPEG, PNG or WebP · up to 12 MiB'}</small>
        {receiptError && <small className="error" role="alert">{receiptError}</small>}
      </div>}
    </fieldset>
    <div className="le-actions">
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" disabled={busy} className="primary">
        <Check size={18} aria-hidden />
        {saving ? 'Saving…' : payment ? 'Save settlement' : 'Save expense'}
      </button>
    </div>
  </form>
}
