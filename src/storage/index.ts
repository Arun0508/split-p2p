import Dexie, { type BulkError } from 'dexie'
import sodium from 'libsodium-wrappers-sumo'
import { z } from 'zod'
import type { Entry } from '../model'
import { box, generate, open, parseEnvelope, ready, seal, unwrap, type Cipher } from './crypto'

export interface Vault {
  meta: unknown
  entries: Entry[]
  commit(meta: unknown, added: Entry[]): Promise<void>
  lock(): void
}

const row = z.strictObject({ id: z.string().min(1), data: box })
const db = new Dexie('tandem-vault', { chromeTransactionDurability: 'strict' })
db.version(1).stores({ vault: '', events: 'id' })
const vault = db.table<string, string>('vault')
const events = db.table<z.infer<typeof row>, string>('events')

class StorageError extends Error {}

function hasError(error: unknown, name: string): boolean {
  if (!error || typeof error !== 'object') return false
  const { name: kind, inner, failures } = error as Partial<BulkError>
  return kind === name || hasError(inner, name) ||
    (Array.isArray(failures) && failures.some(failure => hasError(failure, name)))
}

async function transaction<T>(mode: 'r' | 'rw', work: () => Promise<T>): Promise<T> {
  try {
    return await db.transaction(mode, vault, events, work)
  } catch (error) {
    if (error instanceof StorageError) throw error
    if (hasError(error, 'QuotaExceededError')) {
      throw new Error('Local storage quota exceeded. Free up space and try again.')
    }
    if (hasError(error, 'ConstraintError')) {
      throw new Error('Duplicate event ID. Existing events cannot be changed.')
    }
    throw new Error('Local vault storage is unavailable or corrupt.', { cause: error })
  }
}

function corrupt(): never {
  throw new StorageError('Corrupt vault: missing or inconsistent records.')
}

// An orphaned event log or malformed header is not an empty vault.
async function readHead() {
  const head = await vault.get('header')
  const count = await events.count()
  if (await vault.count() !== (head === undefined ? 0 : 1)) corrupt()
  if (head === undefined ? count !== 0 : typeof head !== 'string') corrupt()
  return { head, count }
}

export async function exists(): Promise<boolean> {
  const { head } = await transaction('r', readHead)
  if (head === undefined) return false
  parseEnvelope(head, 'vault')
  return true
}

class LocalVault implements Vault {
  meta: unknown
  entries: Entry[]
  #cipher?: Cipher
  #head?: string
  #count: number

  constructor(cipher: Cipher, head?: string, meta?: unknown, entries: Entry[] = []) {
    this.#cipher = cipher
    this.#head = head
    this.#count = entries.length
    this.meta = meta
    this.entries = entries
  }

  async commit(meta: unknown, added: Entry[]): Promise<void> {
    const cipher = this.#cipher
    if (!cipher) throw new Error('Vault is locked.')
    const previous = this.#head
    const start = this.#count
    const nextMeta = structuredClone(meta)
    const batch = structuredClone(added)
    const rows = batch.map((entry, i) => {
      if (typeof entry.id !== 'string' || !entry.id) throw new Error('Missing event ID.')
      return { id: entry.id, data: seal(cipher, { index: start + i, entry }, ['entry', entry.id]) }
    })
    const count = start + batch.length
    const data = seal(cipher, nextMeta, ['metadata', count])
    const next = JSON.stringify({ ...cipher.header, data })

    // The freshly randomized encrypted header doubles as the compare-and-swap
    // token, including on metadata-only writes. Never catch bulkAdd inside the tx.
    await transaction('rw', async () => {
      const current = await readHead()
      if (!this.#cipher) throw new StorageError('Vault is locked.')
      if (current.head !== previous) {
        if (previous === undefined) throw new StorageError('A local vault already exists.')
        throw new StorageError('Stale vault: storage changed in another tab. Lock and unlock again.')
      }
      if (current.count !== start) corrupt()
      if (rows.length) await events.bulkAdd(rows)
      await vault.put(next, 'header')
    })

    if (!this.#cipher) return
    this.#head = next
    this.#count = count
    this.meta = nextMeta
    this.entries = this.entries.concat(batch)
  }

  lock(): void {
    if (this.#cipher) sodium.memzero(this.#cipher.key)
    this.#cipher = undefined
    this.#head = undefined
    this.meta = undefined
    this.entries = []
  }
}

export async function create(password: string, meta: unknown, entries: Entry[]): Promise<Vault> {
  await ready(password)
  const local = new LocalVault(generate(password, 'vault'))
  try {
    await local.commit(meta, entries)
    return local
  } catch (error) {
    local.lock()
    throw error
  }
}

export async function unlock(password: string): Promise<Vault> {
  await ready(password)
  const { head, rows } = await transaction('r', async () => {
    const { head } = await readHead()
    if (head === undefined) throw new StorageError('No local vault exists.')
    return { head, rows: await events.toArray() }
  })
  const { data, ...header } = parseEnvelope(head, 'vault')
  const cipher = unwrap(password, header)
  try {
    // Authenticate the log length and each position without exposing append order.
    const meta = open(cipher, data, ['metadata', rows.length])
    const entries = new Array<Entry>(rows.length)
    for (const record of rows) {
      if (!row.safeParse(record).success) corrupt()
      const decoded = open(cipher, record.data, ['entry', record.id]) as { index: number; entry: Entry }
      const { index, entry } = decoded
      if (!Number.isSafeInteger(index) || index < 0 || index >= rows.length ||
          entries[index] || entry?.id !== record.id) corrupt()
      entries[index] = entry
    }
    return new LocalVault(cipher, head, meta, entries)
  } catch (error) {
    sodium.memzero(cipher.key)
    throw error
  }
}

export async function backup(password: string, data: unknown): Promise<string> {
  await ready(password)
  const cipher = generate(password, 'backup')
  try {
    return JSON.stringify({ ...cipher.header, data: seal(cipher, data, ['backup']) })
  } finally {
    sodium.memzero(cipher.key)
  }
}

export async function restore(password: string, file: string): Promise<unknown> {
  await ready(password)
  const { data, ...header } = parseEnvelope(file, 'backup')
  const cipher = unwrap(password, header)
  try {
    return open(cipher, data, ['backup'])
  } finally {
    sodium.memzero(cipher.key)
  }
}
