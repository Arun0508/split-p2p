import { expect, test, type Page } from '@playwright/test'

function controls(page: Page) {
  return {
    click: (name: string) => page.getByRole('button', { name, exact: true }).click(),
    fill: (name: string, value: string) => page.getByLabel(name, { exact: true }).fill(value),
    overview: page.getByRole('heading', { name: 'Overview', exact: true }),
  }
}

test('create a local vault, lock it, and restore an encrypted download in a fresh browser', async ({ page, browser }) => {
  const local = controls(page)
  const password = 'lime tea 1'
  const backupPassword = 'separate backup phrase'
  const newPassword = 'fresh vault phrase'
  await page.goto('./')
  await local.click('Get started')
  await page.getByRole('radio', { name: 'Fox' }).check()
  await local.fill('Display name', 'River Quinn')
  await local.fill('Device label', 'First phone')
  await local.click('Continue')
  await local.fill('Vault password', password)
  await local.fill('Confirm vault password', 'different phrase')
  await local.click('Create vault')
  await expect(page.getByRole('alert')).toContainText('don’t match')
  await local.fill('Confirm vault password', password)
  await local.click('Create vault')
  await expect(local.overview).toBeVisible()

  await local.click('Lock')
  await expect(page.getByLabel('Vault password', { exact: true })).toBeVisible()
  await page.reload()
  await local.fill('Vault password', 'not the password')
  await local.click('Unlock')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore backup' })).toHaveCount(0)
  await local.fill('Vault password', password)
  await local.click('Unlock')
  await expect(local.overview).toBeVisible()

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'storage', {configurable:true, value:{
      persisted: async () => false, persist: async () => false,
      estimate: async () => ({quota:10485760, usage:7340032}),
    }})
  })
  await local.click('Backups')
  await page.getByText('Browser storage', {exact:true}).click()
  await expect(page.getByText('About 3 MiB available for this site.')).toBeVisible()
  await local.click('Request persistent storage')
  await expect(page.getByText(/Persistent storage was not granted/)).toBeVisible()
  await local.fill('Backup password', backupPassword)
  await local.fill('Confirm backup password', backupPassword)
  const download = page.waitForEvent('download')
  await local.click('Download backup')
  const file = await download
  const chunks: Buffer[] = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk)
  const buffer = Buffer.concat(chunks)
  expect(buffer.toString()).not.toContain('River Quinn')
  expect(buffer.toString()).not.toContain(backupPassword)

  const fresh = await browser.newContext()
  try {
    const other = await fresh.newPage()
    const restored = controls(other)
    await other.goto(page.url())
    await restored.click('Restore backup')
    await other.getByLabel('Backup file', { exact: true }).setInputFiles({
      name: file.suggestedFilename(), mimeType: 'application/json', buffer,
    })
    await restored.fill('Backup password', password)
    await restored.fill('Device label', 'Second phone')
    await restored.fill('New vault password', newPassword)
    await restored.fill('Confirm new vault password', newPassword)
    await restored.click('Restore vault')
    await expect(other.getByRole('alert')).toBeVisible()
    await restored.fill('Backup password', backupPassword)
    await restored.click('Restore vault')
    await expect(restored.overview).toBeVisible()
    await restored.click('Lock')
    await restored.fill('Vault password', newPassword)
    await restored.click('Unlock')
    await expect(restored.overview).toBeVisible()
  } finally {
    await fresh.close()
  }
})
