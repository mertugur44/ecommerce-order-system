import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, categories, message, money, type Category, type Page, type Product, type Summary, type Variant } from './model.js'
import { BoxIcon, ChevronUpIcon, ClockIcon, SearchIcon, ShieldIcon, TrashIcon } from './icons.js'

export type Line = { productId: string; name: string; image: string | null; variant: Variant; quantity: number }

export const variantName = (v: Variant) => {
  const d = v.dimensionsCm
  return [v.color, v.size ?? v.shoeSize ?? (d && `${d.width} × ${d.height} × ${d.depth} cm`)].filter(Boolean).join(' · ')
}

export function useResource<T>(path: string, revision?: string | number) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    setData(undefined)
    api<T>(path).then(value => { if (active) setData(value) })
      .catch(err => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [path, retry, revision])
  const pending = error
    ? <div role="alert" className="notice">{error} <button type="button" onClick={() => setRetry(retry + 1)}>Tekrar dene</button></div>
    : <p role="status" className="notice">Yükleniyor…</p>
  return { data, pending }
}

type Campaign = {
  id: string
  slug: string
  label: string
  eyebrow: string
  title: string
  cta: string
  alt: string
  category: Category | ''
  layout: 'festive' | 'editorial'
}

const CAMPAIGNS: Campaign[] = [
  {
    id: 'kampanya-yilbasi',
    slug: 'newyear',
    label: 'Yeni Yıl Seçkisi',
    eyebrow: 'YENİ YIL 2027',
    title: 'Uğur İmzalı Bir Yılbaşı…',
    cta: 'HEDİYE SEÇKİSİNİ KEŞFET',
    alt: 'Kar altındaki taş avluda bordo ve krem ipek kurdeleli yılbaşı hediye kutuları',
    category: '',
    layout: 'festive',
  },
  {
    id: 'kampanya-atolye',
    slug: 'atelier',
    label: 'Kış Atölyesi',
    eyebrow: 'KIŞ ATÖLYESİ',
    title: 'Sade Dokular, Kalıcı Seçimler',
    cta: 'TÜM KOLEKSİYONU İNCELE',
    alt: 'Traverten masa üzerinde katlı orman yeşili örgü, koyu süet çanta ve kurdeleli hediye kutusu',
    category: '',
    layout: 'editorial',
  },
  {
    id: 'kampanya-giyim',
    slug: 'clothing',
    label: 'Giyim',
    eyebrow: "UĞUR GİYİM · KIŞ '26",
    title: 'Doğal Pamuk ve Yün Siluetler',
    cta: 'GİYİM KOLEKSİYONU',
    alt: 'Klasik kış bahçesinde zeytin yeşili palto ve pamuklu üst ile yürüyen model',
    category: 'clothing',
    layout: 'editorial',
  },
  {
    id: 'kampanya-ayakkabi',
    slug: 'footwear',
    label: 'Ayakkabı',
    eyebrow: 'AYAKKABI · DOĞAL KANVAS',
    title: 'Yalın Adımlar',
    cta: 'AYAKKABI KOLEKSİYONU',
    alt: 'Traverten basamaklar üzerinde gün ışığında krem kanvas spor ayakkabılar',
    category: 'footwear',
    layout: 'editorial',
  },
  {
    id: 'kampanya-ev',
    slug: 'home',
    label: 'Ev Eşyası',
    eyebrow: 'EV EŞYASI & NESNELER',
    title: 'Işıkla Biçimlenen Seramik',
    cta: 'EV EŞYASI KOLEKSİYONU',
    alt: 'Traverten konsol üzerinde zeytin dallı dikey çizgili mat krem seramik vazo',
    category: 'home',
    layout: 'editorial',
  },
]

type CatalogProps = {
  category: Category | ''
  setCategory: (category: Category | '') => void
  search: string
  setSearch: (search: string) => void
  scrollCommand: { target: 'top' | 'catalog'; tick: number } | null
  onLightSurfaceChange: (overLight: boolean) => void
}

export function Catalog({
  category,
  setCategory,
  search,
  setSearch,
  scrollCommand,
  onLightSurfaceChange,
}: CatalogProps) {
  const [page, setPage] = useState(1)
  const [q, setQ] = useState(search.trim())
  const [activeIndex, setActiveIndex] = useState(0)
  const catalogRef = useRef<HTMLElement>(null)
  const sectionRefs = useRef<(HTMLElement | null)[]>([])

  useEffect(() => {
    const timer = setTimeout(() => { setQ(search.trim()); setPage(1) }, 220)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (!scrollCommand) return
    if (scrollCommand.target === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [scrollCommand])

  useEffect(() => {
    function syncActive() {
      const catalogTop = catalogRef.current?.offsetTop ?? Infinity
      const probeY = window.scrollY + window.innerHeight * 0.42
      if (probeY >= catalogTop) {
        setActiveIndex(CAMPAIGNS.length)
        onLightSurfaceChange(true)
        return
      }
      let nextIdx = 0
      for (let i = 0; i < CAMPAIGNS.length; i++) {
        const node = sectionRefs.current[i]
        if (node && probeY >= node.offsetTop) nextIdx = i
      }
      setActiveIndex(nextIdx)
      onLightSurfaceChange(false)
    }
    syncActive()
    window.addEventListener('scroll', syncActive, { passive: true })
    window.addEventListener('resize', syncActive, { passive: true })
    return () => {
      window.removeEventListener('scroll', syncActive)
      window.removeEventListener('resize', syncActive)
    }
  }, [onLightSurfaceChange])

  const params = new URLSearchParams({ page: String(page), limit: '24' })
  if (q) params.set('q', q)
  if (category) params.set('category', category)
  const { data, pending } = useResource<Page<Summary>>('/products?' + params)

  function openCampaign(targetCategory: Category | '') {
    setCategory(targetCategory)
    setPage(1)
    catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function jumpToSection(index: number) {
    sectionRefs.current[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const navItems = [
    ...CAMPAIGNS.map(c => ({ id: c.id, label: c.label })),
    { id: 'koleksiyon', label: 'Koleksiyon' },
  ]
  const onCatalogSection = activeIndex >= CAMPAIGNS.length

  return (
    <>
      <div className="campaign-stack" aria-label="Öne çıkan kampanyalar">
        {CAMPAIGNS.map((campaign, index) => (
          <section
            key={campaign.id}
            id={campaign.id}
            data-section-index={index}
            ref={el => { sectionRefs.current[index] = el }}
            className={`campaign-slide campaign-slide--${campaign.layout}`}
            aria-label={campaign.label}
          >
            <img
              className="campaign-media"
              src={`/campaigns/${campaign.slug}-1920.webp`}
              srcSet={`/campaigns/${campaign.slug}-960.webp 960w, /campaigns/${campaign.slug}-1920.webp 1344w`}
              sizes="100vw"
              width={1344}
              height={756}
              alt={campaign.alt}
              loading={index === 0 ? 'eager' : 'lazy'}
              decoding={index === 0 ? 'sync' : 'async'}
              fetchPriority={index === 0 ? 'high' : 'auto'}
            />
            <div className="campaign-scrim" aria-hidden="true" />
            <div className="campaign-content">
              <span className="campaign-eyebrow">{campaign.eyebrow}</span>
              {index === 0 ? (
                <h1 className="campaign-title">
                  <a
                    href="#koleksiyon"
                    onClick={e => { e.preventDefault(); openCampaign(campaign.category) }}
                  >
                    {campaign.title}
                  </a>
                </h1>
              ) : (
                <h2 className="campaign-title">
                  <a
                    href="#koleksiyon"
                    onClick={e => { e.preventDefault(); openCampaign(campaign.category) }}
                  >
                    {campaign.title}
                  </a>
                </h2>
              )}
              <a
                href="#koleksiyon"
                className="campaign-cta"
                onClick={e => { e.preventDefault(); openCampaign(campaign.category) }}
              >
                {campaign.cta}
              </a>
            </div>
          </section>
        ))}
      </div>

      <nav
        className={onCatalogSection ? 'section-dots section-dots--dark' : 'section-dots'}
        aria-label="Kampanya bölümleri"
      >
        {navItems.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            className={activeIndex === idx ? 'section-dot is-active' : 'section-dot'}
            aria-label={`${idx + 1} / ${navItems.length}: ${item.label}`}
            aria-current={activeIndex === idx ? 'true' : undefined}
            onClick={() => jumpToSection(idx)}
          />
        ))}
      </nav>

      {activeIndex > 0 && (
        <button
          type="button"
          className="scroll-top-btn"
          aria-label="Yukarı çık"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <ChevronUpIcon />
        </button>
      )}

      <section
        id="koleksiyon"
        data-section-index={CAMPAIGNS.length}
        ref={el => {
          catalogRef.current = el
          sectionRefs.current[CAMPAIGNS.length] = el
        }}
        className="catalog-section"
        aria-label="Ürünler"
      >
        <div className="container">
          <header className="catalog-head">
            <div>
              <span className="eyebrow">SEÇKİ</span>
              <h2 className="section-title">KOLEKSİYON</h2>
            </div>
            {data && (
              <p className="catalog-meta">{data.items.length} parça</p>
            )}
          </header>

          <div className="toolbar">
            <div className="filters" aria-label="Kategori" role="group">
              {(['', ...Object.keys(categories)] as (Category | '')[]).map(key => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={key === category}
                  onClick={() => { setCategory(key); setPage(1) }}
                >
                  {key ? categories[key] : 'Tümü'}
                </button>
              ))}
            </div>
            <label className="search-field">
              <SearchIcon />
              <input
                type="search"
                aria-label="Ürün ara"
                placeholder="Ürün ara"
                maxLength={100}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </label>
          </div>

          {!data ? pending : data.items.length === 0 ? (
            <p role="status" className="notice">
              Bu seçimde ürün bulunamadı.{' '}
              <button type="button" className="text-btn" onClick={() => { setCategory(''); setSearch(''); setPage(1) }}>
                Tüm ürünler
              </button>
            </p>
          ) : (
            <div className="grid">
              {data.items.map(p => (
                <a className="card" key={p.id} href={'#urun/' + p.id}>
                  <div className="photo">
                    {p.thumbnailUrl ? (
                      <img src={'/api' + p.thumbnailUrl} alt="" loading="lazy" />
                    ) : (
                      <span className="muted">Görsel yok</span>
                    )}
                  </div>
                  <div className="card-info">
                    <small>{categories[p.category]}</small>
                    <h3>{p.name}</h3>
                    <strong>{money(p.priceFromKurus)}</strong>
                  </div>
                </a>
              ))}
            </div>
          )}

          {data && <Pages page={page} next={data.items.length === data.limit} change={setPage} />}
        </div>
      </section>
    </>
  )
}

export function Pages({ page, next, change }: { page: number; next: boolean; change: (n: number) => void }) {
  return page > 1 || next ? (
    <div className="pagination">
      <button type="button" disabled={page === 1} onClick={() => change(page - 1)}>Önceki</button>
      <span className="page-number">{page}</span>
      <button type="button" disabled={!next} onClick={() => change(page + 1)}>Sonraki</button>
    </div>
  ) : null
}

export function Detail({ id, cart, add }: { id: string; cart: Line[]; add: (line: Line) => void }) {
  const { data: product, pending } = useResource<Product>('/products/' + id)
  const [selected, select] = useState('')
  const [activeColor, setActiveColor] = useState('')
  const [image, setImage] = useState(0)
  const [amount, setAmount] = useState(1)
  const [added, setAdded] = useState(false)

  useEffect(() => {
    select('')
    setActiveColor('')
    setImage(0)
    setAmount(1)
    setAdded(false)
  }, [id])

  if (!product) return <div className="container">{pending}</div>

  const colors = [...new Set(product.variants.map(v => v.color))]
  const currentColor = activeColor && colors.includes(activeColor) ? activeColor : colors[0] ?? ''
  const visibleVariants = colors.length > 1 ? product.variants.filter(v => v.color === currentColor) : product.variants
  const variant = product.variants.find(v => v.sku === selected)
  const count = cart.find(line => line.variant.sku === selected)?.quantity ?? 0
  const remaining = Math.min(10000, variant?.available ?? 0) - count
  const picture = product.images[image] ?? product.images[0]

  function syncColorImage(color: string) {
    if (!product) return
    const idx = product.images.findIndex(img => img.color === color)
    if (idx >= 0) setImage(idx)
  }

  function pickColor(color: string) {
    setActiveColor(color)
    syncColorImage(color)
    setAdded(false)
    if (!product) return
    const currentVar = product.variants.find(v => v.sku === selected)
    if (currentVar && currentVar.color !== color) {
      const sameSpec = product.variants.find(v =>
        v.color === color && v.available
        && (currentVar.size ? v.size === currentVar.size : currentVar.shoeSize ? v.shoeSize === currentVar.shoeSize : true),
      )
      select(sameSpec?.sku ?? '')
      setAmount(1)
    }
  }

  return (
    <div className="container page-shell">
      <a className="back-link" href="#katalog">← Koleksiyona dön</a>
      <div className="detail">
        <div className="detail-gallery">
          <div className="photo photo--detail">
            {picture ? <img src={'/api' + picture.url} alt={picture.color ? `${product.name} — ${picture.color}` : product.name} /> : <span className="muted">Görsel yok</span>}
          </div>
          {product.images.length > 1 && (
            <div className="thumbs">
              {product.images.map((img, i) => (
                <button
                  key={img.id}
                  type="button"
                  aria-pressed={i === image}
                  aria-label={img.color ? `${img.color} görseli` : `Görsel ${i + 1}`}
                  onClick={() => {
                    setImage(i)
                    if (img.color && colors.includes(img.color)) setActiveColor(img.color)
                  }}
                >
                  <img src={'/api' + img.thumbnailUrl} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>

        <section className="detail-info">
          <span className="eyebrow">{categories[product.category]}</span>
          <h1>{product.name}</h1>
          <strong className="price">
            {money(variant?.priceKurus ?? Math.min(...product.variants.map(v => v.priceKurus)))}
          </strong>
          <hr className="hairline" />
          <p className="detail-desc">{product.description}</p>
          <p className="detail-material">
            <span>Malzeme</span>
            <strong>{product.material}</strong>
          </p>

          {colors.length > 1 && (
            <fieldset className="variant-group">
              <legend>Renk · {currentColor}</legend>
              <div className="color-tabs" role="group" aria-label="Renk seçenekleri">
                {colors.map(color => (
                  <button
                    key={color}
                    type="button"
                    aria-pressed={color === currentColor}
                    onClick={() => pickColor(color)}
                  >
                    {color}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <fieldset className="variant-group">
            <legend>Seçenekler</legend>
            <div className="options">
              {visibleVariants.map(v => (
                <button
                  key={v.sku}
                  type="button"
                  aria-pressed={v.sku === selected}
                  disabled={!v.available}
                  onClick={() => {
                    select(v.sku)
                    setActiveColor(v.color)
                    syncColorImage(v.color)
                    setAmount(1)
                    setAdded(false)
                  }}
                >
                  {variantName(v)}{v.available === 0 && ' · Tükendi'}
                </button>
              ))}
            </div>
          </fieldset>

          <p role="status" className="stock-note">
            {product.variants.some(v => v.available == null)
              ? 'Stok şu an gösterilemiyor.'
              : variant
                ? `Stokta ${variant.available} adet`
                : visibleVariants.some(v => v.available)
                  ? 'Bir seçenek seçin.'
                  : 'Ürün tükendi.'}
          </p>

          <div className="detail-actions">
            <Quantity value={amount} max={remaining} set={setAmount} />
            <button
              type="button"
              className="btn-solid grow"
              disabled={!variant || remaining < amount}
              onClick={() => {
                if (variant) {
                  const colorImg = product.images.find(img => img.color === variant.color)?.thumbnailUrl
                    ?? product.images[0]?.thumbnailUrl ?? null
                  add({
                    productId: product.id,
                    name: product.name,
                    image: colorImg,
                    variant,
                    quantity: amount,
                  })
                }
                setAmount(1)
                setAdded(true)
              }}
            >
              Sepete ekle
            </button>
          </div>

          {added && (
            <p role="status" className="added-note">
              Sepete eklendi. <a href="#sepet">Sepeti görüntüle →</a>
            </p>
          )}
          {variant && remaining === 0 && (
            <p className="muted">Mevcut adedin tamamı sepetinizde.</p>
          )}
        </section>
      </div>
    </div>
  )
}

function Quantity({ value, max, set }: { value: number; max: number; set: (n: number) => void }) {
  return (
    <div className="quantity">
      <button type="button" aria-label="Adedi azalt" disabled={value <= 1} onClick={() => set(value - 1)}>−</button>
      <output aria-label="Adet">{value}</output>
      <button type="button" aria-label="Adedi artır" disabled={value >= max} onClick={() => set(value + 1)}>+</button>
    </div>
  )
}

export function Cart({
  cart,
  update,
  customerEmail,
  checkout,
}: {
  cart: Line[]
  update: (lines: Line[]) => void
  customerEmail?: string
  checkout: (email: string, id: string) => void
}) {
  const [error, setError] = useState('')
  const [email, setEmail] = useState(customerEmail ?? '')
  const [busy, setBusy] = useState(false)
  const [stock, setStock] = useState<Map<string, number | null>>()
  const [attempt, retry] = useState(0)
  const key = useRef<{ body: string; value: string } | null>(null)
  const ids = [...new Set(cart.map(line => line.productId))].join(',')

  useEffect(() => {
    if (customerEmail && !email) setEmail(customerEmail)
  }, [customerEmail, email])

  useEffect(() => {
    let active = true
    setStock(undefined)
    if (ids) {
      Promise.all(ids.split(',').map(id => api<Product>('/products/' + id))).then(products => {
        if (active) setStock(new Map(products.flatMap(p => p.variants.map(v => [v.sku, v.available ?? null]))))
      }).catch(() => { if (active) setStock(new Map()) })
    }
    return () => { active = false }
  }, [ids, attempt])

  if (!cart.length) {
    return (
      <div className="container page-shell empty-state">
        <h1>SEPET</h1>
        <p className="muted">Sepetinizde henüz ürün bulunmuyor.</p>
        <a className="btn-solid" href="#katalog">Ürünleri keşfet</a>
      </div>
    )
  }

  const total = cart.reduce((sum, line) => sum + line.quantity * line.variant.priceKurus, 0)
  const totalCount = cart.reduce((sum, line) => sum + line.quantity, 0)
  const max = (sku: string) => Math.min(10000, stock?.get(sku) ?? 0)
  const invalid = cart.some(line => line.quantity > max(line.variant.sku))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || invalid) return
    setBusy(true)
    setError('')
    const body = {
      email: email.trim(),
      items: cart.map(({ productId, variant, quantity }) => ({ productId, sku: variant.sku, quantity })),
    }
    const json = JSON.stringify(body)
    if (key.current?.body !== json) key.current = { body: json, value: crypto.randomUUID() }
    try {
      const order = await api<{ id: string }>('/orders', 'POST', body, key.current.value)
      checkout(body.email, order.id)
    } catch (err) {
      setError(message(err))
      retry(attempt + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="container page-shell">
      <div className="page-heading">
        <h1>SEPET</h1>
        <span className="page-heading-meta">{totalCount} ürün</span>
      </div>

      <div className="cart-layout">
        <section className="cart-lines" aria-label="Sepetteki ürünler">
          {cart.map((line, i) => {
            const sku = line.variant.sku
            const change = (quantity: number) => update(cart.map((l, j) => i === j ? { ...l, quantity } : l).filter(l => l.quantity))
            return (
              <article className="cart-line" key={sku}>
                <a href={'#urun/' + line.productId} className="cart-thumb">
                  {line.image ? <img src={'/api' + line.image} alt="" /> : null}
                </a>
                <div className="cart-line-info">
                  <a href={'#urun/' + line.productId} className="cart-line-title">{line.name}</a>
                  <p className="cart-line-sku">SKU · {sku}</p>
                  <p className="cart-line-variant">{variantName(line.variant)}</p>
                  <strong className="cart-line-price">{money(line.quantity * line.variant.priceKurus)}</strong>
                  {stock && line.quantity > max(sku) && (
                    <p className="error">
                      {stock.get(sku) == null ? 'Stok şu an gösterilemiyor.' : `Stokta ${max(sku)} adet var.`}
                    </p>
                  )}
                </div>
                <div className="cart-line-controls">
                  <Quantity value={line.quantity} max={busy ? 0 : max(sku)} set={n => { if (!busy) change(n) }} />
                  <button
                    type="button"
                    className="remove-btn"
                    disabled={busy}
                    onClick={() => change(0)}
                  >
                    <TrashIcon />
                    <span>Sil</span>
                  </button>
                </div>
              </article>
            )
          })}
          <div className="continue-wrap">
            <a className="back-link" href="#katalog">Alışverişe devam et</a>
          </div>
        </section>

        <form className="summary-card" onSubmit={submit}>
          <h2>Sipariş Özeti</h2>
          <p className="summary-count">{totalCount} ürün</p>
          <div className="summary-row">
            <span>Sipariş Tutarı</span>
            <span>{money(total)}</span>
          </div>
          <hr className="hairline" />
          <div className="summary-row summary-total">
            <strong>Toplam</strong>
            <strong>{money(total)}</strong>
          </div>

          <label className="underline-field">
            <span>E-posta</span>
            <input
              type="email"
              autoComplete="email"
              placeholder="ornek@alanadi.com"
              required
              maxLength={254}
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          {error && <p role="alert" className="error">{error}</p>}
          {invalid && (
            <button type="button" className="btn-outline" onClick={() => retry(attempt + 1)}>
              Stoku yenile
            </button>
          )}
          <button type="submit" className="btn-solid btn-block" disabled={busy || invalid}>
            {busy ? 'Sipariş oluşturuluyor…' : 'Siparişi onayla'}
          </button>
        </form>
      </div>

      <div className="trust-strip" aria-label="Mağaza güvenceleri">
        <div className="trust-item">
          <ShieldIcon />
          <div>
            <strong>GÜVENLİ SİPARİŞ</strong>
            <span>Doğrulamalı ödeme akışı</span>
          </div>
        </div>
        <div className="trust-item">
          <BoxIcon />
          <div>
            <strong>ANLIK STOK DOĞRULAMA</strong>
            <span>Sipariş anında kesin rezervasyon</span>
          </div>
        </div>
        <div className="trust-item">
          <ClockIcon />
          <div>
            <strong>ŞEFFAF SÜREÇ</strong>
            <span>Sipariş numarası ile kesintisiz izleme</span>
          </div>
        </div>
      </div>
    </div>
  )
}
