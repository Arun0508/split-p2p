import type { Parts, Split } from '../model'
import { allocate, decimal, integer, money, parseUnits, total } from './amounts'

export type Inputs = Record<string, string>

export function formatInputs(parts: Parts, digits: number): Inputs {
  return Object.fromEntries(Object.entries(parts).map(([id, n]) => [id, decimal(n, digits)]))
}

export function scaleOf(split: Split, digits: number) {
  return split === 'exact' ? digits : split === 'percent' ? 2 : 0
}

export function evenInputs(split: Split, ids: string[], amount: number, digits: number) {
  const equal = Object.fromEntries(ids.map(id => [id, 1]))
  const target = split === 'exact' ? amount : split === 'percent' ? 10000 : 0
  const parts = target && ids.length ? allocate(target, 'equal', equal) : equal
  return split === 'exact' && !target ? {} : formatInputs(parts, scaleOf(split, digits))
}

export function parseAmount(input: string, digits: number) {
  const amount = parseUnits(input, digits, 'Amount')
  if (!amount) throw new Error('Enter an amount greater than zero.')
  return amount
}

function checkTotal(parts: Parts, expected: number, currency: string, label: string) {
  const difference = integer(BigInt(expected) - total(parts), label)
  if (!difference) return
  const n = Math.abs(difference)
  const value = currency === '%' ? `${decimal(n, 2)}%` : money(n, currency)
  throw new Error(`${label}: ${value} ${difference > 0 ? 'left to assign' : 'over the total'}.`)
}

export function parsePaid(payer: string, inputs: Inputs, amount: number, digits: number, currency: string) {
  if (payer) return { [payer]: amount }
  const paid: Parts = Object.fromEntries(Object.entries(inputs)
    .map(([id, input]) => [id, parseUnits(input || '0', digits, 'Paid amount')])
    .filter(([, n]) => n))
  checkTotal(paid, amount, currency, 'Paid amounts')
  return paid
}

export function parseSplit(split: Split, ids: string[], inputs: Inputs, amount: number, digits: number, currency: string) {
  if (!ids.length) throw new Error('Choose at least one person to split with.')
  const label = { equal: '', exact: 'Exact amounts', percent: 'Percentages', shares: 'Shares' }[split]
  const weights = Object.fromEntries(ids.map(id => [id, split === 'equal' ? 1 :
    parseUnits(inputs[id] ?? '', scaleOf(split, digits), label)]))
  if (split === 'percent') checkTotal(weights, 10000, '%', label)
  if (split === 'exact') checkTotal(weights, amount, currency, label)
  return { weights, owed: allocate(amount, split, weights) }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Could not save. Try again.'
}

export function preview<T>(calculate: () => T) {
  try {
    return { value: calculate(), error: '' }
  } catch (error) {
    return { value: undefined, error: message(error) }
  }
}
