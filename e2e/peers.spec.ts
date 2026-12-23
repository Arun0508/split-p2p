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
async function verified(p:Page,name:string){
  await expect(p.getByText('Verified with '+name,{exact:false})).toBeVisible()
}
async function invite(admin:Page){
  await button(admin,'Invite').click()
  await button(admin,'Generate invitation').click()
  await expect(admin.getByRole('img',{name:'Invitation QR code'})).toBeVisible()
  return admin.getByLabel('Invitation link').inputValue()
}
// One link is all the guest needs; both phones find each other on their own.
async function enroll(admin:Page,guest:Page,name:string){
  const url=await invite(admin)
  await create(guest,name,url)
  await button(guest,'Join').click()
  await button(admin,'Approve member').click()
  await Promise.all([verified(admin,name),verified(guest,'Ada')])
  await button(admin,'Disconnect').click()
  await button(admin,'Close').click()
  await button(guest,'View group').click()
  await expect(guest.getByRole('heading',{name:'Hiking'})).toBeVisible()
}
async function sync(p:Page){
  await button(p,'Sync').click()
  await expect(p.getByRole('dialog',{name:'Sync'})).toBeVisible()
}
test('link invitations and admin-free forwarding through automatic meeting',async({page:admin,browser,browserName})=>{
  test.skip(browserName!=='chromium','Requires browser data channels')
  const bo=await browser.newPage({viewport:{width:390,height:844}})
  const cy=await browser.newPage({viewport:{width:375,height:812}})
  try{
    await create(admin,'Ada')
    await group(admin)
    await add(admin,'Reservation','24.00')
    await enroll(admin,bo,'Bo')
    await enroll(admin,cy,'Cy')
    for(const p of [bo,cy])await expect(p.locator('.item').filter({hasText:'Reservation'})).toHaveCount(1)
    await admin.context().setOffline(true)
    await Promise.all([sync(bo),sync(cy)])
    await Promise.all([verified(bo,'Cy'),verified(cy,'Bo')])
    for(const p of [bo,cy])await button(p,'View group').click()
    await add(cy,'Ferry','45.00')
    await expect(bo.locator('.item').filter({hasText:'Ferry'})).toHaveCount(1)
    await expect(admin.locator('.item').filter({hasText:'Ferry'})).toHaveCount(0)
    await sync(cy)
    await button(cy,'Disconnect').click()
    await sync(bo)
    await admin.context().setOffline(false)
    await sync(admin)
    await Promise.all([verified(bo,'Ada'),verified(admin,'Bo')])
    await button(admin,'View group').click()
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
    const url=await invite(a)
    await create(b,'Bo',url)
    await button(b,'Join').click()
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
      await sync(p)
    }
    await Promise.all([verified(a,'Bo'),verified(b,'Ada')])
    for(const p of [a,b])await button(p,'View group').click()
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
