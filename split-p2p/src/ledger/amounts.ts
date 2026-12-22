import type { Parts, Split } from '../model'

// Pin precision rather than relying on the device's version of ICU for replay.
const zero = 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' ')
const three = 'BHD IQD JOD KWD LYD OMR TND'.split(' ')
const four = ['CLF', 'UYW']
const two = `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BOV BRL BSD BTN BWP BYN BZD
  CAD CDF CHE CHF CHW CNY COP COU CRC CUC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS
  GIP GMD GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL
  MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK
  PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS
  TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST XCD XCG XDR XSU YER ZAR ZMW ZWG ZWL`.split(/\s+/)
export const currencies = [...zero, ...two, ...three, ...four].sort()

export function precision(code: string) {
  if (zero.includes(code)) return 0
  if (three.includes(code)) return 3
  return four.includes(code) ? 4 : 2
}

export function integer(value: bigint, label: string) {
  const n = Number(value)
  if (!Number.isSafeInteger(n)) throw new Error(`${label} is too large.`)
  return n
}

export function parseUnits(input: string, digits: number, label: string) {
  const text = input.trim()
  if (!/^(?:\d+([.,]\d*)?|[.,]\d+)$/.test(text) || text.length > 32)
    throw new Error(`${label}: enter a non-negative number without grouping separators.`)
  const [whole, fraction = ''] = text.split(/[.,]/)
  if (fraction.length > digits)
    throw new Error(`${label}: ${digits ? `use at most ${digits} decimal places` : 'use whole numbers only'}.`)
  return integer(BigInt(whole + fraction.padEnd(digits, '0')), label)
}

export function decimal(value: number, digits: number) {
  if (!Number.isSafeInteger(value)) throw new Error('Expected integer minor units.')
  const text = Math.abs(value).toString().padStart(digits + 1, '0')
  const sign = value < 0 ? '-' : ''
  return sign + (digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text)
}

const formats = new Map<string, Intl.NumberFormat>()
export function money(value: number, currency: string): string {
  const digits = precision(currency)
  let format = formats.get(currency)
  if (!format) {
    format = new Intl.NumberFormat(undefined, {
      style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
    })
    formats.set(currency, format)
  }
  // Decimal strings keep the final minor unit intact even near MAX_SAFE_INTEGER.
  const render = format.format as (input: number | string) => string
  return render(decimal(value, digits))
}

export function total(parts: Parts) {
  return Object.values(parts).reduce((sum, n) => sum + BigInt(n), 0n)
}

export function byId(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

// Largest remainder, with user ID (not object order, display name or locale) breaking ties.
export function allocate(amount: number, split: Split, weights: Parts): Parts {
  const rows = Object.entries(weights)
  if (!rows.length) throw new Error('Choose at least one person to split with.')
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Amount must be positive integer minor units.')
  for (const [, n] of rows) {
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Split weights must be non-negative integers.')
    if (split === 'equal' && n !== 1) throw new Error('Equal split weights must all be 1.')
    if (split === 'shares' && !n) throw new Error('Shares must be positive whole numbers.')
  }
  const sum = total(weights)
  if (split === 'exact' && sum !== BigInt(amount)) throw new Error('Exact amounts must add up to the expense.')
  if (split === 'percent' && sum !== 10000n) throw new Error('Percentages must add up to 100% (10000 basis points).')
  let remaining = amount
  const shares = rows.map(([id, n]) => {
    const numerator = BigInt(amount) * BigInt(n)
    const base = Number(numerator / sum)
    remaining -= base
    return { id, base, remainder: numerator % sum }
  })
  shares.sort((a, b) => a.remainder === b.remainder
    ? byId(a.id, b.id) : a.remainder > b.remainder ? -1 : 1)
  return Object.fromEntries(shares.map(({ id, base }, i) => [id, base + (i < remaining ? 1 : 0)]))
}
