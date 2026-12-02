// The Object Page on a phone and on a desktop, against the Fiori elements Manage Catalogs app (`app/manage-catalogs`).
const { test, expect } = require('@playwright/test')

const PAGE = "/manage-catalogs-htmx/webapp/index.html#/Catalogs(ID='40aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',IsActiveEntity=true)"
const START = { timeout: 120000 }

test.describe('Object Page header and sections', () => {
  test('on a phone only Edit is shown, Delete is in the "..." menu, and the page does not scroll sideways', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto(PAGE)
    const actions = page.locator('.hf-op-title__actions')
    await expect(actions.getByRole('button', { name: 'Edit', exact: true })).toBeVisible(START)
    await expect(actions.getByRole('button', { name: 'Delete', exact: true })).toBeHidden()
    await actions.getByRole('button', { name: 'More' }).click()
    await expect(actions.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(actions.getByRole('button', { name: 'Delete', exact: true })).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    // titles in line with the cards, a card with 12px of padding
    const box = async selector => (await page.locator(selector).first().boundingBox()).x
    expect(await box('.hf-op-content .hf-section__title')).toBe(await box('.hf-op-content .hf-section__card'))
  })

  test('on a desktop both are shown, without the menu', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(PAGE)
    const actions = page.locator('.hf-op-title__actions')
    await expect(actions.getByRole('button', { name: 'Edit', exact: true })).toBeVisible(START)
    await expect(actions.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    await expect(actions.getByRole('button', { name: 'More' })).toBeHidden()
  })

  test('the header content collapses and expands', async ({ page }) => {
    await page.goto(PAGE)
    const content = page.locator('.hf-op-header__content')
    await expect(content).toBeVisible(START)
    await expect(content.locator('.hf-field--datapoint .hf-field__label-text')).toHaveText('Published At')
    await page.getByRole('button', { name: 'Collapse Header' }).click()
    await expect(content).toBeHidden()
    await page.getByRole('button', { name: 'Expand Header' }).click()
    await expect(content).toBeVisible()
  })
})

test.describe('table toolbars on a phone', () => {
  test.use({ viewport: { width: 375, height: 800 } })

  test('the List Report keeps Create and Delete and puts the rest in the "..." menu; the page does not scroll sideways', async ({ page }) => {
    await page.goto('/manage-books-htmx/webapp/index.html')
    const toolbar = page.locator('#lr-toolbar')
    await expect(toolbar.getByRole('button', { name: 'Create', exact: true })).toBeVisible(START)
    await expect(toolbar.getByRole('button', { name: 'View Settings' })).toBeHidden()
    await toolbar.getByRole('button', { name: 'More' }).click()
    await expect(toolbar.getByRole('button', { name: 'View Settings' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  })

  test('a table section has only the "..." menu, with its search in it; the header gives up its content when the page scrolls', async ({ page }) => {
    await page.goto(PAGE)
    const content = page.locator('.hf-op-header__content')
    await expect(content).toBeVisible(START)
    await page.mouse.wheel(0, 600)
    await expect(content).toBeHidden()
    const toolbar = page.locator('.hf-table-toolbar--section')
    await expect(toolbar.getByRole('button', { name: 'More' })).toBeVisible()
    await expect(toolbar.getByPlaceholder('Search')).toBeHidden()
    await toolbar.getByRole('button', { name: 'More' }).click()
    await toolbar.getByPlaceholder('Search').fill('Sci') // typing keeps the menu open
    await expect(toolbar.getByPlaceholder('Search')).toBeVisible()
  })
})

test.describe('between phone and desktop', () => {
  test('a table toolbar moves its items into the "..." menu one by one, from the end, as the width shrinks', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 })
    await page.goto(PAGE)
    const toolbar = page.locator('.hf-table-toolbar--section')
    const more = toolbar.getByRole('button', { name: 'More' })
    const search = toolbar.getByPlaceholder('Search')
    const settings = toolbar.getByRole('button', { name: 'View Settings' })
    const copy = toolbar.getByRole('button', { name: 'Copy to Clipboard' })
    await expect(settings).toBeVisible(START)
    await expect(more).toBeHidden()
    await page.setViewportSize({ width: 520, height: 800 })
    await expect(more).toBeVisible()
    await expect(copy).toBeVisible()
    await expect(settings).toBeHidden()
    await page.setViewportSize({ width: 450, height: 800 })
    await expect(copy).toBeHidden()
    await expect(search).toBeVisible()
    await page.setViewportSize({ width: 1000, height: 800 })
    await expect(settings).toBeVisible()
    await expect(more).toBeHidden()
  })

  test('forms have FE\'s columns: 1 below a width of 600px, 3 from 600, 4 from 1024', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 })
    await page.goto(PAGE)
    const columns = () => page.locator('[id^="op-field--Dates--"]').evaluateAll(fields => new Set(fields.map(f => Math.round(f.getBoundingClientRect().left))).size)
    await expect(page.locator('#op-field--Dates--opensAt')).toBeVisible(START)
    for (const [width, count] of [[600, 1], [700, 3], [1000, 3], [1200, 4]]) {
      await page.setViewportSize({ width, height: 800 })
      await expect.poll(columns, { message: `${width}px` }).toBe(count)
    }
  })

  test('the arrow of a header the scrolling took away expands it again', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 700 })
    await page.goto(PAGE)
    const content = page.locator('.hf-op-header__content')
    await expect(content).toBeVisible(START)
    await page.mouse.move(400, 500)
    await page.mouse.wheel(0, 500)
    await expect(content).toBeHidden()
    await page.getByRole('button', { name: 'Expand Header' }).click()
    await expect(content).toBeVisible()
    await page.getByRole('button', { name: 'Collapse Header' }).click()
    await expect(content).toBeHidden()
    await expect(page.getByRole('button', { name: 'Expand Header' })).toBeVisible()
  })
})
