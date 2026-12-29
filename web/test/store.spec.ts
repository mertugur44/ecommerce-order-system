import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
const base = process.env.STORE_TEST_URL!
if (!base || !process.env.ADMIN_PASSWORD) throw new Error('Run npm run test:browser to start the isolated test stack')
test.use({ channel: process.env.CI ? undefined : 'chrome' })
const password = process.env.ADMIN_PASSWORD!
const email = 'buyer@example.com'
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

async function login(page: Page) {
  await page.goto(base + '/#yonetim')
  await page.getByLabel('Parola').fill(password)
  await click(page, 'Giriş yap')
  await expect(page.getByText('Çıkış yap')).toBeVisible()
}

async function checkout(page: Page, outcome: 'success' | 'failure') {
  await page.goto(base)
  await page.getByRole('link', { name: /Yeşil Pamuklu/ }).click()
  await click(page, 'Yeşil · M')
  await click(page, 'Sepete ekle')
  await page.getByText('Sepeti görüntüle').click()
  await page.getByLabel('E-posta').fill(email)
  await click(page, 'Siparişi onayla')
  const id = await page.locator('.code').innerText()
  await expect(page.getByText('Ödeme için sipariş tarihinden itibaren 15 dakikanız var.')).toBeVisible()
  await click(page, outcome === 'success' ? 'Ödemeyi tamamla' : 'Ödemeyi reddet')
  await expect(page.getByRole('heading', { name: outcome === 'success' ? 'Sipariş onaylandı' : 'Ödeme reddedildi' })).toBeVisible()
  return id
}

test('customer checkout, email verification, tracking and admin refund', async ({page}) => {
  const id = await checkout(page, 'success')
  await page.getByText('Sipariş takibi').click()
  await page.getByLabel('Sipariş numarası').fill(id)
  await page.getByLabel('E-posta').fill('other@example.com')
  await click(page, 'Siparişi sorgula')
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('E-posta').fill(email)
  await click(page, 'Siparişi sorgula')
  await expect(page.getByText('Sipariş onaylandı')).toBeVisible()
  await login(page)
  await click(page, 'Siparişler')
  await page.getByRole('button', {name: new RegExp(id)}).click()
  await click(page, 'İade başlat')
  await expect(page.getByRole('heading', {name:'İade edildi'})).toBeVisible()
  await expect(page.getByText('Ödeme iade edildi. Stok geri açıldı.')).toBeVisible()
  await click(page, 'Çıkış yap')
  await expect(page.getByLabel('Parola')).toBeVisible()
})

test('rejected payment releases stock', async ({page}) => {
  await checkout(page, 'failure')
  await expect(page.getByText('Ödeme reddedildi. Siparişiniz iptal edildi.')).toBeVisible()
  await page.getByText('Alışverişe dön').click()
  await page.getByRole('link', {name:/Yeşil Pamuklu/}).click()
  await expect(page.getByRole('button', {name:'Yeşil · M'})).toBeEnabled()
})

test('expired checkout restores stock and shows the same reason in guest tracking and administration', async ({ page }) => {
  await page.goto(base)
  await page.getByRole('link', { name: /Yeşil Pamuklu/ }).click()
  await click(page, 'Yeşil · M')
  await click(page, 'Sepete ekle')
  await page.getByText('Sepeti görüntüle').click()
  await page.getByLabel('E-posta').fill(email)
  await click(page, 'Siparişi onayla')
  const id = await page.locator('.code').innerText()
  await expect(page.getByRole('button', { name: 'Ödemeyi tamamla' })).toBeVisible()
  const project = process.env.STORE_TEST_PROJECT
  if (!project || !/^store-test-[0-9a-f-]{36}$/.test(project) || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new Error('Expected an isolated test order')
  }
  // Age only this fixture. The real expiry worker still makes the transition.
  execFileSync('docker', ['exec', project + '-postgres-1', 'psql', '-U', 'orders', '-d', 'orders',
    '-v', 'ON_ERROR_STOP=1', '-c', `UPDATE orders SET created_at = now() - interval '16 minutes' WHERE id = '${id}'`])
  await expect(page.getByRole('heading', { name: 'Ödeme süresi doldu' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ödemeyi tamamla' })).toHaveCount(0)
  await page.getByText('Sipariş takibi').click()
  await page.getByLabel('Sipariş numarası').fill(id)
  await page.getByLabel('E-posta').fill(email)
  await click(page, 'Siparişi sorgula')
  await expect(page.getByText('15 dakika içinde ödeme yapılmadı. Siparişiniz iptal edildi.')).toBeVisible()
  await login(page)
  await click(page, 'Siparişler')
  const entry = page.getByRole('button', { name: new RegExp(id) })
  await expect(entry).toContainText('Ödeme süresi doldu')
  await entry.click()
  await expect(page.getByRole('heading', { name: 'Ödeme süresi doldu' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'İade başlat' })).toHaveCount(0)
  const product = await (await page.request.get(base + '/api/products/000000000000000000000001')).json()
  expect(product.variants.find((v: { sku: string }) => v.sku === 'TEE-GRN-M').available).toBe(1)
})

test('cancelled tracking recovers from a missing payment and PENDING, then stops at REFUNDED', async ({ page }) => {
  const id = randomUUID()
  const order = { id, email, createdAt: new Date().toISOString(), status: 'IPTAL', items: [], totalKurus: 100 }
  let requests = 0
  await page.route('**/api/orders/track', route => {
    requests++
    const payment = requests === 1 ? undefined : { status: requests === 2 ? 'PENDING' : 'REFUNDED' }
    return route.fulfill({ json: { ...order, payment } })
  })
  await page.goto(base + '/#takip')
  await page.getByLabel('Sipariş numarası').fill(id)
  await page.getByLabel('E-posta').fill(email)
  await click(page, 'Siparişi sorgula')
  await expect(page.locator('.receipt-payment')).toContainText('Şu an gösterilemiyor')
  await expect(page.locator('.receipt-payment')).toContainText('Bekliyor')
  await expect(page.getByText('Geç gelen ödeme iade edildi. Sipariş iptal edildi.')).toBeVisible()
  expect(requests).toBe(3)
})

test('cancelled tracking limits retries and manual refresh starts a new polling window', async ({ page }) => {
  const id = randomUUID()
  const order = { id, email, createdAt: new Date().toISOString(), status: 'IPTAL', items: [], totalKurus: 100 }
  let requests = 0
  await page.route('**/api/orders/track', route => {
    requests++
    const payment = requests === 8 ? { status: 'REFUNDED' } : requests % 2 ? null : { status: 'PENDING' }
    return route.fulfill({ json: { ...order, payment } })
  })
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.goto(base + '/#takip')
  await page.getByLabel('Sipariş numarası').fill(id)
  await page.getByLabel('E-posta').fill(email)
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
  await click(page, 'Siparişi sorgula')
  const payment = page.locator('.receipt-payment')
  await expect(payment).toContainText('Kayıt hazırlanıyor')
  for (const [index, delay] of [1200, 2400, 4800, 9600, 12000].entries()) {
    await page.clock.fastForward(delay)
    await expect(payment).toContainText(index % 2 ? 'Kayıt hazırlanıyor' : 'Bekliyor')
  }
  await page.clock.fastForward(60000)
  expect(requests).toBe(6)
  await click(page, 'Durumu yenile')
  await expect(payment).toContainText('Kayıt hazırlanıyor')
  await page.clock.fastForward(1200)
  await expect(payment).toContainText('İade edildi')
})

test('mobile filtering, one detail request, unavailable options and quantity limits', async ({page}) => {
  await page.setViewportSize({width:390, height:844})
  const detail: string[] = []
  page.on('request', request => {
    if (request.resourceType() === 'fetch' && request.url().includes('/api/products/')) detail.push(request.url())
  })
  await page.goto(base)
  await click(page, 'Giyim')
  await page.getByRole('searchbox').fill('Pamuklu')
  await expect(page.locator('.card')).toHaveCount(1)
  await page.getByRole('link', {name:/Yeşil Pamuklu/}).click()
  await expect(page.getByRole('button', {name:/Yeşil · L/})).toBeDisabled()
  await click(page, 'Yeşil · M')
  await expect(page.getByLabel('Adedi artır')).toBeDisabled()
  await click(page, 'Sepete ekle')
  await expect(page.getByRole('button', {name:'Sepete ekle'})).toBeDisabled()
  expect(detail).toHaveLength(1)
  await page.getByText('Sepeti görüntüle').click()
  await expect(page.getByLabel('Adedi artır')).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('admin creates, edits, reorders images, adjusts stock and publishes', async ({page}) => {
  const sku = 'NEW-' + randomUUID().slice(0, 8).toUpperCase()
  await login(page)
  await click(page, 'Yeni ürün')
  await page.getByLabel('Ürün adı').fill(sku)
  await page.getByLabel('Malzeme').fill('Pamuk')
  await page.getByLabel('Açıklama').fill('Günlük kullanım')
  await page.getByLabel('SKU').fill(sku)
  await page.getByLabel('Fiyat (TL)').fill('129,99')
  await page.getByLabel('Renk').fill('Yeşil')
  await page.getByLabel('Beden').fill('L')
  await click(page, 'Ürünü oluştur')
  await expect(page.getByText('Ürün oluşturuldu.')).toBeVisible()
  await page.getByLabel('Ürün adı').fill(sku + ' Tişört')
  await click(page, 'Değişiklikleri kaydet')
  await expect(page.getByText('Ürün güncellendi.')).toBeVisible()
  for (const file of ['shirt', 'vase']) {
    await page.locator('input[type=file]').setInputFiles('services/product/samples/' + file + '.webp')
    await expect(page.getByText('Görsel yüklendi.')).toBeVisible()
  }
  await page.getByLabel('2. görseli öne taşı').click()
  await expect(page.getByText('Görsel sırası güncellendi.')).toBeVisible()
  await page.getByLabel('1. görseli sil').click()
  await expect(page.getByText('Görsel silindi.')).toBeVisible()
  await page.getByLabel('Stok değişimi').fill('2')
  await click(page, 'Stoku güncelle')
  await expect(page.getByText(sku + ' · 2 adet')).toBeVisible()
  await click(page, 'Yayınla')
  await expect(page.getByText('Ürün yayınlandı.')).toBeVisible()
  await page.getByText('Katalog').click()
  await page.getByRole('searchbox').fill(sku)
  await expect(page.locator('.card').filter({hasText:sku})).toBeVisible()
  await page.getByText('Yönetim').click()
  await page.getByRole('button', {name:new RegExp(sku)}).click()
  await click(page, 'Yayından kaldır')
  await expect(page.getByText('Ürün yayından kaldırıldı.')).toBeVisible()
})

test('customer account registration, session persistence, order history, cross-user isolation, and logout', async ({ browser }) => {
  const ctxA = await browser.newContext()
  const pageA = await ctxA.newPage()
  const emailA = `uye-a-${randomUUID().slice(0, 8)}@example.com`
  const emailB = `uye-b-${randomUUID().slice(0, 8)}@example.com`

  // Register customer A with password validation feedback + confirmation + show/hide toggle
  await pageA.goto(base + '/#hesap')
  await pageA.getByRole('tab', { name: 'Hesap Oluştur' }).click()
  await pageA.getByLabel('Ad', { exact: true }).fill('Selin')
  await pageA.getByLabel('Soyad', { exact: true }).fill('Arslan')
  await pageA.getByLabel('E-posta').fill(emailA)
  await pageA.getByLabel('Parola', { exact: true }).fill('short')
  await pageA.getByLabel('Parola tekrarı', { exact: true }).fill('mismatch')
  await click(pageA, 'Hesap oluştur')
  await expect(pageA.getByRole('alert')).toContainText('gereksinim')

  await pageA.getByLabel('Parola', { exact: true }).fill('UgurTest#2026!')
  await pageA.getByRole('button', { name: 'Parola göster' }).click()
  await expect(pageA.getByLabel('Parola', { exact: true })).toHaveAttribute('type', 'text')
  await pageA.getByLabel('Parola tekrarı', { exact: true }).fill('UgurTest#2026?')
  await click(pageA, 'Hesap oluştur')
  await expect(pageA.getByRole('alert')).toContainText('eşleşmiyor')

  await pageA.getByLabel('Parola tekrarı', { exact: true }).fill('UgurTest#2026!')
  await click(pageA, 'Hesap oluştur')
  await expect(pageA.getByRole('heading', { name: 'ÜYELİK BİLGİLERİM' })).toBeVisible()

  // Update profile and verify persistence across reload
  await pageA.getByLabel('Telefon Numarası').fill('+90 555 234 56 78')
  await click(pageA, 'Kaydet')
  await expect(pageA.getByText('Bilgileriniz güncellendi.')).toBeVisible()
  await pageA.reload()
  await expect(pageA.getByLabel('Telefon Numarası')).toHaveValue('+90 555 234 56 78')

  // Customer A places an order, settles as failure so stock is released for future runs, and inspects it in SİPARİŞLERİM
  await pageA.goto(base)
  await pageA.getByRole('link', { name: /Yeşil Pamuklu/ }).click()
  await click(pageA, 'Yeşil · M')
  await click(pageA, 'Sepete ekle')
  await pageA.getByText('Sepeti görüntüle').click()
  await expect(pageA.getByLabel('E-posta')).toHaveValue(emailA)
  await click(pageA, 'Siparişi onayla')
  const orderIdA = await pageA.locator('.code').innerText()
  await click(pageA, 'Ödemeyi reddet')
  await expect(pageA.getByRole('heading', { name: 'Ödeme reddedildi' })).toBeVisible()

  await pageA.goto(base + '/#hesap')
  await click(pageA, 'SİPARİŞLERİM')
  const entry = pageA.getByRole('button', { name: new RegExp(orderIdA) })
  await expect(entry).toContainText('Ödeme reddedildi')
  await pageA.route('**/api/account/orders/' + orderIdA, async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), payment: undefined } })
  }, { times: 1 })
  await entry.click()
  await expect(pageA.getByRole('heading', { name: 'SİPARİŞ DETAYI' })).toBeVisible()
  await expect(pageA.locator('.code')).toHaveText(orderIdA)
  await expect(pageA.locator('.receipt-payment')).toContainText('Şu an gösterilemiyor')
  await expect(pageA.locator('.receipt-payment')).toContainText('Reddedildi')
  await expect(pageA.getByText('Ödeme reddedildi. Siparişiniz iptal edildi.')).toBeVisible()

  // Separate customer B registers and cannot access customer A's order
  const ctxB = await browser.newContext()
  const pageB = await ctxB.newPage()
  await pageB.goto(base + '/#hesap')
  await pageB.getByRole('tab', { name: 'Hesap Oluştur' }).click()
  await pageB.getByLabel('Ad', { exact: true }).fill('Kerem')
  await pageB.getByLabel('Soyad', { exact: true }).fill('Yılmaz')
  await pageB.getByLabel('E-posta').fill(emailB)
  await pageB.getByLabel('Parola', { exact: true }).fill('UgurTest#2027!')
  await pageB.getByLabel('Parola tekrarı', { exact: true }).fill('UgurTest#2027!')
  await click(pageB, 'Hesap oluştur')
  await expect(pageB.getByRole('heading', { name: 'ÜYELİK BİLGİLERİM' })).toBeVisible()
  const crossStatus = await pageB.evaluate(async id => (await fetch('/api/account/orders/' + id)).status, orderIdA)
  expect(crossStatus).toBe(404)

  // A failed logout can be retried without losing the active session.
  await pageA.route('**/api/auth/logout', route => route.fulfill({ status: 503 }), { times: 1 })
  await click(pageA, 'Çıkış Yap')
  await expect(pageA.getByRole('alert')).toContainText('Çıkış doğrulanamadı')
  await click(pageA, 'Çıkış Yap')
  await expect(pageA.getByRole('tab', { name: 'Giriş Yap' })).toBeVisible()
  const afterLogout = await pageA.evaluate(async () => (await fetch('/api/account/me')).status)
  expect(afterLogout).toBe(401)
  await pageA.goBack()
  await expect(pageA).toHaveURL(/#odeme$/)
  await expect(pageA.getByRole('heading', { name: 'SİPARİŞ TAKİBİ' })).toBeVisible()
  await expect(pageA.locator('.code')).toHaveCount(0)
  await expect(pageA.getByLabel('E-posta')).toHaveValue('')
  await pageA.goForward()
  await pageA.getByLabel('E-posta').fill(emailB)
  await pageA.getByLabel('Parola', { exact: true }).fill('UgurTest#2027!')
  await click(pageA, 'Giriş yap')
  await expect(pageA.getByText(emailB)).toBeVisible()
  await pageA.goBack()
  await expect(pageA.getByRole('heading', { name: 'SİPARİŞ TAKİBİ' })).toBeVisible()
  await expect(pageA.locator('.code')).toHaveCount(0)

  await ctxA.close()
  await ctxB.close()
})

test('multi-color variant switches displayed photo and orders reserve independent variant stock', async ({ page }) => {
  await page.goto(base + '/#urun/000000000000000000000005')
  const mainImg = page.locator('.photo--detail img')
  await expect(mainImg).toBeVisible()
  const oliveSrc = await mainImg.getAttribute('src')
  await click(page, 'Lacivert')
  await expect(mainImg).not.toHaveAttribute('src', oliveSrc!)

  await click(page, 'Lacivert · M')
  const stockBefore = await page.locator('.stock-note').innerText()
  await click(page, 'Sepete ekle')
  await page.getByText('Sepeti görüntüle').click()
  await page.getByLabel('E-posta').fill(email)
  await click(page, 'Siparişi onayla')
  const coatOrderId = await page.locator('.code').innerText()
  await click(page, 'Ödemeyi tamamla')
  await expect(page.getByText('Sipariş onaylandı')).toBeVisible()

  // Verify stock decremented for Lacivert · M while Zeytin · M remains unaffected
  await page.goto(base + '/#urun/000000000000000000000005')
  await click(page, 'Lacivert')
  await click(page, 'Lacivert · M')
  await expect(page.locator('.stock-note')).not.toHaveText(stockBefore)
  await click(page, 'Zeytin')
  await click(page, 'Zeytin · M')
  await expect(page.locator('.stock-note')).toContainText('Stokta')

  // Refund via admin and verify Lacivert · M stock is restored
  await login(page)
  await click(page, 'Siparişler')
  await page.getByRole('button', { name: new RegExp(coatOrderId) }).click()
  await click(page, 'İade başlat')
  await expect(page.getByRole('heading', { name: 'İade edildi' })).toBeVisible()
  await page.goto(base + '/#urun/000000000000000000000005')
  await click(page, 'Lacivert')
  await click(page, 'Lacivert · M')
  await expect(page.locator('.stock-note')).toHaveText(stockBefore)
})
