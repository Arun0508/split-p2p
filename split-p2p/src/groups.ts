import { z } from 'zod'
import { check, deviceSchema, digest, id, random, seal, sign, signature, unseal, validateDevice, verify } from './crypto'
import type { Book, Control, Device, Entry, Identity, Money } from './model'
import { project, validateMoney } from './ledger'

const currency=z.string().regex(/^[A-Z]{3}$/)
const name=z.string().min(1).max(60).refine(s=>s.trim()===s)
const role=z.enum(['admin','member','viewer'])
const controlSchema=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('GroupCreated'),name,currency,seed:id,founder:deviceSchema}),
  z.strictObject({type:z.literal('GroupSettingsChanged'),name,currency}),
  z.strictObject({type:z.literal('MemberJoined'),member:deviceSchema,invitation:id,request:id}),
  z.strictObject({type:z.literal('MemberRemoved'),member:id}),
  z.strictObject({type:z.literal('RoleChanged'),member:id,role}),
  z.strictObject({type:z.literal('OwnershipTransferred'),member:id}),
  z.strictObject({type:z.literal('DeviceAdded'),device:deviceSchema}),
  z.strictObject({type:z.literal('DeviceRevoked'),sign:id}),
  z.strictObject({type:z.literal('InvitationRevoked'),invitation:id}),
  z.strictObject({type:z.literal('KeysRotated')})
])
const envelope=z.strictObject({
  v:z.literal(1),id,group:id,actor:id,device:id,time:z.int().positive(),seq:z.int().positive(),
  parents:z.array(id).max(2048),payload:z.looseObject({type:z.string()}),sig:signature,
  keys:z.record(id,z.string().max(512)).optional(),cut:z.array(id).max(2048).optional()
})
export type Role=z.infer<typeof role>
type State={
  name:string; currency:string; owner:string; roles:Map<string,Role>; devices:Map<string,Device>
  members:Map<string,Device>; revoked:Set<string>; invitations:Set<string>
}
export type Group=State & {
  id:string; entries:Entry[]; controls:Entry<Control>[]; epoch?:Entry<Control>
  book:Book; held:Entry[]; heads:string[]
}
export function admin(g:State, actor:string) {return g.roles.get(actor)==='admin'}
function empty():State {
  return {name:'',currency:'',owner:'',roles:new Map(),devices:new Map(),members:new Map(),revoked:new Set(),invitations:new Set()}
}
const isMoney=(p:Control|Money):p is Money=>['ExpenseCreated','ExpenseEdited','ExpenseVoided','SettlementRecorded','SettlementReversed'].includes(p.type)
const rotates=(p:Control|Money)=>['GroupCreated','MemberJoined','MemberRemoved','DeviceAdded','DeviceRevoked','KeysRotated'].includes(p.type)
const isRemoval=(p:Control|Money)=>p.type==='DeviceRevoked'||p.type==='MemberRemoved'
function allowed(s:State,actor:string,device:string,p:Control):boolean {
  if (p.type==='GroupCreated')return !s.owner && p.founder.id===actor && p.founder.sign===device
  if(s.devices.get(device)?.id!==actor)return false
  const privileged=admin(s,actor)
  switch(p.type) {
    case 'OwnershipTransferred':return s.owner===actor&&s.roles.has(p.member)
    case 'RoleChanged':return s.owner===actor&&p.member!==actor&&s.roles.has(p.member)
    case 'DeviceAdded':return p.device.id===actor&&!s.devices.has(p.device.sign)&&!s.revoked.has(p.device.sign)
    case 'DeviceRevoked':{
      const who=s.devices.get(p.sign)?.id
      return !!who && device!==p.sign && (actor===who||actor===s.owner) && [...s.devices.values()].some(d=>d.id===who&&d.sign!==p.sign)
    }
    case 'MemberRemoved':return privileged&&s.roles.has(p.member)&&p.member!==s.owner&& (s.owner===actor||!admin(s,p.member))
    case 'MemberJoined':return privileged&&!s.roles.has(p.member.id)&&!s.invitations.has(p.invitation)&&!s.revoked.has(p.member.sign)
    case 'KeysRotated':return true
    default:return privileged
  }
}
function apply(s:State,p:Control) {
  switch(p.type) {
    case 'GroupCreated':
      s.name=p.name;s.currency=p.currency;s.owner=p.founder.id
      s.roles.set(s.owner,'admin');s.members.set(s.owner,p.founder);s.devices.set(p.founder.sign,p.founder);break
    case 'MemberJoined':
      s.roles.set(p.member.id,'member');s.members.set(p.member.id,p.member);s.devices.set(p.member.sign,p.member);break
    case 'MemberRemoved':
      s.roles.delete(p.member)
      for(const [k,d] of s.devices)if(d.id===p.member)s.devices.delete(k)
      break
    case 'DeviceAdded':s.devices.set(p.device.sign,p.device);break
    case 'DeviceRevoked':s.revoked.add(p.sign);s.devices.delete(p.sign);break
    case 'GroupSettingsChanged':s.name=p.name;s.currency=p.currency;break
    case 'OwnershipTransferred':s.owner=p.member;s.roles.set(p.member,'admin');break
    case 'RoleChanged':s.roles.set(p.member,p.role);break
    case 'InvitationRevoked':s.invitations.add(p.invitation);break
  }
}
export function frontier(entries:Entry[]) {
  const refs=new Set(entries.flatMap(e=>e.parents))
  return entries.filter(e=>!refs.has(e.id)).map(e=>e.id).sort()
}
function ancestors(ids:string[], index:Map<string,Entry>) {
  const seen=new Set<string>(),todo=[...ids]
  while(todo.length){
    const k=todo.pop()!
    if(!seen.has(k)){seen.add(k);const e=index.get(k);if(e)todo.push(...e.parents)}
  }
  return seen
}
function state(controls:Entry<Control>[],index:Map<string,Entry>,held?:Entry[]) {
  const s=empty()
  for(const e of controls) {
    const p=e.payload
    const removed=controls.some(r=>{
      if(!isRemoval(r.payload))return false
      const affects=r.payload.type==='MemberRemoved'
        ? r.payload.member===e.actor || (p.type==='MemberJoined' && r.payload.member===p.member.id)
        : r.payload.type==='DeviceRevoked' && r.payload.sign===e.device
      return affects&&!ancestors(e.parents,index).has(r.id)&&!ancestors(r.parents,index).has(e.id)
    })
    if(removed||!allowed(s,e.actor,e.device,p)){held?.push(e);continue}
    apply(s,p)
  }
  return s
}
function parse(input:unknown):Entry {
  const e=envelope.parse(input)
  const {sig,id:key,...body}=e
  check(key===digest(['tandem/entry/1',body]),'Event digest mismatch')
  verify(['tandem/sign/1',key],sig,e.device)
  check(new Set(e.parents).size===e.parents.length,'Duplicate causal references')
  const p:unknown=e.payload
  if(['ExpenseCreated','ExpenseEdited','ExpenseVoided','SettlementRecorded','SettlementReversed'].includes(e.payload.type)){
    check(!e.keys&&!e.cut,'Unexpected financial fields')
    return {...e,payload:p as Money}
  }
  const payload=controlSchema.parse(p)
  if(payload.type==='GroupCreated')validateDevice(payload.founder)
  if(payload.type==='MemberJoined')validateDevice(payload.member)
  if(payload.type==='DeviceAdded')validateDevice(payload.device)
  check(rotates(payload)===!!e.keys&&isRemoval(payload)===!!e.cut,'Invalid membership envelope')
  return {...e,payload}
}
export function rebuild(group:string,raw:unknown[]):Group {
  const index=new Map<string,Entry>()
  for(const input of raw){
    const e=parse(input)
    check(e.group===group,'Unexpected group')
    index.set(e.id,e)
  }
  const entries=[...index.values()].sort((a,b)=>a.seq-b.seq||(a.id<b.id?-1:1))
  const controls:Entry<Control>[]=[],financial:Entry<Money>[]=[],held:Entry[]=[]
  const roots=entries.filter(e=>e.payload.type==='GroupCreated')
  check(roots.length===1&&group===digest(['tandem/group/1',roots[0].payload]),'Invalid group identity')
  for(const e of entries){
    const p=e.payload
    const parents=e.parents.map(k=>index.get(k))
    check((p.type==='GroupCreated')===(parents.length===0)&&parents.every(x=>x&&x.seq<e.seq)&&
      e.seq===1+Math.max(0,...parents.map(x=>x!.seq)),'Incomplete or invalid history')
    if(isMoney(p)){financial.push({...e,payload:p});continue}
    check(parents.every(x=>x&&!isMoney(x.payload)),'Unexpected group dependencies')
    const seen=ancestors(e.parents,index)
    const before=state(controls.filter(c=>seen.has(c.id)),index)
    check(allowed(before,e.actor,e.device,p),'Unauthorized group change')
    apply(before,p)
    if(e.keys)check(digest(Object.keys(e.keys).sort())===digest([...before.devices.keys()].sort()),'Incorrect key recipients')
    controls.push({...e,payload:p})
  }
  const roster=state(controls,index,held)
  const removals=controls.filter(c=>isRemoval(c.payload)&&!held.includes(c)).map(e=>({e,cut:ancestors(e.cut!,index)}))
  const accepted:Entry<Money>[]=[]
  const forks=new Set<string>()
  for(const e of financial){
    const seen=ancestors(e.parents,index)
    const s=state(controls.filter(c=>seen.has(c.id)),index)
    const p=e.payload
    check(s.devices.get(e.device)?.id===e.actor&&s.roles.get(e.actor)!=='viewer','Not authorized to write')
    validateMoney(p,[...s.roles.keys()])
    if('target'in p){
      const target=index.get(p.target)
      check(target&&seen.has(target.id)&&target.payload.type===(p.type==='SettlementReversed'?'SettlementRecorded':'ExpenseCreated'),'Invalid revision target')
      check(target.actor===e.actor||admin(s,e.actor),'Only the author or an admin may revise this entry')
    }
    const concurrentRemoval=removals.some(({e:r,cut})=>!seen.has(r.id)&&!cut.has(e.id)&&(
      (r.payload.type==='MemberRemoved'&&r.payload.member===e.actor)||(r.payload.type==='DeviceRevoked'&&r.payload.sign===e.device)))
    if(concurrentRemoval||('target'in p&&held.some(h=>h.id===p.target))||held.some(h=>seen.has(h.id)&&!isMoney(h.payload))){
      held.push(e);continue
    }
    const fork=e.device+':'+e.seq
    if(forks.has(fork)){held.push(e);continue}
    forks.add(fork)
    accepted.push(e)
  }
  const book=project(accepted)
  if(held.length)book.warnings.push(`${held.length} conflicting or revoked entries held for review in history.`)
  const epochs=controls.filter(c=>c.keys&&!held.includes(c))
  const latest=epochs.at(-1)
  const past=latest&&ancestors(latest.parents,index)
  const epoch=latest&&epochs.every(c=>c===latest||past?.has(c.id))&&digest(Object.keys(latest.keys!).sort())===digest([...roster.devices.keys()].sort())?latest:undefined
  return {...roster,entries,controls,held,epoch,book,id:group,heads:frontier(entries)}
}
export function issue(me:Identity,g:Group|undefined,payload:Money|Control):Entry {
  const {device:d}=me
  const group=g?.id??digest(['tandem/group/1',payload])
  const base=isMoney(payload)?g?.entries??[]:g?.controls??[]
  const parents=frontier(base)
  const seq=base.reduce((n,e)=>Math.max(n,e.seq+1),1)
  const body:Omit<Entry,'sig'|'id'>={v:1,group,actor:d.id,device:d.sign,time:Date.now(),seq,parents,payload}
  if(!isMoney(payload)){
    const s=g?{...g,devices:new Map(g.devices),roles:new Map(g.roles),members:new Map(g.members),revoked:new Set(g.revoked),invitations:new Set(g.invitations)}:empty()
    check(allowed(s,d.id,d.sign,payload),'You cannot make this change')
    apply(s,payload)
    if(isRemoval(payload))body.cut=g!.heads
    if(rotates(payload)){
      const key=random()
      body.keys=Object.fromEntries([...s.devices.values()].map(member=>[member.sign,seal({key,group},member.box)]))
    }
  }
  const hash=digest(['tandem/entry/1',body])
  return {...body,id:hash,sig:sign(['tandem/sign/1',hash],me.signSecret)}
}
export function groupKey(me:Identity,g:Group){
  const wrapped=g.epoch?.keys?.[me.device.sign]
  check(wrapped,'New group key required')
  const v=z.strictObject({key:id,group:id}).parse(unseal(wrapped,me))
  check(v.group===g.id,'Invalid group key')
  return v.key
}
