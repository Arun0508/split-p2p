import { useState } from 'react'
import { Copy, QrCode as QrIcon, Share2, UserRoundPlus } from 'lucide-react'
import { digest, random } from './crypto'
import { admin, type Group, type Role } from './groups'
import { currencies } from './ledger/amounts'
import type { Control } from './model'
import { Pairing, QrCode, ScanQr } from './peer'
import type { Session, Target } from './sync'
import { fingerprint, invitationUrl, message, parseLink, type Ticket, type Wallet } from './wallet'

type Action=(work:()=>Promise<unknown>)=>void
export function GroupForm({group,wallet,open}:{group?:Group;wallet:Wallet;open:(key:string)=>void}){
  const [name,setName]=useState(group?.name??'')
  const [currency,setCurrency]=useState(group?.currency??'INR')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  return <form className="stack" onSubmit={async e=>{
    e.preventDefault();setBusy(true)
    const fields={name:name.trim(),currency}
    try{open(await wallet.write(group?.id??'',group?{type:'GroupSettingsChanged',...fields}:{type:'GroupCreated',founder:wallet.device,seed:random(),...fields}))}
    catch(err){setError(message(err));setBusy(false)}
  }}>
    <label>Group name<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Lisbon weekend"/></label>
    <label>Default currency<select value={currency} onChange={e=>setCurrency(e.target.value)}>
      {currencies.map(code=><option key={code}>{code}</option>)}
    </select></label>
    <small>Each currency has its own balance. Changing this default never converts past expenses.</small>
    {error&&<p role="alert" className="error">{error}</p>}
    <button disabled={busy||!name.trim()} className="primary">{group?'Save settings':'Create group'}</button>
  </form>
}
export function Manage({wallet,g,run,invite}:{wallet:Wallet;g:Group;run:Action;invite:()=>void}){
  const me=wallet.device.id,owner=me===g.owner
  const write=(p:Control)=>run(()=>wallet.write(g.id,p))
  const removal='This rotates the group key. Offline phones may still share new entries with this device until they learn of removal. Previously shared history cannot be erased. Continue?'
  return <div className="stack">
    {admin(g,me)&&<button className="primary" onClick={invite}><UserRoundPlus size={18}/>Invite member</button>}
    {[...g.roles].map(([key,role])=>{
      const user=g.members.get(key)!
      const devices=[...g.devices.values()].filter(d=>d.id===key)
      return <section className="card stack" key={key}>
        <div className="row"><span className="avatar">{user.avatar}</span><div><b>{user.name}{me===key?' (you)':''}</b><p className="muted">{g.owner===key?'Owner':role} · {key.slice(0,10)}</p></div></div>
        {devices.map(d=><div className="row between" key={d.sign}><small>{d.label} · {d.sign.slice(0,9)}</small>
          {(owner||me===key)&&d.sign!==wallet.device.sign&&devices.length>1&&<button className="danger" onClick={()=>confirm(removal)&&write({type:'DeviceRevoked',sign:d.sign})}>Revoke device</button>}</div>)}
        {owner&&key!==me&&<>
          <label>Permission<select value={role} onChange={e=>write({type:'RoleChanged',member:key,role:e.target.value as Role})}><option value="member">Member</option><option value="admin">Administrator</option><option value="viewer">Read only</option></select></label>
          <button onClick={()=>confirm(`Make ${user.name} owner? You will remain an administrator.`)&&write({type:'OwnershipTransferred',member:key})}>Transfer ownership</button>
        </>}
        {admin(g,me)&&key!==me&&(owner||role!=='admin')&&<button className="danger" onClick={()=>confirm(removal)&&write({type:'MemberRemoved',member:key})}>Remove member</button>}
      </section>
    })}
    <small>To add another phone, restore a full encrypted backup on it, then sync both devices. Revoke a lost device in every group.</small>
  </div>
}
export function Invite({wallet,g,connect,run}:{wallet:Wallet;g:Group;connect:(target:Target)=>void;run:Action}){
  const [days,setDays]=useState(1),[limit,setLimit]=useState(1),[approval,setApproval]=useState(true)
  const tickets=wallet.meta.tickets.filter(t=>t.group===g.id).reverse()
  return <div className="stack">
    <small>Anyone with the link or QR code can ask to join. Approved members receive the complete history, including receipts.</small>
    {tickets.map(t=>{
      const valid=!g.invitations.has(digest(t.secret))&&t.expires>Date.now()&&t.used.length<t.limit
      return <div key={t.secret} className="stack card">
        <b>{valid?'Invitation ready':'Closed invitation'} · {t.used.length} of {t.limit} used</b>
        <small>{new Date(t.expires).toLocaleString()} · {t.approval?'Approval required':'Automatic approval'}</small>
        {valid&&<div className="row wrap">
          <button className="primary" onClick={()=>connect({group:g.id,ticket:t.secret})}><QrIcon size={16}/>Show invitation</button>
          <button className="danger" onClick={()=>run(()=>wallet.write(g.id,{type:'InvitationRevoked',invitation:digest(t.secret)}))}>Revoke invite</button>
        </div>}
      </div>
    })}
    <div className="row"><label>Valid for<select value={days} onChange={e=>setDays(+e.target.value)}>{[1,3,7,14].map(d=><option key={d} value={d}>{d} day{d>1?'s':''}</option>)}</select></label>
      <label>Maximum uses<input type="number" value={limit||''} min={1} max={50} onChange={e=>setLimit(+e.target.value)}/></label></div>
    <label className="row"><input type="checkbox" checked={approval} onChange={e=>setApproval(e.target.checked)}/>Ask me to approve each person</label>
    <button className="primary" disabled={!Number.isInteger(limit)||limit<1||limit>50} onClick={()=>run(async()=>{
      const t=await wallet.invite(g.id,days,limit,approval)
      connect({group:g.id,ticket:t.secret})
    })}>Generate invitation</button>
  </div>
}
export function Join({initial,connect}:{initial:string;connect:(target:Target)=>void}){
  const [link,setLink]=useState(initial),[pass,setPass]=useState(''),[error,setError]=useState('')
  let oldLink=false
  try{oldLink=!parseLink(link).pass}catch{/* Reported on submit. */}
  function join(text:string){
    try{
      const {link:invitation,pass:included}=parseLink(text)
      const secret=included||pass.trim()
      if(!secret)throw new Error('Enter the invitation passphrase')
      connect({group:invitation.group,join:invitation,pass:secret})
    }catch(err){setError(message(err))}
  }
  return <form className="stack" onSubmit={e=>{e.preventDefault();join(link)}}>
    <label>Invitation link<input value={link} onChange={e=>{setLink(e.target.value);setError('')}} required autoComplete="off"/></label>
    {oldLink&&<label>Invitation passphrase<input type="password" value={pass} onChange={e=>setPass(e.target.value)} required autoComplete="off"/></label>}
    <ScanQr onScan={text=>{setLink(text);join(text)}}/>
    <small>Keep Tandem open until you’re approved. Your profile and public identity will be shared with the group.</small>
    {error&&<span role="alert" className="error">{error}</span>}
    <button className="primary">Join</button>
  </form>
}
function Invitation({ticket,run}:{ticket:Ticket;run:Action}){
  const url=invitationUrl(ticket),left=ticket.limit-ticket.used.length
  const [copied,setCopied]=useState(false)
  return <div className="stack card">
    <QrCode value={url} label="Invitation QR code"/>
    <label>Invitation link<input readOnly onFocus={e=>e.target.select()} value={url}/></label>
    <div className="row wrap">
      <button onClick={()=>run(async()=>{await navigator.clipboard.writeText(url);setCopied(true)})}><Copy size={16}/>Copy link</button>
      {typeof navigator.share==='function'&&<button onClick={()=>run(()=>navigator.share({url,title:'Join my group in Tandem'}))}><Share2 size={16}/>Share</button>}
    </div>
    {copied&&<small role="status">Link copied</small>}
    <small>Keep this screen open until they join. Works for {left} more {left===1?'person':'people'} until {new Date(ticket.expires).toLocaleString()}.</small>
  </div>
}
export function Connect({session:s,open,run}:{session:Session;open:(key:string)=>void;run:Action}){
  const w=s.wallet,g=w.groups.get(s.target.group)
  const peers=g?[...g.devices.values()].filter(d=>d.sign!==w.device.sign):[]
  const ticket=w.meta.tickets.find(t=>t.secret===s.target.ticket&&t.used.length<t.limit&&t.expires>Date.now()&&!g?.invitations.has(digest(t.secret)))
  const hint=ticket?'Ask them to open the link or scan the code.':s.target.ticket?'This invitation is used up or closed.':s.target.join?'The person who invited you needs this invitation open in Tandem.':'Tap Sync in this group on another member’s phone.'
  return <div className="stack">
    {s.error&&<p role="alert" className="error">{s.error}</p>}
    {s.note&&<p className="statusBox" role="status">{s.note}</p>}
    {s.request&&<div className="card stack">
      <b>{s.request.avatar} {s.request.name} wants to join</b>
      <small>Confirm their device code: {s.request.sign.slice(0,12)}. Approval shares all group history and receipts.</small>
      <div className="row"><button className="primary" onClick={()=>s.approve(true)}>Approve member</button><button onClick={()=>s.approve(false)}>Decline</button></div>
    </div>}
    {ticket&&!s.request&&<Invitation ticket={ticket} run={run}/>}
    {s.target.join&&<small>Your device code: {w.device.sign.slice(0,12)}</small>}
    {g&&<button className="primary" onClick={()=>open(g.id)}>View group</button>}
    <Pairing link={s.link} hint={hint} reconnect={servers=>s.start(servers)}/>
    {g&&<>
      <h3>Last verified exchange</h3>
      {!peers.length&&<small>No other authorized phones yet.</small>}
      {peers.map(p=>{
        const ack=w.meta.acks[g.id+p.sign]
        return <div key={p.sign}><b>{p.name} · {p.label}</b><p className="muted">{ack?`${new Date(ack.time).toLocaleString()} · ${ack.hash===fingerprint(g)?'Local history unchanged':'New changes pending'}`:'No confirmation yet'}</p></div>
      })}
    </>}
  </div>
}
