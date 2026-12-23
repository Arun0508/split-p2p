import {z} from 'zod'
import {check,dec,digest,enc,id,identity,random,validateIdentity} from './crypto'
import {admin,issue,rebuild, type Group} from './groups'
import {backup,create,restore,type Vault} from './storage'
import type {Device,Entry,Identity} from './model'

const linkSchema=z.strictObject({v:z.literal(1),group:id,secret:id,sign:id,box:id,expires:z.int().positive()})
const ticketSchema=linkSchema.extend({pass:z.string().min(22),limit:z.int().min(1).max(50),approval:z.boolean(),used:z.array(id)})
export type Ticket=z.infer<typeof ticketSchema>
export type Link=z.infer<typeof linkSchema>
type Metadata={me:Identity;tickets:Ticket[];acks:Record<string,{time:number;hash:string}>}
export const message=(error:unknown)=>error instanceof z.ZodError?'Invalid or unsupported data.':error instanceof Error?error.message:'Unable to complete this operation.'
// The passphrase rides after a '.', which never appears in base64url, so one
// link or QR code is enough to join. Older links without it still parse.
export function invitationUrl(t:Ticket) {
  const {v,group,secret,sign,box,expires}=t
  return location.origin+location.pathname+'#join='+enc(new TextEncoder().encode(JSON.stringify({v,group,secret,sign,box,expires})))+'.'+t.pass
}
export function parseLink(text:string) {
  const [token,pass='']=(text.split('#join=')[1]??'').trim().split('.')
  check(token&&token.length<2000&&pass.length<=100,'Paste the complete invitation link')
  const link=linkSchema.parse(JSON.parse(new TextDecoder().decode(dec(token))))
  check(link.expires>Date.now(),'This invitation has expired')
  return {link,pass}
}
export function usable(t:Ticket|undefined,g:Group,who:string) {
  check(t&&t.group===g.id&&!g.invitations.has(digest(t.secret))&&t.expires>Date.now()&&t.used.length<t.limit&&
    t.sign===who&&admin(g,g.devices.get(who)?.id??''),'This invitation is unavailable, expired or fully used.')
  return t
}
export const fingerprint=(g:Group)=>digest(g.entries.map(e=>e.id))
function byGroup(entries:Entry[]) {
  const lists=new Map<string,Entry[]>()
  for(const e of entries){const list=lists.get(e.group)??[];list.push(e);lists.set(e.group,list)}
  return new Map([...lists].map(([key,items])=>[key,rebuild(key,items)]))
}
export async function start(me:Identity,password:string,entries:Entry[]=[]){
  const meta:Metadata={me,tickets:[],acks:{}}
  return new Wallet(await create(password,meta,entries))
}
export async function recover(file:string,filePassword:string,label:string,password:string){
  const data=z.strictObject({v:z.literal(1),identity:z.unknown(),entries:z.array(z.unknown())}).parse(await restore(filePassword,file))
  const old=validateIdentity(data.identity)
  const me=identity(old.device.name,old.device.avatar,label,old.rootSecret)
  const groups=byGroup(data.entries as Entry[])
  const entries:Entry[]=[]
  for(const g of groups.values()){
    check(g.members.has(me.device.id),'Backup contains an unrelated group')
    if(g.devices.has(old.device.sign)){
      const grant=issue(old,g,{type:'DeviceAdded',device:me.device})
      entries.push(...rebuild(g.id,[...g.entries,grant]).entries)
    } else entries.push(...g.entries)
  }
  return start(me,password,entries)
}
export class Wallet {
  vault:Vault
  meta:Metadata
  groups:Map<string,Group>
  changed=()=>{}
  active=true
  pending=Promise.resolve()
  constructor(vault:Vault){
    this.vault=vault
    const m=z.strictObject({me:z.unknown(),tickets:z.array(ticketSchema),acks:z.record(z.string(),z.strictObject({time:z.int(),hash:id}))}).parse(vault.meta)
    this.meta={...m,me:validateIdentity(m.me)}
    this.groups=byGroup(vault.entries)
  }
  get me(){return this.meta.me}
  get device(){return this.me.device}
  group(key:string) {
    const group=this.groups.get(key)
    check(group,'Unknown group')
    return group
  }
  lock(){this.active=false;this.vault.lock()}
  async save(password:string,identityOnly:boolean){
    return backup(password,{v:1,identity:this.me,entries:identityOnly?[]:this.vault.entries})
  }
  private update<T>(fn:(meta:Metadata)=>{value:T;added?:Entry[]},livePeer?:string) {
    const task=this.pending.then(async()=>{
      check(this.active,'Locked')
      const draft=structuredClone(this.meta)
      const {value,added=[]}=fn(draft)
      const groups=new Map(this.groups)
      const fresh:Entry[]=[]
      for(const key of new Set(added.map(e=>e.group))){
        const before=groups.get(key)?.entries??[]
        const known=new Set(before.map(e=>e.id))
        const g=rebuild(key,[...before,...added.filter(e=>e.group===key)])
        const appended=g.entries.filter(e=>!known.has(e.id))
        // Only one side of a live merge proposes a descendant of BOTH forks.
        // The other persists the roster and waits; neither can send money
        // until a signed key covers the entire membership history.
        if(appended.length&&!g.epoch&&g.devices.has(this.device.sign)&&(!livePeer||this.device.sign<livePeer)){
          const rotate=issue(this.me,g,{type:'KeysRotated'})
          groups.set(key,rebuild(key,[...g.entries,rotate]))
          appended.push(rotate)
        }else groups.set(key,g)
        fresh.push(...appended)
      }
      if(fresh.length||digest(this.meta)!==digest(draft)){
        await this.vault.commit(draft,fresh)
        check(this.active,'Locked')
        this.groups=groups;this.meta=draft;this.changed()
      }
      return value
    })
    this.pending=task.then(()=>{},()=>{}) // release the queue; callers receive the original rejection
    return task
  }
  write(key:string,payload:Entry['payload']){
    return this.update(()=>{
      const g=key?this.group(key):undefined
      const entry=issue(this.me,g,payload)
      return {value:entry.group,added:[entry]}
    })
  }
  merge(key:string,events:unknown[],sender:string,live=false){
    return this.update(()=>{
      const before=this.groups.get(key)
      const g=rebuild(key,[...before?.entries??[],...events])
      check(g.devices.has(sender),'Peer no longer authorized')
      check(g.devices.has(this.device.sign)||before?.devices.has(this.device.sign),'This device is not a member')
      return {value:g.id,added:g.entries}
    },live?sender:undefined)
  }
  invite(group:string,days:number,limit:number,approval:boolean){
    return this.update(meta=>{
      check(admin(this.group(group),this.device.id)&&this.group(group).devices.has(this.device.sign),'Only active administrators can invite')
      const ticket=ticketSchema.parse({v:1,group,secret:random(),pass:random(18),approval,limit,used:[],sign:this.device.sign,box:this.device.box,expires:Date.now()+days*86400000})
      meta.tickets.push(ticket)
      return {value:ticket}
    })
  }
  admit(key:string,secret:string,pass:string,dev:Device){
    return this.update(meta=>{
      const g=this.group(key)
      const t=usable(meta.tickets.find(t=>t.secret===secret),g,this.device.sign)
      check(t.pass===pass,'Incorrect invitation passphrase')
      const request=digest([secret,dev.sign])
      check(!t.used.includes(request),'Already redeemed')
      t.used.push(request)
      const e=issue(this.me,g,{type:'MemberJoined',member:dev,invitation:digest(t.secret),request})
      return {value:e.id,added:[e]}
    })
  }
  ack(group:string,peer:string,hash:string){
    return this.update(meta=>{
      check(fingerprint(this.group(group))===hash,'Ledger changed while confirming; sync again.')
      meta.acks[group+peer]={time:Date.now(),hash}
      return {value:true}
    })
  }
}
