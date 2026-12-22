import { build } from 'vite'
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
const result = await build({
  configFile: false, logLevel: 'error',
  build: { lib: { entry: 'src\\ledger\\index.ts', name: 'LedgerDemo', formats: ['iife'] },
    write: false, emptyOutDir: false, minify: false },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  plugins: [{ name: 'test', enforce: 'pre', transform(code, id) {
    if (id.endsWith('/ledger/index.ts')) return code + `
      import {createElement} from 'react'
      import {createRoot} from 'react-dom/client'
      import {Editor as Demo} from './Editor'
      import '../tokens.css'
      const root = createRoot(document.querySelector('form-root'))
      const people = ['Alice','Bob','Carol'].map((name,i) => ({id:String(i),name,avatar:''}))
      window.mount = props => root.render(createElement(Demo,{currency:'USD',people,me:'0',onSave:async payload=>window.saved=payload,...props}))
      window.mount({})`
  } }],
})
const out = (Array.isArray(result) ? result[0] : result).output
const js = out.find(o => o.type === 'chunk').code
const css = out.find(o => o.fileName.endsWith('.css')).source
const b = await chromium.launch({ channel: 'msedge' })
try {
  const p = await b.newPage({viewport:{width:320,height:650},isMobile:true,hasTouch:true})
  p.setDefaultTimeout(3500)
  p.on('pageerror',e=>console.log(e.message))
  await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><dialog open style="width:100%;max-width:100%;height:95dvh;overflow:auto;padding:18px"><form-root style="display:block"></form-root></dialog>')
  await p.addStyleTag({content:css})
  await p.addScriptTag({content:js})
  const label=n=>p.getByLabel(n,{exact:true})
  const button=n=>p.getByRole('button',{name:n,exact:true})
  await label('Title').fill('Taxi')
  await label('Amount').fill('12.34')
  await button('Save expense').click()
  const saved=()=>p.evaluate(()=>window.saved)
  const simple=await saved()
  assert.equal(simple.expense.amount,1234)
  assert.deepEqual(simple.expense.owed,{0:412,1:411,2:411})
  console.log('Default expense OK')
  await label('Paid by').selectOption('')
  await label('Paid by Alice').fill('10')
  await label('Paid by Bob').fill('2.34')
  for(const name of ['Shares','Percent','Exact']){
    await p.getByRole('radio',{name}).check()
    await button('Save expense').click()
    assert.equal((await saved()).expense.split,name.toLowerCase())
    const overflow=await p.locator('form').evaluate(el=>el.scrollWidth-el.clientWidth)
    assert.ok(overflow<=1,`mobile ${name} overflow: ${overflow}`)
  }
  console.log('Multiple payers + all split controls OK')
  const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=2200;c.height=900;return c.toDataURL().split(',')[1]})
  await label('Receipt').setInputFiles({name:'receipt.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await p.getByRole('img',{name:'Attached receipt'}).waitFor()
  await button('Save expense').click()
  const image=(await saved()).expense.receipt
  assert.ok(image.startsWith('data:image/jpeg;base64,')&&image.length<=192*1024)
  console.log('Compressed JPEG OK',image.length)
  await p.evaluate(original=>window.mount({original,target:'abc'}),simple.expense)
  await label('Title').fill('Updated')
  await button('Save expense').click()
  assert.equal((await saved()).target,'abc')
  console.log('Edit OK')
  await p.evaluate(()=>window.mount({payment:{from:'1',to:'0',amount:50,currency:'JPY'}}))
  await button('Save settlement').click()
  assert.equal((await saved()).payment.amount,50)
  console.log('Settlement OK')
} finally { await b.close() }
