import '@fontsource-variable/manrope/index.css'
import './tokens.css'
import './app.css'
import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity as Pulse, ArrowLeft, ArrowUpRight, ChartNoAxesCombined, ChevronRight, CirclePlus, CloudOff,
  ContactRound, DatabaseBackup, House, Layers, Link2, Lock, Moon, Plus, Radio, ReceiptText, Settings2,
  ShieldCheck, Sun, UserRoundPlus, UsersRound, X
} from 'lucide-react'
import { Gate, Backup } from './access'
import { Activity, Friends, Reports } from './reports'
import { Editor, money, nextDue } from './ledger'
import { identity, ready } from './crypto'
import { exists, unlock } from './storage'
import { admin, type Group } from './groups'
import { message, recover, start, Wallet } from './wallet'
import { Session, type Target } from './sync'
import { Connect, GroupForm, Invite, Join, Manage } from './Manage'
import type { Entry, Payment } from './model'

function takeInvite(){
  if(!location.hash.startsWith('#join='))return ''
  const link=location.href
  history.replaceState(null,'',location.pathname)
  return link
}
const invitation=takeInvite()
const tabs={Overview:House,Groups:Layers,Friends:ContactRound,Activity:Pulse,Reports:ChartNoAxesCombined}
type Tab=keyof typeof tabs
type Panel='New group'|'Join group'|'Invite'|'Members'|'Sync'|'Group settings'|'Backups'|'Add expense'|'Edit expense'|'Settle up'|'Entry'|'Your device'
const day=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)

function Sheet({title,close,children}:{title:Panel;close:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const node=ref.current!
    node.showModal()
    return ()=>node.close()
  },[])
  return <dialog ref={ref} aria-label={title} onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="sheet stack">
      <div className="row between"><h2>{title}</h2><button className="icon" aria-label="Close" onClick={close}><X size={18}/></button></div>
      {children}
    </div>
  </dialog>
}
function Totals({groups,me}:{groups:Group[];me:string}){
  const totals=new Map<string,{credit:number;debt:number}>()
  for(const g of groups)for(const [code,parts] of Object.entries(g.book.balances)){
    const n=parts[me]??0
    const t=totals.get(code)??{credit:0,debt:0}
    if(n>0)t.credit+=n
    else t.debt-=n
    totals.set(code,t)
  }
  if(!totals.size)totals.set(groups[0]?.currency??'INR',{credit:0,debt:0})
  return <section className="overview stack">
    <div className="row between"><span>Net balance</span><ShieldCheck size={21}/></div>
    {[...totals].map(([code,t])=><div key={code}>
      <div className="sum">{Number.isSafeInteger(t.credit)&&Number.isSafeInteger(t.debt)?money(t.credit-t.debt,code):'See groups'} <small>{code}</small></div>
      <div className="metrics">{(['credit','debt'] as const).map(k=><div key={k}>
        <p>{k==='credit'?'You are owed':'You owe'}</p>
        <b>{Number.isSafeInteger(t[k])?money(t[k],code):'See groups'}</b>
      </div>)}</div>
    </div>)}
  </section>
}
function Entries({g,show}:{g:Group;show:(key:string)=>void}){
  const {expenses,payments}=g.book
  const rows=[...expenses.map(({expense:e,id})=>({...e,id})),...payments.map(({payment:p,id})=>({...p,id,title:`${g.members.get(p.from)?.name} paid ${g.members.get(p.to)?.name}`,category:'Settlement'}))]
  return <section className="card stack">
    <h2>Transactions</h2>
    {!rows.length&&<small>No expenses or payments yet. Add an expense to start splitting.</small>}
    {rows.sort((a,b)=>b.date.localeCompare(a.date)).map(e=>
      <button key={e.id} className="item" onClick={()=>show(e.id)}>
        <span className="avatar">{e.category==='Settlement'?<ArrowUpRight/>:<ReceiptText size={20}/>}</span>
        <span className="grow">{e.title}<small>{e.category} · {e.date}</small></span>
        <b>{money(e.amount,e.currency)}</b>
      </button>)}
  </section>
}
function Details({entry:e,g,w,edit,close,run}:{entry:Entry;g:Group;w:Wallet;edit:(id:string)=>void;close:()=>void;run:(fn:()=>Promise<void>)=>void}){
  const p=e.payload
  const target='target'in p?p.target:e.id
  const current=g.book.expenses.find(x=>x.id===target)
  const payment=g.book.payments.find(x=>x.id===target)
  const expense=current?.expense??('expense'in p?p.expense:undefined)
  const mayChange=g.devices.has(w.device.sign)&&(admin(g,w.device.id)||w.device.id===(current??payment)?.actor)
  const history=g.entries.filter(item=>item.id===target||('target'in item.payload&&item.payload.target===target))
  return <div className="stack">
    {expense&&<>
      <h2>{expense.title} · {money(expense.amount,expense.currency)}</h2>
      <small>{expense.date} · {expense.category} · {expense.split} {expense.repeat&&` · ${expense.repeat}`}</small>
      {(['paid','owed'] as const).map(key=><div key={key} className="card stack">
        <h3>{key==='paid'?'Paid by':'Shares'}</h3>
        {Object.entries(expense[key]).map(([person,n])=><div className="row between" key={person}><span>{g.members.get(person)?.name}</span><b>{money(n,expense.currency)}</b></div>)}
      </div>)}
      {expense.receipt&&<img className="receipt" src={expense.receipt} alt="Expense receipt"/>}
    </>}
    {payment&&<b>{money(payment.payment.amount,payment.payment.currency)} · {payment.payment.date}</b>}
    {mayChange&&current&&<button onClick={()=>edit(target)}>Edit expense</button>}
    {mayChange&&(current||payment)&&<button className="danger" onClick={()=>run(async()=>{
      if(confirm('Record this reversal? The original stays in history.')){
        await w.write(g.id,{type:current?'ExpenseVoided':'SettlementReversed',target});close()
      }
    })}>{current?'Void expense':'Reverse settlement'}</button>}
    <h3>Signed history</h3>
    {history.map(item=><details key={item.id}>
      <summary>{item.payload.type} · {g.members.get(item.actor)?.name}{g.held.includes(item)?' · Held':''}</summary>
      <pre>{JSON.stringify(item,(k,v)=>k==='receipt'?'[attached]':v,2)}</pre>
    </details>)}
  </div>
}
function Dashboard({w,lock,initial}:{w:Wallet;lock:()=>void;initial:string}){
  const [,redraw]=useReducer(n=>n+1,0)
  const [tab,setTab]=useState<Tab>('Overview')
  const [key,setKey]=useState('')
  const [event,setEvent]=useState('')
  const [pay,setPay]=useState<Partial<Payment>>({})
  const [join,setJoin]=useState(initial)
  const [panel,setPanel]=useState<Panel|undefined>(initial?'Join group':undefined)
  const [error,setError]=useState('')
  const [online,setOnline]=useState(navigator.onLine)
  const [session,setSession]=useState<Session>()
  const [dark,setDark]=useState(document.documentElement.dataset.theme==='dark')
  const run=(fn:()=>Promise<unknown>)=>{setError('');void fn().catch(err=>setError(message(err)))}
  const me=w.device.id,groups=[...w.groups.values()],g=w.groups.get(key)
  const current=g?.book.expenses.find(e=>e.id===event)
  const active=g?.devices.has(w.device.sign)
  const canWrite=active&&g?.roles.get(me)!=='viewer'
  const phase=!online?'Offline':session?.phase??'Waiting for peers'
  const close=()=>{setPanel(undefined);setError('')}
  function open(key:string,id?:string){
    close();setTab('Groups');setKey(key);setEvent(id??'')
    if(id)setPanel('Entry')
    window.scrollTo(0,0)
  }
  function connect(target:Target){
    session?.close()
    const next=new Session(w,target,redraw)
    next.start()
    setSession(next);setPanel('Sync')
  }
  function navigate(next:Tab){
    setKey('');setTab(next);close();window.scrollTo(0,0)
  }
  useEffect(()=>{
    w.changed=()=>{redraw();session?.refresh()}
    const resume=()=>{setOnline(navigator.onLine);if(document.visibilityState==='visible')session?.refresh()}
    const hash=()=>{const value=takeInvite();if(value){setJoin(value);setPanel('Join group')}}
    window.addEventListener('hashchange',hash)
    document.addEventListener('visibilitychange',resume)
    window.addEventListener('online',resume);window.addEventListener('offline',resume)
    return ()=>{
      session?.close()
      window.removeEventListener('hashchange',hash)
      document.removeEventListener('visibilitychange',resume)
      window.removeEventListener('online',resume);window.removeEventListener('offline',resume)
    }
  },[session,w])
  useEffect(()=>{
    let cancelled=false
    const catchUp=async()=>{
      for(const group of w.groups.values()){
        if(!group.devices.has(w.device.sign)||group.roles.get(me)==='viewer')continue
        for(const expense of nextDue(group.book,day())){
          if(cancelled)return
          const source=group.book.expenses.find(e=>e.id===expense.occurrence?.split(':')[0])
          if(source?.actor===me)await w.write(group.id,{type:'ExpenseCreated',expense})
        }
      }
    }
    const resume=()=>{if(document.visibilityState==='visible')run(catchUp)}
    resume();document.addEventListener('visibilitychange',resume)
    return ()=>{cancelled=true;document.removeEventListener('visibilitychange',resume)}
  },[w,me])
  const views={groups,me,open}
  const fail=error&&<p role="alert" className="error">{error}</p>
  const device=<button aria-label="Your device" className="avatar" onClick={()=>setPanel('Your device')}>{w.device.avatar}</button>
  const actions=<div className="row wrap">
    <button className="primary" onClick={()=>setPanel('New group')}><Plus size={18}/>New group</button>
    <button onClick={()=>{setJoin('');setPanel('Join group')}}><Link2 size={17}/>Join group</button>
  </div>
  return <div className="workspace">
    <header className="topbar row between">
      <button className="brand" onClick={()=>navigate('Overview')}><img src="./mark.svg" alt="" width="34"/>Tandem</button>
      <div className="row">
        <button className="status" onClick={()=>session?setPanel('Sync'):g?connect({group:g.id}):navigate('Groups')}>
          {online?<Radio size={16}/>:<CloudOff size={16}/>}{phase}{session?.request?' · Review':''}
        </button>{device}
      </div>
    </header>
    <nav>{(Object.keys(tabs) as Tab[]).map(t=>{
      const Icon=tabs[t]
      return <button key={t} aria-current={t===tab?'page':undefined} onClick={()=>navigate(t)}><Icon size={21}/>{t}</button>
    })}</nav>
    <main className="stack screen">
      {g&&<button className="back" onClick={()=>navigate('Groups')}><ArrowLeft size={18}/>Groups</button>}
      <div className="row between"><h1>{g?.name??tab}</h1>{g&&active&&admin(g,me)&&<button className="icon" aria-label="Group settings" onClick={()=>setPanel('Group settings')}><Settings2 size={19}/></button>}</div>
      {!panel&&fail}
      {g?<div className="stack">
        {!active&&<p className="statusBox">Archived on this phone. Your device is no longer a member.</p>}
        <Totals groups={[g]} me={me}/>
        <div className="row wrap">
          {canWrite&&<button className="primary" onClick={()=>setPanel('Add expense')}><CirclePlus size={17}/>Add expense</button>}
          {canWrite&&g.roles.size>1&&<button onClick={()=>{setPay({});setPanel('Settle up')}}>Settle up</button>}
          {active&&<button onClick={()=>{
            if(session?.target.group===g.id&&!session.target.join&&!session.target.ticket){session.resume();setPanel('Sync')}
            else connect({group:g.id})
          }}><Radio size={17}/>Sync</button>}
          {active&&admin(g,me)&&<button onClick={()=>setPanel('Invite')}><UserRoundPlus size={17}/>Invite</button>}
          {active&&<button onClick={()=>setPanel('Members')}><UsersRound size={17}/>Members ({g.roles.size})</button>}
        </div>
        {g.book.warnings.map((warning,i)=><p className="statusBox" key={i}>{warning}</p>)}
        <div className="layout">
          <Entries g={g} show={id=>open(key,id)}/>
          <section className="card stack">
            <h2>Who owes whom</h2>
            {!g.book.transfers.length&&<small>No outstanding balances.</small>}
            {g.book.transfers.map(t=><div className="stack" key={t.from+t.to+t.currency}>
              <div className="row between"><p>{g.members.get(t.from)?.name} owes {g.members.get(t.to)?.name}</p><b>{money(t.amount,t.currency)}</b></div>
              {canWrite&&g.roles.has(t.from)&&g.roles.has(t.to)&&<button onClick={()=>{setPay(t);setPanel('Settle up')}}>Record payment</button>}
            </div>)}
            <small>Suggested payments simplify debt within each currency. They don’t move money.</small>
          </section>
        </div>
        <h2>Group history</h2><Activity groups={[g]} me={me} open={open}/>
      </div>:tab==='Activity'?<Activity {...views}/>:tab==='Friends'?<Friends {...views}/>:tab==='Reports'?<Reports {...views}/>:<>
        {tab==='Overview'&&<Totals groups={groups} me={me}/>}
        {actions}
        {groups.length?<div className="layout">
          <section className="card stack"><h2>Your groups</h2>
            {groups.map(group=><button className="item" key={group.id} onClick={()=>open(group.id)}>
              <span className="avatar">{group.name.slice(0,1).toUpperCase()}</span>
              <span className="grow">{group.name}<small>{group.roles.size} members · {group.book.expenses.length} expenses</small></span>
              <span>{Object.entries(group.book.balances).map(([c,b])=><small key={c}>{money(b[me]??0,c)}</small>)}</span><ChevronRight size={18}/>
            </button>)}
          </section>
          {tab==='Overview'&&<section className="card stack"><h2>Latest activity</h2>
            {groups.flatMap(group=>group.entries).sort((a,b)=>b.time-a.time).slice(0,5).map(e=><button className="item" key={e.id} onClick={()=>open(e.group,e.id)}>
              <span className="grow">{'expense'in e.payload?e.payload.expense.title:e.payload.type.replace(/([a-z])([A-Z])/g,'$1 $2')}<small>{w.group(e.group).name} · {new Date(e.time).toLocaleDateString()}</small></span>
              <ChevronRight size={17}/>
            </button>)}
          </section>}
        </div>:<section className="card stack welcome">
          <span className="avatar"><Layers/></span><h2>Start with a group</h2>
          <p className="muted">Create a group for your household or a trip. Invite friends, then add expenses even when you’re offline.</p>
        </section>}
        <div className="row wrap">
          <button onClick={()=>setPanel('Backups')}><DatabaseBackup size={17}/>Backups</button>
          <button onClick={lock}><Lock size={16}/>Lock</button>
        </div>
        <small>Stored on this device. Save an encrypted backup before clearing browser data.</small>
      </>}
    </main>
    {panel&&<Sheet key={panel} title={panel} close={close}>
      {fail}
      {panel==='Your device'&&<>
        <h3>{w.device.avatar} {w.device.name} · {w.device.label}</h3>
        <small>Public identity · {w.device.id}</small>
        <small>Device code · {w.device.sign.slice(0,12)}</small>
        <button onClick={()=>{const next=dark?'light':'dark';document.documentElement.dataset.theme=next;setDark(!dark);run(async()=>localStorage.setItem('theme',next))}}>{dark?<Sun/>:<Moon/>}{dark?'Light mode':'Dark mode'}</button>
        <button onClick={()=>setPanel('Backups')}>Backups</button>
        <button onClick={lock}>Lock</button>
      </>}
      {panel==='Backups'&&<Backup save={(password,only)=>w.save(password,only)}/>}
      {panel==='New group'&&<GroupForm wallet={w} open={open}/>}
      {panel==='Join group'&&<Join initial={join} connect={connect}/>}
      {panel==='Sync'&&session&&<Connect session={session} open={open} run={run}/>}
      {g&&<>
        {panel==='Invite'&&<Invite wallet={w} g={g} run={run} connect={connect}/>}
        {panel==='Members'&&<Manage wallet={w} g={g} run={run} invite={()=>setPanel('Invite')}/>}
        {panel==='Group settings'&&<GroupForm wallet={w} group={g} open={open}/>}
        {panel==='Entry'&&<Details entry={g.entries.find(e=>e.id===event)!} g={g} w={w} close={close} run={run} edit={id=>{setEvent(id);setPanel('Edit expense')}}/>}
        {['Add expense','Edit expense','Settle up'].includes(panel)&&<Editor
          people={[...g.roles.keys()].map(id=>g.members.get(id)!)} me={me} currency={g.currency}
          original={panel==='Edit expense'?current?.expense:undefined} target={panel==='Edit expense'?event:undefined}
          payment={panel==='Settle up'?pay:undefined} onSave={async payload=>{await w.write(g.id,payload);close()}}/>}
      </>}
    </Sheet>}
  </div>
}
function App(){
  const [existing,setExisting]=useState<boolean>()
  const [w,setWallet]=useState<Wallet>()
  const [error,setError]=useState('')
  const [offlineError,setOfflineError]=useState('')
  useEffect(()=>{
    const init=async()=>{
      document.documentElement.dataset.theme=localStorage.getItem('theme')??(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')
      await ready;setExisting(await exists())
    }
    void init().catch(err=>setError(message(err)))
    if(import.meta.env.PROD){
      if('serviceWorker'in navigator)void navigator.serviceWorker.register('./sw.js').catch(()=>setOfflineError('Offline installation failed. Reload online before you travel.'))
      else setOfflineError('Offline installation is unavailable in this browser.')
    }
  },[])
  if(error)return <p className="card error" role="alert">{error} Try a normal browser window over HTTPS, or restore your backup in another profile.</p>
  if(existing===undefined)return <p className="card">Opening Tandem…</p>
  return <>{offlineError&&<p role="alert" className="error">{offlineError}</p>}{w?
    <Dashboard w={w} initial={invitation} lock={()=>{w.lock();setExisting(true);setWallet(undefined)}}/>:
    <Gate existing={existing} invited={!!invitation}
      unlock={async password=>setWallet(new Wallet(await unlock(password)))}
      create={async(name,avatar,label,password)=>setWallet(await start(identity(name,avatar,label),password))}
      restore={async(...args)=>setWallet(await recover(...args))}/>}</>
}
createRoot(document.getElementById('root')!).render(<App/>)
