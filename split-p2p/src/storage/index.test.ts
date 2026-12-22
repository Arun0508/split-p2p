import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, expect, it, vi } from 'vitest'
import type { Entry } from '../model'
import { backup, create, exists, restore, unlock } from './index'

const password = '1234567890'
const meta = { secret: 'private signing material', outbox: ['pending'] }
function event(id: string): Entry {
  return {
    v: 1, id, group: 'private household', actor: 'Alex', device: 'phone', time: 1,
    parents: [], seq: 1, payload: { type: 'KeysRotated' }, sig: 'event signature',
  }
}

// A second connection inspects persisted bytes, not the unlocked JS objects.
const raw = new Dexie('tandem-vault')
raw.version(1).stores({ vault: '', events: 'id' })
const headers = raw.table<string, string>('vault')
const events = raw.table<{ id: string; data: { nonce: string; ciphertext: string } }, string>('events')
afterEach(async () => {
  vi.restoreAllMocks()
  await headers.clear()
  await events.clear()
})

it('persists only encrypted content and reloads events in append order after locking', async () => {
  expect(await exists()).toBe(false)
  const local = await create(password, meta, [event('z')])
  expect(await exists()).toBe(true)
  await expect(create(password, {}, [])).rejects.toThrow(/already exists/i)
  const initial = await events.get('z')
  const header = await headers.get('header')
  const next = { ...meta, outbox: ['one', 'two'] }
  await local.commit(next, [event('a'), event('n')])
  expect(await events.get('z')).toEqual(initial)
  expect(await headers.get('header')).not.toBe(header)
  const rows = await events.toArray()
  expect(new Set(rows.map(r => r.data.nonce)).size).toBe(3)
  const disk = JSON.stringify([await headers.toArray(), rows])
  for (const text of [password, meta.secret, 'outbox', 'private household', 'event signature']) {
    expect(disk).not.toContain(text)
  }
  local.lock()
  expect(local.entries).toEqual([])
  expect(local.meta).toBeUndefined()
  await expect(local.commit(meta, [])).rejects.toThrow(/locked/i)
  await expect(unlock('wrong password')).rejects.toThrow(/password/i)
  const reloaded = await unlock(password)
  expect(reloaded.meta).toEqual(next)
  expect(reloaded.entries).toEqual(['z', 'a', 'n'].map(event))
})

it('rejects duplicate IDs atomically, including partial bulk writes and initial creation', async () => {
  await expect(create(password, meta, [event('a'), event('a')])).rejects.toThrow(/duplicate/i)
  expect(await exists()).toBe(false)
  const local = await create(password, meta, [event('a')])
  await expect(local.commit({}, [event('b'), event('a')])).rejects.toThrow(/duplicate/i)
  expect(local.entries).toEqual([event('a')])
  expect(local.meta).toEqual(meta)
  expect(await events.get('b')).toBeUndefined()
  await local.commit(null, [event('b')])
  expect((await unlock(password)).entries).toEqual([event('a'), event('b')])
})

it('reports quota exhaustion at the header write and rolls back the preceding event append', async () => {
  const local = await create(password, meta, [])
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  await expect(local.commit({}, [event('a')])).rejects.toThrow(/quota/i)
  expect(local.meta).toEqual(meta)
  expect(local.entries).toEqual([])
  const reloaded = await unlock(password)
  expect(reloaded.meta).toEqual(meta)
  expect(reloaded.entries).toEqual([])
})

it('lets only one tab win a race, even with identical metadata-only commits', async () => {
  const first = await create(password, meta, [])
  const second = await unlock(password)
  const results = await Promise.allSettled([first.commit(meta, []), second.commit(meta, [])])
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const stale = results[0].status === 'rejected' ? first : second
  await expect(stale.commit({}, [event('lost')])).rejects.toThrow(/stale/i)
  expect(stale.entries).toEqual([])
  expect(await events.count()).toBe(0)
})

it('rejects swapped event ciphertexts, truncation, and an orphaned event log', async () => {
  const local = await create(password, meta, [event('a'), event('b')])
  const [a, b] = await events.toArray()
  await events.bulkPut([{ id: a.id, data: b.data }, { id: b.id, data: a.data }])
  await expect(unlock(password)).rejects.toThrow(/corrupt/i)
  await events.put(a)
  await events.delete(b.id)
  await expect(unlock(password)).rejects.toThrow(/corrupt/i)
  await expect(local.commit({}, [])).rejects.toThrow(/corrupt/i)
  await headers.clear()
  await expect(exists()).rejects.toThrow(/corrupt/i)
  await expect(create(password, {}, [])).rejects.toThrow(/corrupt/i)
  expect(await events.get('a')).toEqual(a)
})

it('refuses a damaged or unsupported header without treating the vault as empty', async () => {
  await create(password, meta, [])
  const head = JSON.parse((await headers.get('header'))!)
  await headers.put(JSON.stringify({ ...head, data: head.wrapped }), 'header')
  await expect(unlock(password)).rejects.toThrow(/corrupt/i)
  await headers.put(JSON.stringify({ ...head, version: 2 }), 'header')
  await expect(exists()).rejects.toThrow(/unsupported/i)
  await expect(unlock(password)).rejects.toThrow(/unsupported/i)
})

it('restores randomized, authenticated backups independently of local storage', async () => {
  const data = { meta, list: [event('one'), '旅行 🛶'] }
  const file = await backup(password, data)
  const parsed = JSON.parse(file)
  expect(file).not.toContain(meta.secret)
  expect(JSON.parse(await backup(password, data)).salt).not.toBe(parsed.salt)
  expect(await restore(password, file)).toEqual(data)
  await expect(restore('wrong password', file)).rejects.toThrow(/password/i)
  await expect(restore(password, '{')).rejects.toThrow(/corrupt/i)
  await expect(restore(password, JSON.stringify({ ...parsed, version: 2 }))).rejects.toThrow(/unsupported/i)
  const text: string = parsed.data.ciphertext
  parsed.data.ciphertext = (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
  await expect(restore(password, JSON.stringify(parsed))).rejects.toThrow(/corrupt/i)
  expect(await exists()).toBe(false)

  await create(password, meta, [])
  const relabeled = { ...JSON.parse((await headers.get('header'))!), format: 'backup' }
  await expect(restore(password, JSON.stringify(relabeled))).rejects.toThrow(/corrupt/i)
})

it('enforces the password minimum before writing or importing', async () => {
  const short = '123456789'
  await expect(create(short, meta, [])).rejects.toThrow(/10 characters/)
  await expect(backup(short, meta)).rejects.toThrow(/10 characters/)
  await expect(unlock(short)).rejects.toThrow(/10 characters/)
  await expect(restore(short, '')).rejects.toThrow(/10 characters/)
  expect(await exists()).toBe(false)
})
