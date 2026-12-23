import {beforeAll,expect,it} from 'vitest'
import {identity,random,ready} from './crypto'
import {groupKey,issue,rebuild,type Group} from './groups'
import type {Entry,Identity,Money} from './model'
import {exportBundle,importBundle,readRequest,requestFile} from './sync'
import {Wallet} from './wallet'
import type {Vault} from './storage'

beforeAll(async()=>{await ready})
function local(me:Identity,entries:Entry[]=[]){
  const vault:Vault={meta:{me,tickets:[],acks:{}},entries,async commit(meta,added){this.meta=meta;this.entries=[...this.entries,...added]},lock(){}}
  return new Wallet(vault)
}
function setup(){
  const a=identity('Ada','A','iPhone'),b=identity('Bo','B','Chrome'),c=identity('Cy','C','Tablet')
  const first=issue(a,undefined,{type:'GroupCreated',name:'Trip',currency:'USD',seed:random(),founder:a.device})
  const group=rebuild(first.group,[first])
  const pair=append(group,issue(a,group,join(b)))
  const all=append(pair,issue(a,pair,join(c)))
  return {a,b,c,first,group,pair,all}
}
function join(who:Identity){
  return {type:'MemberJoined' as const,member:who.device,invitation:random(),request:random()}
}
function append(g:Group,...entries:Entry[]){return rebuild(g.id,[...g.entries,...entries])}
function settlement(b:Identity,c:Identity,amount=200):Money {
  return {type:'SettlementRecorded',payment:{from:b.device.id,to:c.device.id,currency:'USD',date:'2026-08-10',amount}}
}
it('replays shuffled concurrent settlements once per signed event and rejects malformed history',()=>{
  const {all,b,c}=setup()
  const x=issue(b,all,settlement(b,c)),y=issue(c,all,settlement(b,c,300))
  const merged=rebuild(all.id,[x,y,...all.entries,x].reverse())
  expect(merged.book.payments).toHaveLength(2)
  expect(merged.book.balances.USD[b.device.id]).toBe(500)
  expect(()=>append(all,{...x,time:x.time+1})).toThrow()
  expect(()=>append(all,{...x,sig:y.sig})).toThrow()
  expect(()=>append(all,issue(c,all,settlement(c,b,-1)))).toThrow()
  expect(()=>rebuild(all.id,[x])).toThrow()
})
it('keeps historical settlements, quarantines writes racing removal and excludes old keys',()=>{
  const {a,b,c,all}=setup()
  const historical=append(all,issue(b,all,settlement(b,c)))
  const old=groupKey(b,historical)
  const concurrent=issue(b,historical,settlement(b,c))
  const remove=issue(a,historical,{type:'MemberRemoved',member:b.device.id})
  const after=append(historical,remove,concurrent)
  expect(after.held.map(e=>e.id)).toContain(concurrent.id)
  expect(after.book.payments).toHaveLength(1)
  expect(groupKey(c,after)).not.toBe(old)
  expect(()=>groupKey(b,after)).toThrow()
  expect(()=>append(after,issue(b,after,settlement(b,c)))).toThrow()
  expect(()=>exportBundle(local(a,after.entries),historical,b.device)).toThrow()
})
it('enforces admin and read-only permissions, transfer, linked phone and device revocation',()=>{
  const {a,b,c,all}=setup()
  expect(()=>issue(b,all,{type:'MemberRemoved',member:a.device.id})).toThrow()
  const limited=append(all,issue(a,all,{type:'RoleChanged',member:c.device.id,role:'viewer'}))
  expect(()=>append(limited,issue(c,limited,settlement(c,b)))).toThrow()
  const owner=append(limited,issue(a,limited,{type:'OwnershipTransferred',member:b.device.id}))
  expect(owner.owner).toBe(b.device.id)
  const newDevice=identity('Ada','A','New phone',a.rootSecret)
  const linked=append(owner,issue(a,owner,{type:'DeviceAdded',device:newDevice.device}))
  expect(groupKey(a,linked)).toBe(groupKey(newDevice,linked))
  const after=append(linked,issue(newDevice,linked,{type:'DeviceRevoked',sign:a.device.sign}))
  expect(()=>groupKey(a,after)).toThrow()
  expect(()=>issue(a,after,join(c))).toThrow()
})
it('atomically bounds simultaneous admissions and rejects wrong proofs and revoked invitations',async()=>{
  const {a,b,c,group}=setup(),w=local(a,group.entries)
  const t=await w.invite(group.id,1,1,true)
  await expect(w.admit(group.id,t.secret,'wrong',b.device)).rejects.toThrow()
  const results=await Promise.allSettled([b,c].map(person=>w.admit(group.id,t.secret,t.pass,person.device)))
  expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1)
  expect(w.group(group.id).roles.size).toBe(2)
  const next=await w.invite(group.id,1,1,false)
  const {digest}=await import('./crypto')
  await w.write(group.id,{type:'InvitationRevoked',invitation:digest(next.secret)})
  await expect(w.admit(group.id,next.secret,next.pass,c.device)).rejects.toThrow()
})
it('forwards updates through a third member to the returning admin, without trusting file totals',async()=>{
  const {a,b,c,all}=setup(),A=local(a,all.entries),B=local(b,all.entries),C=local(c,all.entries)
  await B.write(all.id,settlement(b,c))
  const first=exportBundle(B,B.group(all.id),c.device)
  await expect(importBundle(A,first)).rejects.toThrow()
  await importBundle(C,first)
  await importBundle(C,first)
  const relay=exportBundle(C,C.group(all.id),a.device)
  await importBundle(A,relay)
  expect(A.group(all.id).book).toEqual(B.group(all.id).book)
  expect(A.group(all.id).book.payments).toHaveLength(1)
  await expect(importBundle(A,relay.slice(0,-4))).rejects.toThrow()
})
it('joins using two encrypted files without simultaneous connectivity',async()=>{
  const {group,a,b,c}=setup(),A=local(a,group.entries),B=local(b),C=local(c)
  const t=await A.invite(group.id,1,1,true)
  const {v,group:key,secret,sign,box,expires}=t
  const link={v,group:key,secret,sign,box,expires}
  const request=requestFile(B,link,t.pass)
  expect(()=>readRequest(A,t,requestFile(B,link,'wrong'))).toThrow()
  const guest=readRequest(A,t,request)
  await A.admit(key,secret,t.pass,guest)
  expect(()=>readRequest(A,t,request)).toThrow()
  const file=exportBundle(A,A.group(key),guest)
  await expect(importBundle(C,file,link)).rejects.toThrow()
  await expect(importBundle(B,file,{...link,secret:random()})).rejects.toThrow()
  await importBundle(B,file,link)
  expect(B.group(key).roles.size).toBe(2)
})
it('elects one live peer to issue a fresh common descendant after concurrent rotations',async()=>{
  const {all,a,b}=setup(),A=local(a,all.entries),B=local(b,all.entries)
  const id=all.id
  await Promise.all([A.write(id,{type:'KeysRotated'}),B.write(id,{type:'KeysRotated'})])
  const left=A.group(id).controls,right=B.group(id).controls
  expect(rebuild(id,[...left,...right]).epoch).toBeUndefined()
  await Promise.all([A.merge(id,right,b.device.sign,true),B.merge(id,left,a.device.sign,true)])
  const winner=A.group(id).epoch?A:B,other=winner===A?B:A
  expect(other.group(id).epoch).toBeUndefined()
  await other.merge(id,winner.group(id).controls,winner.device.sign,true)
  expect(groupKey(a,A.group(id))).toBe(groupKey(b,B.group(id)))
  expect(A.group(id).epoch?.parents).toHaveLength(2)
})
