import React from 'react'
import { api, categories, message, type Category, type Product, type Variant } from './model.js'

type VariantDraft = {
  key: number
  sku: string
  price: string
  color: string
  size: string
  shoeSize: string
  width: string
  height: string
  depth: string
}

type VariantPayload =
  | { sku: string; priceKurus: number; color: string; size: string }
  | { sku: string; priceKurus: number; color: string; shoeSize: number }
  | {
      sku: string
      priceKurus: number
      color: string
      dimensionsCm: { width: number; height: number; depth: number }
    }

type ProductPayload = {
  name: string
  category: Category
  description: string
  material: string
  variants: VariantPayload[]
}

type BusyAction = 'save' | 'publish' | 'image' | null

const CATEGORY_KEYS: Category[] = ['clothing', 'footwear', 'home']

function isCategory(value: string): value is Category {
  return value === 'clothing' || value === 'footwear' || value === 'home'
}

function formatKurusToTl(priceKurus: number): string {
  const safe = Math.max(0, Math.trunc(priceKurus))
  const lira = Math.floor(safe / 100)
  const kurus = safe % 100
  return `${lira}.${String(kurus).padStart(2, '0')}`
}

function parsePriceToKurus(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const [liraPart = '', kurusPart = ''] = normalized.split('.')
  const kurus = Number(liraPart) * 100 + Number(kurusPart.padEnd(2, '0'))
  if (!Number.isSafeInteger(kurus) || kurus <= 0) return null
  return kurus
}

function parseShoeSize(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.')
  if (!/^\d+(?:\.(?:0+|50*))?$/.test(normalized)) return null
  const value = Number(normalized)
  if (!Number.isFinite(value) || value < 15 || value > 55) return null
  return value
}

function parsePositiveNumber(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  if (!Number.isFinite(value) || value <= 0) return null
  return value
}

function emptyVariant(key: number): VariantDraft {
  return {
    key,
    sku: '',
    price: '',
    color: '',
    size: '',
    shoeSize: '',
    width: '',
    height: '',
    depth: '',
  }
}

function variantToDraft(variant: Variant, key: number): VariantDraft {
  return {
    key,
    sku: variant.sku,
    price: formatKurusToTl(variant.priceKurus),
    color: variant.color,
    size: variant.size ?? '',
    shoeSize: variant.shoeSize !== undefined ? String(variant.shoeSize) : '',
    width: variant.dimensionsCm ? String(variant.dimensionsCm.width) : '',
    height: variant.dimensionsCm ? String(variant.dimensionsCm.height) : '',
    depth: variant.dimensionsCm ? String(variant.dimensionsCm.depth) : '',
  }
}

function productToVariantDrafts(product: Product | null, startKey: number): VariantDraft[] {
  if (!product || product.variants.length === 0) return [emptyVariant(startKey)]
  return product.variants.map((variant, index) => variantToDraft(variant, startKey + index))
}

export function ProductEditor({
  product,
  saved,
  close,
}: {
  product: Product | null
  saved: (product: Product) => void
  close: () => void
}) {
  const [current, setCurrent] = React.useState<Product | null>(product)
  const [name, setName] = React.useState(product?.name ?? '')
  const [category, setCategory] = React.useState<Category>(product?.category ?? 'clothing')
  const [material, setMaterial] = React.useState(product?.material ?? '')
  const [description, setDescription] = React.useState(product?.description ?? '')
  const [variants, setVariants] = React.useState<VariantDraft[]>(() =>
    productToVariantDrafts(product, 1),
  )
  const [busyAction, setBusyAction] = React.useState<BusyAction>(null)
  const [error, setError] = React.useState('')
  const [status, setStatus] = React.useState('')

  const nextKeyRef = React.useRef(Math.max(1, product?.variants.length ?? 0) + 1)
  const busyRef = React.useRef(false)
  const busy = busyAction !== null

  function syncForm(next: Product) {
    setName(next.name)
    setCategory(next.category)
    setMaterial(next.material)
    setDescription(next.description)
    const startKey = nextKeyRef.current
    const drafts = productToVariantDrafts(next, startKey)
    nextKeyRef.current = startKey + drafts.length
    setVariants(drafts)
  }

  function updateVariant(key: number, field: keyof Omit<VariantDraft, 'key'>, value: string) {
    setVariants((prev) =>
      prev.map((item) => (item.key === key ? { ...item, [field]: value } : item)),
    )
  }

  function addVariant() {
    const key = nextKeyRef.current++
    setVariants((prev) => [...prev, emptyVariant(key)])
  }

  function removeVariant(key: number) {
    setVariants((prev) => (prev.length <= 1 ? prev : prev.filter((item) => item.key !== key)))
  }

  function buildPayload(): ProductPayload | string {
    const cleanName = name.trim()
    const cleanMaterial = material.trim()
    const cleanDescription = description.trim()

    if (!cleanName) return 'Ürün adı zorunludur.'
    if (!isCategory(category)) return 'Geçerli bir kategori seçin.'
    if (!cleanMaterial) return 'Malzeme alanı zorunludur.'
    if (!cleanDescription) return 'Açıklama alanı zorunludur.'
    if (variants.length === 0) return 'En az bir varyant eklemelisiniz.'

    const seenSkus = new Set<string>()
    const payloadVariants: VariantPayload[] = []

    for (let index = 0; index < variants.length; index++) {
      const item = variants[index]
      if (!item) continue
      const rowNo = index + 1
      const sku = item.sku.trim().toUpperCase()
      const color = item.color.trim()
      const priceKurus = parsePriceToKurus(item.price)

      if (!sku) return `${rowNo}. varyant için SKU zorunludur.`
      if (seenSkus.has(sku)) return `${rowNo}. varyantın SKU kodu benzersiz olmalıdır.`
      seenSkus.add(sku)

      if (priceKurus === null) {
        return `${rowNo}. varyant için pozitif ve geçerli bir TL fiyatı girin (en fazla 2 ondalık basamak).`
      }
      if (!color) return `${rowNo}. varyant için renk zorunludur.`

      if (category === 'clothing') {
        const size = item.size.trim()
        if (!size) return `${rowNo}. varyant için beden zorunludur.`
        payloadVariants.push({ sku, priceKurus, color, size })
      } else if (category === 'footwear') {
        const shoeSize = parseShoeSize(item.shoeSize)
        if (shoeSize === null) {
          return `${rowNo}. varyant için ayakkabı numarası 15 ile 55 arasında, 0,5 adımlı olmalıdır.`
        }
        payloadVariants.push({ sku, priceKurus, color, shoeSize })
      } else {
        const width = parsePositiveNumber(item.width)
        const height = parsePositiveNumber(item.height)
        const depth = parsePositiveNumber(item.depth)
        if (width === null || height === null || depth === null) {
          return `${rowNo}. varyant için genişlik, yükseklik ve derinlik pozitif sayı olmalıdır.`
        }
        payloadVariants.push({
          sku,
          priceKurus,
          color,
          dimensionsCm: { width, height, depth },
        })
      }
    }

    return {
      name: cleanName,
      category,
      description: cleanDescription,
      material: cleanMaterial,
      variants: payloadVariants,
    }
  }

  async function runBusy(action: Exclude<BusyAction, null>, task: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusyAction(action)
    setError('')
    setStatus('')
    try {
      await task()
    } catch (err) {
      setError(message(err))
    } finally {
      busyRef.current = false
      setBusyAction(null)
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyRef.current) return
    const result = buildPayload()
    if (typeof result === 'string') {
      setStatus('')
      setError(result)
      return
    }
    const existingId = current?.id ?? null
    await runBusy('save', async () => {
      const updated = existingId
        ? await api<Product>(`/admin/products/${encodeURIComponent(existingId)}`, 'PUT', result)
        : await api<Product>('/admin/products', 'POST', result)
      setCurrent(updated)
      syncForm(updated)
      saved(updated)
      setStatus(existingId ? 'Ürün güncellendi.' : 'Ürün oluşturuldu.')
    })
  }

  async function handleTogglePublish() {
    if (!current) return
    const productId = current.id
    const publishing = current.status !== 'published'
    const endpoint = publishing ? 'publish' : 'unpublish'
    await runBusy('publish', async () => {
      const updated = await api<Product>(
        `/admin/products/${encodeURIComponent(productId)}/${endpoint}`,
        'POST',
      )
      setCurrent(updated)
      saved(updated)
      setStatus(publishing ? 'Ürün yayınlandı.' : 'Ürün yayından kaldırıldı.')
    })
  }

  async function handleImageUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file || !current) return
    const productId = current.id
    await runBusy('image', async () => {
      const formData = new FormData()
      formData.append('file', file)
      const updated = await api<Product>(
        `/admin/products/${encodeURIComponent(productId)}/images`,
        'POST',
        formData,
      )
      setCurrent(updated)
      saved(updated)
      setStatus('Görsel yüklendi.')
    })
  }

  async function handleDeleteImage(imageId: string) {
    if (!current) return
    const productId = current.id
    await runBusy('image', async () => {
      const encodedProductId = encodeURIComponent(productId)
      await api<void>(
        `/admin/products/${encodedProductId}/images/${encodeURIComponent(imageId)}`,
        'DELETE',
      )
      const updated = await api<Product>(`/admin/products/${encodedProductId}`, 'GET')
      setCurrent(updated)
      saved(updated)
      setStatus('Görsel silindi.')
    })
  }

  async function handleMoveImage(index: number, delta: -1 | 1) {
    if (!current) return
    const targetIndex = index + delta
    if (targetIndex < 0 || targetIndex >= current.images.length) return
    const reordered = [...current.images]
    const source = reordered[index]
    const target = reordered[targetIndex]
    if (!source || !target) return
    reordered[index] = target
    reordered[targetIndex] = source
    const imageIds = reordered.map((image) => image.id)
    const productId = current.id
    await runBusy('image', async () => {
      const updated = await api<Product>(
        `/admin/products/${encodeURIComponent(productId)}/images/order`,
        'PUT',
        { imageIds },
      )
      setCurrent(updated)
      saved(updated)
      setStatus('Görsel sırası güncellendi.')
    })
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="row">
        <h2>{current ? 'Ürün düzenle' : 'Yeni ürün'}</h2>
        {current && (
          <span className="muted">
            Durum: {current.status === 'published' ? 'Yayında' : 'Taslak'}
          </span>
        )}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="muted" role="status" aria-live="polite">
          {status}
        </p>
      )}

      <div className="fields">
        <label>
          Ürün adı
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
            required
          />
        </label>

        <label>
          Kategori
          <select
            value={category}
            onChange={(e) => {
              if (isCategory(e.target.value)) setCategory(e.target.value)
            }}
            disabled={busy}
          >
            {CATEGORY_KEYS.map((key) => (
              <option key={key} value={key}>
                {categories[key]}
              </option>
            ))}
          </select>
        </label>

        <label>
          Malzeme
          <input
            type="text"
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
            disabled={busy}
            required
          />
        </label>
      </div>

      <label>
        Açıklama
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={busy}
          required
        />
      </label>

      <fieldset>
        <legend>Varyantlar</legend>
        {variants.map((variant, index) => (
          <fieldset key={variant.key}>
            <legend>Varyant {index + 1}</legend>
            <div className="fields">
              <label>
                SKU
                <input
                  type="text"
                  value={variant.sku}
                  onChange={(e) => updateVariant(variant.key, 'sku', e.target.value)}
                  disabled={busy}
                  required
                />
              </label>

              <label>
                Fiyat (TL)
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={variant.price}
                  onChange={(e) => updateVariant(variant.key, 'price', e.target.value)}
                  disabled={busy}
                  required
                />
              </label>

              <label>
                Renk
                <input
                  type="text"
                  value={variant.color}
                  onChange={(e) => updateVariant(variant.key, 'color', e.target.value)}
                  disabled={busy}
                  required
                />
              </label>

              {category === 'clothing' && (
                <label>
                  Beden
                  <input
                    type="text"
                    value={variant.size}
                    onChange={(e) => updateVariant(variant.key, 'size', e.target.value)}
                    disabled={busy}
                    required
                  />
                </label>
              )}

              {category === 'footwear' && (
                <label>
                  Numara
                  <input
                    type="number"
                    min={15}
                    max={55}
                    step={0.5}
                    value={variant.shoeSize}
                    onChange={(e) => updateVariant(variant.key, 'shoeSize', e.target.value)}
                    disabled={busy}
                    required
                  />
                </label>
              )}

              {category === 'home' && (
                <>
                  <label>
                    Genişlik (cm)
                    <input
                      type="number"
                      min={0.1}
                      step="any"
                      value={variant.width}
                      onChange={(e) => updateVariant(variant.key, 'width', e.target.value)}
                      disabled={busy}
                      required
                    />
                  </label>
                  <label>
                    Yükseklik (cm)
                    <input
                      type="number"
                      min={0.1}
                      step="any"
                      value={variant.height}
                      onChange={(e) => updateVariant(variant.key, 'height', e.target.value)}
                      disabled={busy}
                      required
                    />
                  </label>
                  <label>
                    Derinlik (cm)
                    <input
                      type="number"
                      min={0.1}
                      step="any"
                      value={variant.depth}
                      onChange={(e) => updateVariant(variant.key, 'depth', e.target.value)}
                      disabled={busy}
                      required
                    />
                  </label>
                </>
              )}
            </div>

            <div className="actions">
              <button
                type="button"
                className="danger"
                disabled={busy || variants.length <= 1}
                onClick={() => removeVariant(variant.key)}
                aria-label={`${index + 1}. varyantı kaldır`}
              >
                Kaldır
              </button>
            </div>
          </fieldset>
        ))}

        <div className="actions">
          <button type="button" disabled={busy} onClick={addVariant}>
            Varyant ekle
          </button>
        </div>
      </fieldset>

      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          {busyAction === 'save'
            ? 'Kaydediliyor...'
            : current
              ? 'Değişiklikleri kaydet'
              : 'Ürünü oluştur'}
        </button>

        {current && (
          <button type="button" disabled={busy} onClick={handleTogglePublish}>
            {busyAction === 'publish'
              ? 'Güncelleniyor...'
              : current.status === 'published'
                ? 'Yayından kaldır'
                : 'Yayınla'}
          </button>
        )}

        <button type="button" disabled={busy} onClick={close}>
          Kapat
        </button>
      </div>

      {current ? (
        <fieldset>
          <legend>Görseller</legend>
          <label>
            Görsel yükle (JPEG, PNG veya WebP)
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={handleImageUpload}
            />
          </label>

          {current.images.length === 0 ? (
            <p className="muted">Henüz görsel yüklenmedi.</p>
          ) : (
            <div className="editor-images">
              {current.images.map((image, index) => (
                <div key={image.id}>
                  <img
                    src={'/api/admin' + image.url}
                    alt={`${current.name} görsel ${index + 1}`}
                  />
                  <div className="actions">
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      onClick={() => handleMoveImage(index, -1)}
                      aria-label={`${index + 1}. görseli öne taşı`}
                    >
                      Öne
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === current.images.length - 1}
                      onClick={() => handleMoveImage(index, 1)}
                      aria-label={`${index + 1}. görseli arkaya taşı`}
                    >
                      Arkaya
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() => handleDeleteImage(image.id)}
                      aria-label={`${index + 1}. görseli sil`}
                    >
                      Sil
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </fieldset>
      ) : (
        <p className="muted">
          Ürünü oluşturduktan sonra yayınlayabilir ve görsel ekleyebilirsiniz.
        </p>
      )}
    </form>
  )
}
