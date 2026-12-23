import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build, normalizePath } from 'vite'
import { chromium } from 'playwright'

const id = normalizePath(resolve('src/peer/browser-check.mjs'))
const result = await build({
  logLevel:'error', configFile:false, define:{'process.env.NODE_ENV':'"production"'},
  build:{write:false,lib:{entry:id,formats:['es']}},
  plugins:[{name:'test', enforce:'pre', load(url){
    if(url.endsWith('browser-check.mjs')) return `
import { createRoot } from 'react-dom/client'
import { createElement } from 'react'
import { PeerLink, Pairing } from './index'
import '../tokens.css'
window.changes = []
window.inbox = []
const link = window.link = new PeerLink({onOpen(){ changes.push('opened') },onClose(){ changes.push('closed') },onError(e){ changes.push('error') },onData(text){inbox.push(text)}})
link.subscribe(()=>changes.push(link.snapshot().phase))
const root = createRoot(document.getElementById("root"))
window.draw = (show)=>root.render(show ? createElement(Pairing,{link,room:"shared-testing"}) : null)
draw(true)
    `
  }}]
})
const output = result[0].output
const main=output.find(chunk=>chunk.isEntry).fileName
const css=output.find(chunk=>chunk.fileName.endsWith('.css')).source
const browser=await chromium.launch()
const server=createServer((req,res)=>{
  const path=req.url.slice(1)
  const chunk=output.find(o=>o.fileName===path)
  if(!path) {
    res.setHeader('Content-Type','text/html')
    res.end(`<!doctype html><meta charset="UTF-8"><style>${css}</style><div id="root"></div><script type=module src="/${main}"></script>`)
  } else if(chunk){
    res.setHeader('Content-Type','application/javascript')
    res.end(chunk.code)
  }else res.writeHead(404).end()
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
async function setup(){
  const page=await browser.newPage({viewport:{width:320,height:680}})
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>console.error('Page error:',e.name,e.message.slice(0,70)))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  return page
}
const press=(page,name)=>page.getByRole('button',{name,exact:true}).click()
const text=(page,name)=>page.getByRole('textbox',{name,exact:true})
const opened=page=>page.getByText('Devices connected').waitFor()
let a,b,helper
try{
  ;[a,b]=await Promise.all([setup(),setup()])
  await press(a,'Create offer')
  const code=await text(a,'Your offer').inputValue()
  await a.locator('.peer-qr').waitFor()
  assert(await a.evaluate(()=>document.body.scrollWidth<=320))
  await text(b,'Offer from other device').fill(code)
  await press(b,'Create answer')
  const answer=await text(b,'Your answer').inputValue()
  await text(a,'Answer from other device').fill('invalid')
  await press(a,'Apply answer')
  await a.getByRole('alert').waitFor()
  await text(a,'Answer from other device').fill(answer)
  await press(a,'Apply answer')
  await Promise.all([opened(a),opened(b)])
  console.log('Manual offer/answer, QR image, mobile fit, retry OK')
  await a.evaluate(()=>draw(false))
  await a.evaluate(()=>Promise.all(['','\uFEFFHello','testing \u2605'.repeat(100000),'end'].map(text=>link.send(text))))
  await b.waitForFunction(()=>inbox.length===4)
  assert(await b.evaluate(()=>inbox[0]==='' && inbox[1]==='\uFEFFHello' && inbox[2]==='testing \u2605'.repeat(100000) && inbox[3]==='end'))
  await a.evaluate(()=>draw(true))
  await opened(a)
  console.log('Concurrent messaging while unmounted OK')
  await press(a,'Disconnect')
  await b.getByText('Pair directly',{exact:true}).waitFor()
  helper=spawn(process.execPath,['server/signal.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',SIGNAL_ORIGIN:''}})
  const port=(await once(helper.stdout,'data'))[0].toString().match(/\d+/)[0]
  const url=`ws://127.0.0.1:${port}`
  async function connect(page){
    await text(page,'Signaling server URL').fill(url)
    await press(page,'Connect')
  }
  await Promise.all([connect(a),connect(b)])
  await Promise.all([opened(a),opened(b)])
  console.log('WS discover + RTC open OK')
  await b.evaluate(()=>link.send('z'.repeat(32*1024*1024)))
  await a.waitForFunction(()=>inbox.length>0,null,{timeout:45000})
  assert.equal(await a.evaluate(()=>inbox[0].length),32*1024*1024)
  console.log('32 MiB RTC OK')
  await press(a,'Disconnect')
  await b.getByText('Reconnecting automatically…').waitFor()
  await connect(a)
  await Promise.all([opened(a),opened(b)])
  console.log('Auto reconnect OK')
  helper.kill()
  await a.evaluate(()=>link.send('still open'))
  await b.waitForFunction(()=>inbox.at(-1)==='still open')
  console.log('No helper needed after exchange OK')
} catch(e) {
  console.log('Phases:',await a?.evaluate(()=>window.changes),await b?.evaluate(()=>window.changes))
  throw e
} finally {
  helper?.kill()
  await browser.close()
  server.close()
}
