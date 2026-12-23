import { z } from 'zod'
import { check, decrypt, deviceSchema, digest, encrypt, id, random, seal, sign, signature, unseal, validateDevice, verify } from './crypto'
import { groupKey, rebuild, type Group } from './groups'
import type { Device, Entry } from './model'
import { PeerLink } from './peer'
import { fingerprint, message, usable, type Link, type Ticket, type Wallet } from './wallet'

export type Target={group:string;ticket?:string;join?:Link;pass?:string}
const hello=z.strictObject({hello:id,device:z.unknown()})
const signed=z.strictObject({body:z.unknown(),sig:signature})
const frame=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('request'),secret:id,pass:z.string().max(100)}),
  z.strictObject({type:z.literal('auth')}),
  z.strictObject({type:z.literal('inventory'),controls:z.array(z.unknown()),known:z.array(id),epoch:id}),
  z.strictObject({type:z.literal('batch'),epoch:id,data:z.unknown()}),
  z.strictObject({type:z.literal('stored'),hash:id}),
  z.strictObject({type:z.literal('deny')})
])
const wire=z.strictObject({v:z.literal(1),group:id,from:id,to:id,nonce:id,seq:z.int().positive(),data:frame})
const bundle=z.strictObject({v:z.literal(1),group:id,from:id,to:id,controls:z.array(z.unknown()),epoch:id,data:z.unknown()})
const enrollment=z.strictObject({type:z.literal('enroll'),link:z.strictObject({v:z.literal(1),group:id,secret:id,sign:id,box:id,expires:z.int()}),pass:z.string().max(100),device:deviceSchema})
function encode(wallet:Wallet,peer:Pick<Device,'box'>,body:unknown) {
  return seal({body,sig:sign(['tandem/packet/1',body],wallet.me.signSecret)},peer.box)
}
function decode(wallet:Wallet,text:string,from?:string) {
  const {body,sig}=signed.parse(unseal(text,wallet.me))
  verify(['tandem/packet/1',body],sig,from??bundle.parse(body).from)
  return body
}
function authorized(g:Group,me:string,peer:Device){
  check(g.devices.has(me)&&g.devices.get(peer.sign)?.box===peer.box&&g.epoch,'Device not authorized or waiting for new keys')
}
export function exportBundle(wallet:Wallet,g:Group,peer:Device){
  const current=wallet.group(g.id)
  authorized(current,wallet.device.sign,peer)
  const epoch=current.epoch!.id
  return encode(wallet,peer,{v:1,group:g.id,from:wallet.device.sign,to:peer.sign,epoch,controls:current.controls,
    data:encrypt(current.entries,groupKey(wallet.me,current),epoch)})
}
export function requestFile(wallet:Wallet,link:Link,pass:string){
  check(link.expires>Date.now()&&pass.length>0,'Provide a current invitation and passphrase.')
  return encode(wallet,link,{type:'enroll',link,pass,device:wallet.device})
}
export function readRequest(wallet:Wallet,ticket:Ticket,text:string){
  check(text.length<=8192,'Invalid request size')
  const {body,sig}=signed.parse(unseal(text.trim(),wallet.me))
  const {device,link,pass}=enrollment.parse(body)
  validateDevice(device)
  verify(['tandem/packet/1',body],sig,device.sign)
  const g=wallet.group(ticket.group)
  const current=usable(wallet.meta.tickets.find(t=>t.secret===ticket.secret),g,wallet.device.sign)
  check(link.secret===current.secret&&link.group===g.id&&link.sign===current.sign&&link.box===current.box&&pass===current.pass,'Invalid invitation proof')
  return device
}
function admission(g:Group,device:string,issuer:string,link?:Link){
  check(link&&link.group===g.id&&link.sign===issuer&&g.devices.get(issuer)?.box===link.box&&
    g.controls.some(c=>c.device===issuer&&c.payload.type==='MemberJoined'&&c.payload.member.sign===device&&c.payload.invitation===digest(link.secret)),'No signed admission')
}
export async function importBundle(wallet:Wallet,text:string,link?:Link){
  const file=bundle.parse(decode(wallet,text.trim()))
  check(file.to===wallet.device.sign,'Bundle is for another device')
  const from=rebuild(file.group,file.controls)
  const local=wallet.groups.get(file.group)
  if(!local)admission(from,wallet.device.sign,file.from,link)
  const merged=rebuild(file.group,[...local?.controls??[],...file.controls])
  check(merged.devices.has(file.from)&&merged.devices.has(file.to)&&from.epoch?.id===file.epoch,'Unauthorized bundle')
  const entries=z.array(z.unknown()).parse(decrypt(file.data,groupKey(wallet.me,from),file.epoch))
  return wallet.merge(file.group,[...file.controls,...entries],file.from)
}
export class Session {
  wallet:Wallet
  target:Target
  change:()=>void
  link:PeerLink
  room:string
  phase:'Waiting for peers'|'Synchronizing'|'Connected'='Waiting for peers'
  note=''
  error=''
  peer?:Device
  request?:Device
  private nonce=''
  private remote=''
  private sent=0
  private received=0
  private sentInventory=''
  private remoteHash=''
  private attempts=0
  private authenticated=false
  private work=Promise.resolve()
  constructor(wallet:Wallet,target:Target,change:()=>void) {
    this.wallet=wallet;this.target=target;this.change=change
    this.room=digest(['tandem/room/1',target.ticket??target.join?.secret??target.group])
    this.link=new PeerLink({
      onOpen:()=>{
        this.reset()
        this.nonce=random()
        this.phase='Synchronizing';this.note='Authenticating device';this.change()
        this.run(()=>this.link.send(JSON.stringify({hello:this.nonce,device:this.wallet.device})))
      },
      onClose:()=>{this.reset();this.change()},
      onData:text=>this.run(()=>this.receive(text)),
      onError:text=>{this.error=text;this.change()}
    })
  }
  private reset(){
    this.remote=this.nonce=this.sentInventory=this.note=this.remoteHash=this.error=''
    this.phase='Waiting for peers';this.sent=this.received=0
    this.peer=this.request=undefined;this.authenticated=false
  }
  close(){this.link.close();this.reset()}
  private run(fn:()=>Promise<void>){
    const session=this.nonce
    this.work=this.work.then(async()=>{
      if(session===this.nonce&&this.wallet.active)await fn()
    }).catch(err=>{this.close();this.error=message(err);this.change()})
  }
  private async send(data:z.infer<typeof frame>) {
    check(this.peer&&this.remote&&this.wallet.active,'No open session')
    const body={v:1,group:this.target.group,from:this.wallet.device.sign,to:this.peer.sign,nonce:this.remote,seq:++this.sent,data}
    await this.link.send(encode(this.wallet,this.peer,body))
  }
  private get group(){return this.wallet.group(this.target.group)}
  private async inventory(force=false){
    const g=this.group
    check(this.peer&&this.authenticated,'Not authenticated')
    authorized(g,this.wallet.device.sign,this.peer)
    const hash=fingerprint(g)
    if(!force&&hash===this.sentInventory)return
    this.phase='Synchronizing';this.note='Comparing verified entries';this.change()
    this.sentInventory=hash
    await this.send({type:'inventory',controls:g.controls,known:g.entries.map(e=>e.id),epoch:g.epoch!.id})
  }
  refresh(){
    if(this.authenticated&&this.peer&&!this.request&&this.wallet.groups.get(this.target.group)?.epoch){
      this.run(()=>this.inventory())
    }
  }
  approve(yes:boolean) {
    this.run(async()=>{
      const dev=this.request
      check(dev&&this.peer===dev,'Request is no longer connected')
      this.request=undefined
      if(!yes){await this.send({type:'deny'});this.note='Request denied';this.change();return}
      const ticket=this.wallet.meta.tickets.find(t=>t.secret===this.target.ticket)
      check(ticket,'Invite unavailable')
      await this.wallet.admit(this.target.group,ticket.secret,ticket.pass,dev)
      await this.inventory(true)
    })
  }
  private async receive(text:string){
    if(!this.peer){
      const intro=hello.parse(JSON.parse(text))
      const peer=validateDevice(intro.device)
      check(peer.sign!==this.wallet.device.sign,'Use a distinct device identity')
      this.remote=intro.hello;this.peer=peer
      if(this.target.join)check(peer.sign===this.target.join.sign&&peer.box===this.target.join.box,'Not the issuing device')
      await this.send({type:'auth'})
      return
    }
    const w=this.wallet,peer=this.peer,{group,join,pass,ticket}=this.target
    const packet=wire.parse(decode(w,text,peer.sign))
    check(packet.group===group&&packet.from===peer.sign&&packet.to===w.device.sign&&packet.nonce===this.nonce&&packet.seq===++this.received,'Unexpected or replayed packet')
    const p=packet.data
    if(p.type==='auth'){
      check(!this.authenticated,'Already authenticated')
      this.authenticated=true
      if(join&&pass&&!w.groups.get(group)?.devices.has(w.device.sign)){
        await this.send({type:'request',secret:join.secret,pass})
        this.note='Waiting for approval'
      }else if(w.groups.get(group)?.devices.has(peer.sign)){
        if(!this.group.epoch)await w.write(group,{type:'KeysRotated'})
        await this.inventory(true)
      }else this.note='Waiting for membership proof'
      this.change();return
    }
    check(this.authenticated,'Authentication required')
    if(p.type==='deny'){this.close();this.error='Join request declined';this.change();return}
    if(p.type==='request'){
      const t=usable(w.meta.tickets.find(t=>t.secret===ticket),this.group,w.device.sign)
      check(++this.attempts<=5&&p.secret===ticket&&p.pass===t.pass&&!this.request,'Invitation proof rejected. Reopen to retry.')
      this.request=peer;this.note='Review request';this.change()
      if(!t.approval)this.approve(true)
      return
    }
    if(p.type==='inventory'){
      const remote=rebuild(group,p.controls)
      authorized(remote,w.device.sign,peer)
      check(remote.epoch?.id===p.epoch,'Unexpected key generation')
      if(!w.groups.has(group))admission(remote,w.device.sign,peer.sign,join)
      await w.merge(group,p.controls,peer.sign,true)
      const g=this.group
      if(!g.epoch){
        this.phase='Synchronizing';this.note='Waiting for a shared group key';this.change()
        return
      }
      authorized(g,w.device.sign,peer)
      const incoming=digest(p.known)
      // A peer can advance while our own frontier stays unchanged. Advertise
      // that unchanged frontier once so it knows which new entries to send.
      await this.inventory(this.remoteHash!==incoming&&incoming!==fingerprint(g))
      if(g.epoch!.id!==p.epoch)return
      const known=new Set(p.known)
      this.remoteHash=incoming
      const missing=g.entries.filter(e=>!known.has(e.id))
      const epoch=p.epoch
      let chunk:Entry[]=[],length=0
      const flush=async()=>{
        check(this.group.epoch?.id===epoch,'Membership changed. Reconnect.')
        authorized(this.group,w.device.sign,peer)
        await this.send({type:'batch',epoch,data:encrypt(chunk,groupKey(w.me,this.group),epoch)})
        chunk=[];length=0
      }
      for(const e of missing){
        chunk.push(e);length+=JSON.stringify(e).length
        if(length>1024*1024)await flush()
      }
      if(chunk.length)await flush()
      if(!missing.length&&this.remoteHash===fingerprint(g))await this.send({type:'stored',hash:fingerprint(g)})
      return
    }
    authorized(this.group,w.device.sign,peer)
    if(p.type==='batch'){
      check(p.epoch===this.group.epoch!.id,'Old key generation. Reconnect.')
      const data=z.array(z.unknown()).parse(decrypt(p.data,groupKey(w.me,this.group),p.epoch))
      await w.merge(group,data,peer.sign)
      await this.inventory()
      if(this.remoteHash===fingerprint(this.group))await this.send({type:'stored',hash:this.remoteHash})
      return
    }
    if(p.hash!==fingerprint(this.group)){await this.inventory(true);return}
    await w.ack(group,peer.sign,p.hash)
    this.phase='Connected';this.note=`Verified with ${peer.name} · ${this.group.entries.length} entries`;this.change()
  }
}
