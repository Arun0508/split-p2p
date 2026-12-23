import {test,expect,type Page} from '@playwright/test'
const pw='local testing only'
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function create(p:Page,name:string,url='/'){
  await p.goto(url)
  await button(p,'Get started').click()
  await p.getByLabel('Display name').fill(name)
  await button(p,'Continue').click()
  await p.locator('input[name="password"]').fill(pw)
  await p.locator('input[name="confirm"]').fill(pw)
  await button(p,'Create vault').click()
  await expect(p.getByRole('heading',{name:url==='/'?'Overview':'Join group'})).toBeVisible()
}
async function group(p:Page){
  await button(p,'New group').click()
  await p.getByLabel('Group name').fill('Hiking')
  await button(p,'Create group').click()
  await expect(p.getByRole('heading',{name:'Hiking'})).toBeVisible()
}
async function add(p:Page,name:string,amount:string){
  await button(p,'Add expense').click()
  await p.getByPlaceholder('What was it for?').fill(name)
  await p.getByLabel('Amount',{exact:true}).fill(amount)
  await button(p,'Save expense').click()
  await expect(p.locator('.item').filter({hasText:name}).first()).toBeVisible()
}
async function pair(p:Page){
  await p.getByLabel('Signaling server URL').fill('ws://127.0.0.1:18787')
  await button(p,'Connect').click()
}
async function verified(p:Page,name:string){
  await expect(p.getByText('Verified with '+name,{exact:false})).toBeVisible()
  await button(p,'View group').click()
}
async function enrollByFile(admin:Page,guest:Page,name:string){
  await button(admin,'Invite').click()
  await button(admin,'Generate invitation').click()
  const url=await admin.getByLabel('Invitation link').inputValue()
  const pass=await admin.getByLabel('Invitation passphrase').inputValue()
  await create(guest,name,url)
  await guest.getByLabel('Invitation passphrase').fill(pass)
  await button(guest,'Pair with admin').click()
  await guest.getByText('Join by encrypted file').click()
  const request=guest.waitForEvent('download')
  await button(guest,'Download request').click()
  const file=await (await request).path()
  await admin.getByText('Approve an offline request').click()
  admin.once('dialog',async d=>{
    expect(d.message()).toContain(`Approve ${name}, device`)
    await d.accept()
  })
  const answer=admin.waitForEvent('download')
  await admin.getByLabel('Request file').setInputFiles(file)
  await guest.getByLabel('Admission file').setInputFiles(await (await answer).path())
  await expect(guest.getByRole('heading',{name:'Hiking'})).toBeVisible()
  await button(admin,'Close').click()
}
async function manualSync(left:Page,right:Page){
  await Promise.all([left,right].map(p=>button(p,'Sync').click()))
  await button(left,'Create offer').click()
  await right.getByLabel('Offer from other device').fill(await left.getByLabel('Your offer').inputValue())
  await button(right,'Create answer').click()
  await left.getByLabel('Answer from other device').fill(await right.getByLabel('Your answer').inputValue())
  await button(left,'Apply answer').click()
}
test('file admissions and admin-free forwarding over manual WebRTC',async({page:admin,browser,browserName})=>{
  test.skip(browserName!=='chromium','Requires browser data channels')
  const bo=await browser.newPage({viewport:{width:390,height:844}})
  const cy=await browser.newPage({viewport:{width:375,height:812}})
  try{
    await create(admin,'Ada')
    await group(admin)
    await add(admin,'Reservation','24.00')
    await enrollByFile(admin,bo,'Bo')
    await enrollByFile(admin,cy,'Cy')
    for(const p of [bo,cy])await expect(p.locator('.item').filter({hasText:'Reservation'})).toHaveCount(1)
    await admin.context().setOffline(true)
    await manualSync(bo,cy)
    await Promise.all([verified(bo,'Cy'),verified(cy,'Bo')])
    await add(cy,'Ferry','45.00')
    await expect(bo.locator('.item').filter({hasText:'Ferry'})).toHaveCount(1)
    await expect(admin.locator('.item').filter({hasText:'Ferry'})).toHaveCount(0)
    await button(bo,'Sync').click()
    await button(bo,'Disconnect').click()
    await button(bo,'Close').click()
    await admin.context().setOffline(false)
    await manualSync(admin,bo)
    await Promise.all([verified(bo,'Ada'),verified(admin,'Bo')])
    await expect(admin.locator('.item').filter({hasText:'Ferry'})).toHaveCount(1)
    await expect(admin.locator('.metrics')).toContainText('15.00')
  }finally{await bo.close();await cy.close()}
})
test('installed shell opens a local encrypted ledger with the network off',async({page:p,context})=>{
  await create(p,'Ada')
  await group(p)
  await p.evaluate(async()=>{
    await navigator.serviceWorker.ready
    if(!navigator.serviceWorker.controller)await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(),{once:true}))
  })
  p.on('requestfailed',req=>console.log('Offline fetch failed',req.url(),req.failure()))
  p.on('pageerror',err=>console.log(err.message))
  await context.setOffline(true)
  await add(p,'Picnic','10.00')
  await p.reload()
  await expect(p.locator('input[name=password]')).toBeVisible()
  await p.getByLabel('Vault password',{exact:true}).fill(pw)
  await expect(p.getByLabel('Vault password',{exact:true})).toHaveValue(pw)
  await button(p,'Unlock').click()
  await expect(p.getByRole('heading',{name:'Overview'})).toBeVisible()
  await expect(p.getByText('Picnic',{exact:false}).first()).toBeVisible()
  expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
test('independent phones join, work offline, reconcile over RTC, settle',async({browser,browserName})=>{
  test.skip(browserName!=='chromium','Real RTC integration runs in Chromium')
  const a=await browser.newPage({viewport:{width:390,height:844}})
  const b=await browser.newPage({viewport:{width:375,height:812}})
  try{
    await create(a,'Ada')
    await group(a)
    await button(a,'Invite').click()
    await button(a,'Generate invitation').click()
    const url=await a.getByLabel('Invitation link').inputValue()
    const pass=await a.getByLabel('Invitation passphrase').inputValue()
    await button(a,'Connect to guest').click()
    await create(b,'Bo',url)
    await b.getByLabel('Invitation passphrase').fill(pass)
    await button(b,'Pair with admin').click()
    await Promise.all([pair(a),pair(b)])
    await button(a,'Approve member').click()
    await Promise.all([verified(a,'Bo'),verified(b,'Ada')])
    await a.reload();await b.reload()
    for(const p of [a,b]){
      await p.context().setOffline(true)
      await p.locator('input[name=password]').fill(pw)
      await button(p,'Unlock').click()
      await p.locator('.item').filter({hasText:'Hiking'}).first().click()
    }
    await add(a,'Cabin','60.00')
    await add(b,'Fuel','20.00')
    await a.locator('.item').filter({hasText:'Cabin'}).first().click()
    await button(a,'Edit expense').click()
    await a.getByLabel('Amount',{exact:true}).fill('80.00')
    await button(a,'Save expense').click()
    for(const p of [a,b]){
      await p.context().setOffline(false)
      await button(p,'Sync').click();await pair(p)
    }
    await Promise.all([verified(a,'Bo'),verified(b,'Ada')])
    for(const p of [a,b]){
      await expect(p.locator('.metrics')).toContainText('30.00')
      await expect(p.locator('.item').filter({hasText:'Fuel'}).first()).toBeVisible()
      await expect(p.locator('.item').filter({hasText:'Cabin'}).first()).toBeVisible()
    }
    await button(b,'Record payment').click()
    await button(b,'Save settlement').click()
    await expect(b.getByText('No outstanding balances.')).toBeVisible()
    for(const p of [a,b])await expect(p.getByText('No outstanding balances.')).toBeVisible()
  }finally{await a.close();await b.close()}
})
