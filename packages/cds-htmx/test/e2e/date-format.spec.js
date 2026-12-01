// Dates and times in the browser's locale and time zone, in the launchpad sandbox: what the Fiori elements Manage Catalogs app
// (`app/manage-catalogs`, the reference) shows for the same data.
const { test, expect } = require('@playwright/test')

const FLP = '/flp-htmx/flpSandbox.html'
const START = { timeout: 120000 } // the sandbox loads UI5 from its CDN
const CATALOG = '40aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

test.use({ locale: 'en-US', timezoneId: 'Asia/Kolkata' })

test.describe('dates and times (htmx Manage Catalogs)', () => {
  test('the List Report: table cells, a time without seconds, Common.Timezone with the zone\'s name', async ({ page }) => {
    await page.goto(`${FLP}#Catalogs-manageHtmx`)
    const row = page.locator('#lr-table-body tr', { hasText: 'Library of Congress' })
    for (const text of ['Apr 24, 1800', /8:30\sAM/, /Jan 15, 2026, 7:35:09\sPM/, /Jul 1, 2026, 6:30:00\sPM Americas, New York/]) {
      await expect(row).toContainText(text, START)
    }
  })

  test('the Object Page: header and form, and the read-only dates of a draft', async ({ page, request }) => {
    await request.delete(`/admin/Catalogs(ID=${CATALOG},IsActiveEntity=false)`) // one left over has no Edit button
    await page.goto(`${FLP}#Catalogs-manageHtmx&/Catalogs(ID='${CATALOG}',IsActiveEntity=true)`)
    await expect(page.locator('#op-hfacet--Published')).toContainText(/Jan 15, 2026, 7:35:09\sPM/)
    await expect(page.locator('#op-field--Dates--opensAt')).toContainText(/8:30:00\sAM/)
    await expect(page.locator('#op-field--Dates--reviewZone')).toContainText('Americas, New York')
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await expect(page.locator('#op-field--Dates--publishedAt input')).toHaveValue(/^Jan 15, 2026, 7:35:09\sPM$/)
    await expect(page.locator('#op-field--Dates--openedOn input')).toHaveAttribute('placeholder', /^e\.g\. Dec 31, \d{4}$/)
    await expect(page.locator('#op-field--Dates--createdAt')).toContainText(/Nov 3, 2025, 2:30:00\sPM/)
    await request.delete(`/admin/Catalogs(ID=${CATALOG},IsActiveEntity=false)`)
  })
})

// Editing, in the app on its own: what the Fiori elements inputs accept, say and send.
test.describe('date and time editing (htmx Manage Catalogs)', () => {
  const APP = '/manage-catalogs-htmx/webapp/index.html'
  const draft = `/admin/Catalogs(ID=${CATALOG},IsActiveEntity=false)`
  const input = (page, name) => page.locator(`[data-hf-field="${name}"] input`)
  const message = (page, name) => page.locator(`[data-hf-field="${name}"] .hf-field__message`)
  const stored = async (request, name) => (await (await request.get(`${draft}?$select=${name}`)).json())[name]
  const type = async (page, name, text) => {
    await input(page, name).fill(text)
    await input(page, name).press('Tab')
  }

  test.beforeEach(async ({ page, request }) => {
    await request.delete(draft)
    await page.goto(`${APP}#/Catalogs(ID='${CATALOG}',IsActiveEntity=true)`)
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click(START)
    await expect(input(page, 'openedOn')).toBeVisible()
  })
  test.afterEach(async ({ request }) => { await request.delete(draft) })

  test('typed values are read as the locale writes them and shown in its form', async ({ page, request }) => {
    await type(page, 'openedOn', '2026-03-04')
    await expect(input(page, 'openedOn')).toHaveValue('Mar 4, 2026')
    await type(page, 'opensAt', '21:45')
    await expect(input(page, 'opensAt')).toHaveValue(/^9:45:00\sPM$/)
    await type(page, 'publishedAt', 'Jan 5, 2026, 9:15:00 PM')
    await expect.poll(() => stored(request, 'publishedAt')).toBe('2026-01-05T15:45:00Z')
    await type(page, 'reviewedAt', 'Jul 3, 2026, 10:00:00 AM') // in the zone of the object, New York
    await expect.poll(() => stored(request, 'reviewedAt')).toBe('2026-07-03T14:00:00Z')
    await type(page, 'reviewZone', 'Asia/Singapore')
    await expect(input(page, 'reviewZone')).toHaveValue('Asia, Singapore')
    await expect(input(page, 'reviewedAt')).toHaveValue(/^Jul 3, 2026, 10:00:00\sPM$/)
    expect(await stored(request, 'openedOn')).toBe('2026-03-04')
    expect(await stored(request, 'opensAt')).toBe('21:45:00')
  })

  test('an invalid value has FE\'s message, stays as typed and keeps the draft from being saved', async ({ page, request }) => {
    await type(page, 'openedOn', 'Feb 30, 2026')
    await expect(message(page, 'openedOn')).toHaveText(/^Enter a valid date in the following format: Dec 31, \d{4}$/)
    await expect(input(page, 'openedOn')).toHaveValue('Feb 30, 2026')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.locator('.hf-msg-popover')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
    expect(await stored(request, 'openedOn')).toBe('1800-04-24')
    await type(page, 'openedOn', 'May 5, 2026')
    await expect(message(page, 'openedOn')).toHaveText('')
    // Save straight from the input: it waits for the value to be read
    await input(page, 'openedOn').fill('abc')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(message(page, 'openedOn')).toContainText('Enter a valid date')
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
  })

  test('the pickers: a calendar for a day, a clock with OK for a time, both for a date-time', async ({ page, request }) => {
    const popup = page.locator('.hf-datepop--field')
    const open = name => page.locator(`[data-hf-field="${name}"] [data-hf-picker-open]`).click()
    const day = n => popup.locator('.hf-datepop__day:not(.is-other)', { hasText: new RegExp(`^${n}$`) }).click()
    await open('openedOn')
    await day(17)
    await expect(popup).toHaveCount(0)
    await expect(input(page, 'openedOn')).toHaveValue('Apr 17, 1800')
    await expect.poll(() => stored(request, 'openedOn')).toBe('1800-04-17')

    await open('publishedAt')
    await day(20)
    await popup.locator('.hf-clock__mark', { hasText: /^4$/ }).click()
    await popup.locator('.hf-clock__mark', { hasText: /^45$/ }).click()
    await popup.getByRole('button', { name: 'OK' }).click()
    await expect(input(page, 'publishedAt')).toHaveValue(/^Jan 20, 2026, 4:45:09\sPM$/)
    await expect.poll(() => stored(request, 'publishedAt')).toBe('2026-01-20T11:15:09Z')

    await open('opensAt')
    await popup.getByRole('button', { name: 'Cancel' }).click()
    await expect(popup).toHaveCount(0)
    await input(page, 'opensAt').press('F4')
    await expect(popup.locator('.hf-clock')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
  })

  test('the date filters of the List Report', async ({ page }) => {
    await page.goto('about:blank')
    await page.goto(APP)
    const filter = name => page.locator(`[data-hf-filter="${name}"] input[type=text]`)
    const rows = page.locator('#lr-table-body tr')
    const search = async (name, text) => {
      await filter(name).fill(text)
      await filter(name).press('Tab')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
    }
    await expect(rows).toHaveCount(2, START)
    await search('openedOn', 'Apr 24, 1800')
    await expect(rows).toHaveCount(1)
    await search('openedOn', '')
    await expect(rows).toHaveCount(2)
    await search('indexedAt', 'Jan 15, 2026, 7:35:09 PM')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Library of Congress')
    await search('indexedAt', '')
    await page.locator('[data-hf-filter="openedOn"] .hf-date-range__icon').click()
    await expect(page.locator('.hf-datepop [role=option]')).toHaveCount(12) // a single day: FE's single-day choices only
    await page.locator('.hf-datepop').getByRole('option', { name: 'Today', exact: true }).click()
    await page.getByRole('button', { name: 'Go', exact: true }).click()
    await expect(page.locator('#lr-count')).toHaveText('0')
    await expect.poll(() => decodeURIComponent(page.url())).toMatch(/f\.openedOn=today$/)
  })
})
