import { useState } from 'react'
import { Copy, Download, Share2, UserRoundPlus } from 'lucide-react'
import { digest, random } from './crypto'
import { admin, type Group, type Role } from './groups'
import { currencies } from './ledger/amounts'
import type { Control } from './model'
import { Pairing } from './peer'
import { exportBundle, importBundle, readRequest, requestFile, type Session, type Target } from './sync'
import { fingerprint, invitationUrl, message, parseLink, type Ticket, type Wallet } from './wallet'

type Action=(work:()=>Promise<unknown>)=>void
function download(data:string,name:string){
  const a=document.createElement('a')
  a.download=name+'.tandem'
  a.href=URL.createObjectURL(new Blob([data]));a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
export function GroupForm({group,wallet,open}:{group?:Group;wallet:Wallet;open:(key:string)=>void}){
  const [name,setName]=useState(group?.name??'')
  const [currency,setCurrency]=useState(group?.currency??'USD')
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
  const [copied,setCopied]=useState('')
  const tickets=wallet.meta.tickets.filter(t=>t.group===g.id).reverse()
  const copy=(text:string,label:string)=>run(async()=>{await navigator.clipboard.writeText(text);setCopied(label)})
  const share=(ticket:Ticket)=>run(()=>navigator.share({url:invitationUrl(ticket),title:'Join my group in Tandem'}))
  return <div className="stack">
    <small>Approved members receive the complete history, including receipts. Send the passphrase separately. Keep this device available to confirm each use.</small>
    {tickets.map(t=>{
      const valid=!g.invitations.has(digest(t.secret))&&t.expires>Date.now()&&t.used.length<t.limit
      return <div key={t.secret} className="stack card">
        <b>{valid?'Invitation ready':'Closed invitation'} · {t.used.length} of {t.limit} used</b>
        <small>{new Date(t.expires).toLocaleString()} · {t.approval?'Approval required':'Automatic approval'}</small>
        {valid&&<>
          <label>Invitation link<input readOnly onFocus={e=>e.target.select()} value={invitationUrl(t)}/></label>
          <div className="row"><button onClick={()=>copy(invitationUrl(t),'Link')}><Copy size={16}/>Copy link</button>{typeof navigator.share==='function'&&<button onClick={()=>share(t)}><Share2 size={16}/>Share</button>}</div>
          <label>Invitation passphrase<input readOnly onFocus={e=>e.target.select()} value={t.pass}/></label>
          <button onClick={()=>copy(t.pass,'Passphrase')}><Copy size={16}/>Copy passphrase</button>
          {copied&&<small role="status">{copied} copied</small>}
          <button className="primary" onClick={()=>connect({group:g.id,ticket:t.secret})}>Connect to guest</button>
          <details><summary>Approve an offline request</summary>
            <small>Choose the encrypted request. Approval downloads a reply to send back. If interrupted, export updates to the new device from Sync.</small>
            <label>Request file<input type="file" onChange={e=>{
              const file=e.target.files?.[0]
              e.target.value=''
              if(file)run(async()=>{
                if(file.size>8192)throw new Error('Request too large')
                const guest=readRequest(wallet,t,await file.text())
                if(!confirm(`Approve ${guest.name}, device ${guest.sign.slice(0,12)}, and share the full history including receipts?`))return
                await wallet.admit(g.id,t.secret,t.pass,guest)
                download(exportBundle(wallet,wallet.group(g.id),guest),'admission')
              })
            }}/></label>
          </details>
          <button className="danger" onClick={()=>run(()=>wallet.write(g.id,{type:'InvitationRevoked',invitation:digest(t.secret)}))}>Revoke invite</button>
        </>}
      </div>
    })}
    <div className="row"><label>Valid for<select value={days} onChange={e=>setDays(+e.target.value)}>{[1,3,7,14].map(d=><option key={d} value={d}>{d} day{d>1?'s':''}</option>)}</select></label>
      <label>Maximum uses<input type="number" value={limit||''} min={1} max={50} onChange={e=>setLimit(+e.target.value)}/></label></div>
    <label className="row"><input type="checkbox" checked={approval} onChange={e=>setApproval(e.target.checked)}/>Ask me to approve each person</label>
    <button className="primary" disabled={!Number.isInteger(limit)||limit<1||limit>50} onClick={()=>run(()=>wallet.invite(g.id,days,limit,approval))}>Generate invitation</button>
  </div>
}
export function Join({initial,connect}:{initial:string;connect:(target:Target)=>void}){
  const [link,setLink]=useState(initial),[pass,setPass]=useState(''),[error,setError]=useState('')
  return <form className="stack" onSubmit={e=>{
    e.preventDefault()
    try{const join=parseLink(link.trim());connect({group:join.group,join,pass:pass.trim()})}catch(err){setError(message(err))}
  }}>
    <label>Invitation link<input value={link} onChange={e=>setLink(e.target.value)} required autoComplete="off"/></label>
    <label>Invitation passphrase<input type="password" value={pass} onChange={e=>setPass(e.target.value)} required autoComplete="off"/></label>
    <small>The issuing phone must be available to approve your device. Your profile and public identity will be shared with the group.</small>
    {error&&<span role="alert" className="error">{error}</span>}
    <button className="primary">Pair with admin</button>
  </form>
}
export function Connect({session:s,open,run}:{session:Session;open:(key:string)=>void;run:Action}){
  const w=s.wallet,g=w.groups.get(s.target.group)
  const peers=g?[...g.devices.values()].filter(d=>d.sign!==w.device.sign):[]
  const [recipient,setRecipient]=useState('')
  return <div className="stack">
    {s.error&&<p role="alert" className="error">{s.error}</p>}
    {s.note&&<p className="statusBox" role="status">{s.note}</p>}
    {s.request&&<div className="card stack">
      <b>{s.request.avatar} {s.request.name} wants to join</b>
      <small>Confirm their device code: {s.request.sign.slice(0,12)}. Approval shares all group history and receipts.</small>
      <div className="row"><button className="primary" onClick={()=>s.approve(true)}>Approve member</button><button onClick={()=>s.approve(false)}>Decline</button></div>
    </div>}
    {s.target.join&&<small>Your device code: {w.device.sign.slice(0,12)}</small>}
    {g&&<button className="primary" onClick={()=>open(g.id)}>View group</button>}
    <Pairing link={s.link} room={s.room}/>
    {s.target.join&&!g&&<details><summary>Join by encrypted file</summary>
      <div className="stack">
        <small>Send the request to the issuer via a trusted contact or local file transfer. Ask for the encrypted admission file in return.</small>
        <button onClick={()=>run(async()=>download(requestFile(w,s.target.join!,s.target.pass!),'request'))}>Download request</button>
        <label>Admission file<input type="file" onChange={e=>{
          const file=e.target.files?.[0]
          if(file)run(async()=>open(await importBundle(w,await file.text(),s.target.join)))
        }}/></label>
      </div>
    </details>}
    {g&&<>
      <h3>Last verified exchange</h3>
      {!peers.length&&<small>No other authorized phones yet.</small>}
      {peers.map(p=>{
        const ack=w.meta.acks[g.id+p.sign]
        return <div key={p.sign}><b>{p.name} · {p.label}</b><p className="muted">{ack?`${new Date(ack.time).toLocaleString()} · ${ack.hash===fingerprint(g)?'Local history unchanged':'New changes pending'}`:'No confirmation yet'}</p></div>
      })}
      <details><summary>Exchange an encrypted file</summary><div className="stack">
        <small>For existing members when direct pairing fails. Importing a file does not confirm delivery to another device.</small>
        <label>Recipient<select value={recipient} onChange={e=>setRecipient(e.target.value)}><option value="">Choose device</option>{peers.map(p=><option key={p.sign} value={p.sign}>{p.name} · {p.label} · {p.sign.slice(0,8)}</option>)}</select></label>
        <button disabled={!recipient} onClick={()=>run(async()=>{
          const data=exportBundle(w,g,g.devices.get(recipient)!)
          download(data,'updates')
        })}><Download size={16}/>Export updates</button>
        <label>Import updates<input type="file" onChange={e=>{
          const file=e.target.files?.[0]
          if(file)run(async()=>{open(await importBundle(w,await file.text()))})
        }}/></label>
      </div></details>
    </>}
  </div>
}
