import type { Group } from '../groups'
import { decimal, precision } from '../ledger/amounts'
import type { Entry } from '../model'
import { memberName } from './data'

export type Kind = 'Expenses' | 'Settlements' | 'Group' | 'Security'
type Description = {
  kind: Kind
  action: string
  detail: string
  value?: { amount: number; currency: string }
  terms?: string[]
}

function describe(group: Group, entry: Entry, target?: Entry): Description {
  const p = entry.payload
  const who = (id: string) => memberName(group, id)
  switch (p.type) {
    case 'ExpenseCreated':
    case 'ExpenseEdited': {
      const e = p.expense
      const people = [...new Set([...Object.keys(e.paid), ...Object.keys(e.owed)])]
      return {
        kind: 'Expenses', action: p.type === 'ExpenseCreated' ? 'Expense added' : 'Expense edited',
        detail: [e.title, e.category, e.repeat].filter(Boolean).join(' · '),
        value: { amount: e.amount, currency: e.currency },
        terms: [e.date, e.split, ...people.map(who),
          target?.payload.type === 'ExpenseCreated' ? target.payload.expense.title : ''],
      }
    }
    case 'ExpenseVoided':
      return {
        kind: 'Expenses', action: 'Expense voided',
        detail: target?.payload.type === 'ExpenseCreated'
          ? `Original: ${target.payload.expense.title}` : `Expense ${p.target.slice(0, 8)}`,
      }
    case 'SettlementRecorded':
    case 'SettlementReversed': {
      const payment = p.type === 'SettlementRecorded' ? p.payment
        : target?.payload.type === 'SettlementRecorded' ? target.payload.payment : undefined
      return {
        kind: 'Settlements', action: p.type === 'SettlementRecorded' ? 'Settlement recorded' : 'Settlement reversed',
        detail: payment ? `${who(payment.from)} → ${who(payment.to)}` : '',
        value: payment,
        terms: payment && [payment.date],
      }
    }
    case 'GroupCreated':
    case 'GroupSettingsChanged':
      return {
        kind: 'Group', action: p.type === 'GroupCreated' ? 'Group created' : 'Settings changed',
        detail: `${p.name} · ${p.currency}`,
      }
    case 'MemberJoined':
      return { kind: 'Group', action: 'Member joined', detail: p.member.name }
    case 'MemberRemoved':
      return { kind: 'Group', action: 'Member removed', detail: who(p.member) }
    case 'RoleChanged':
      return { kind: 'Group', action: 'Role changed', detail: `${who(p.member)} · ${p.role}` }
    case 'OwnershipTransferred':
      return { kind: 'Group', action: 'Ownership transferred', detail: who(p.member) }
    case 'DeviceAdded':
      return { kind: 'Security', action: 'Device linked', detail: p.device.label }
    case 'DeviceRevoked':
      return { kind: 'Security', action: 'Device revoked', detail: `Device ${p.sign.slice(0, 8)}` }
    case 'InvitationRevoked':
      return { kind: 'Security', action: 'Invitation revoked', detail: '' }
    case 'KeysRotated':
      return { kind: 'Security', action: 'Group key rotated', detail: '' }
  }
}

export function audit(groups: Group[], me: string) {
  return groups.flatMap(group => {
    const held = new Set(group.held.map(e => e.id))
    const index = new Map(group.entries.map(e => [e.id, e]))
    return group.entries.map(entry => {
      const { id, payload, time, seq } = entry
      const target = 'target' in payload ? payload.target : ''
      const { terms, value, ...info } = describe(group, entry, index.get(target))
      const actor = memberName(group, entry.actor)
      const author = entry.actor === me ? 'You' : actor
      const date = new Date(time)
      const validTime = Number.isFinite(date.getTime())
      const day = validTime ? date.toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'Unknown date'
      const clock = validTime ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''
      const search = [
        group.name, actor, author, info.action, info.kind, info.detail, payload.type, id, target,
        day, clock, held.has(id) ? 'held conflict' : '', group.devices.get(entry.device)?.label,
        value?.currency, value && decimal(value.amount, precision(value.currency)), ...terms ?? [],
      ].join(' ')
      return {
        ...info, id, seq, time, day, clock, author, value, search,
        groupId: group.id, groupName: group.name, held: held.has(id),
      }
    })
  }).sort((a, b) => b.time - a.time || b.seq - a.seq || b.id.localeCompare(a.id))
}
