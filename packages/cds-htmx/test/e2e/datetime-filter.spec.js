const { test, expect } = require('@playwright/test')

// admin Books.createdAt is a date-time range filter (manage-authors-htmx annotation.xml); the browser runs at UTC+8
test.use({ timezoneId: 'Asia/Singapore', locale: 'en-US' })

const count = page => page.locator('#lr-count')
const input = page => page.locator('[data-hf-filter="createdAt"] .hf-date-range__text')
const from = page => page.locator('input[name="f.createdAt.ge"]')
const to = page => page.locator('input[name="f.createdAt.le"]')
const go = page => page.getByRole('button', { name: 'Go' }).click()
const choose = async (page, name) => {
  await page.locator('[data-hf-filter="createdAt"] .hf-date-range__icon').click()
  await page.locator('.hf-datepop').getByRole('option', { name, exact: true }).click()
}

test.describe('date-time filter', () => {
  test('a typed range is read in the time zone of the browser, and a reload shows it again', async ({ page }) => {
    await page.goto('/htmx/admin/Books')
    await expect(count(page)).toHaveText('1,005')

    await input(page).fill('Jan 1, 2000, 8:00:00 AM - Jan 2, 2000, 8:00:00 AM')
    await input(page).press('Tab')
    await go(page)
    await expect(count(page)).toHaveText('0')

    await page.reload()
    await expect(input(page)).toHaveValue('Jan 1, 2000, 8:00:00 AM - Jan 2, 2000, 8:00:00 AM')
    await expect(count(page)).toHaveText('0')

    await input(page).fill('')
    await input(page).press('Tab')
    await go(page)
    await expect(count(page)).toHaveText('1,005')
  })

  test('a picked From / To (Date and Time) goes to the server as UTC instants', async ({ page }) => {
    await page.goto('/htmx/admin/Books')
    await choose(page, 'From / To (Date and Time)')
    const popup = page.locator('.hf-datepop')
    await expect(popup.locator('.hf-datepop__moment')).toHaveCount(2)
    await popup.getByRole('button', { name: 'Apply' }).click()
    const picked = await from(page).inputValue()
    await go(page)
    const utc = new Date(`${picked}+08:00`).toISOString()
    await expect.poll(() => decodeURIComponent(page.url())).toContain(`f.createdAt.ge=${utc}`)
    await page.reload()
    await expect(from(page)).toHaveValue(picked)
    await expect(to(page)).toHaveValue(picked)
  })

  test('the Last X choices count minutes and hours too; sorting keeps the filter', async ({ page }) => {
    await page.goto('/htmx/admin/Books')
    await choose(page, 'Last X Minutes / Hours / Days / Weeks / Months / Quarters / Years')
    await page.locator('.hf-datepop select').selectOption('minute')
    await page.locator('.hf-datepop').getByRole('button', { name: 'Apply' }).click()
    await expect(input(page)).toHaveValue('Last 1 Minutes')
    await input(page).fill('Jan 1, 2000, 8:00:00 AM')
    await input(page).press('Tab')
    await go(page)
    await expect(count(page)).toHaveText('0')
    await page.locator('thead th.hf-th').first().click()
    await page.locator('.hf-colmenu').getByRole('menuitem', { name: 'Sort Ascending' }).click()
    await expect(count(page)).toHaveText('0') // not 1,005: the filter survived the sort
  })
})
