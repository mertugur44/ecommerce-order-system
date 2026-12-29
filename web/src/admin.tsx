import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, message, money, type Order, type Page, type Product, type Summary } from './model.js'
import { Pages, useResource } from './shop.js'
import { ProductEditor } from './ProductEditor.js'
import { Receipt, states } from './track.js'
import { EmblemIcon } from './icons.js'

export function Admin() {
  const [logged, setLogged] = useState<boolean>()
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'products' | 'orders'>('products')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api('/admin/session').then(() => setLogged(true)).catch(() => setLogged(false))
  }, [])

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const password = new FormData(e.currentTarget).get('password')
    setBusy(true)
    setError('')
    try {
      await api('/admin/login', 'POST', { password })
      setLogged(true)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <header className="admin-bar">
        <div className="admin-bar-inner">
          <div className="admin-bar-brand">
            <EmblemIcon />
            <span className="brand-wordmark">UĞUR</span>
            <span className="admin-tag">YÖNETİM PANELİ</span>
          </div>
          <nav className="admin-bar-nav" aria-label="Yönetim gezintisi">
            <a href="#katalog">Katalog</a>
            {logged && (
              <button
                type="button"
                className="btn-outline btn-sm"
                onClick={async () => {
                  try {
                    await api('/admin/logout', 'POST')
                    setLogged(false)
                    setError('')
                  } catch (err) {
                    setError(message(err))
                  }
                }}
              >
                Çıkış yap
              </button>
            )}
          </nav>
        </div>
      </header>

      <main tabIndex={-1} className="admin-main">
        {logged === undefined ? (
          <p role="status" className="notice">Oturum kontrol ediliyor…</p>
        ) : !logged ? (
          <form className="admin-login" onSubmit={login}>
            <span className="eyebrow">YETKİLİ ERİŞİM</span>
            <h1>Yönetici girişi</h1>
            <label className="underline-field">
              <span>Parola</span>
              <input type="password" name="password" autoComplete="current-password" required />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button type="submit" className="btn-solid btn-block" disabled={busy}>Giriş yap</button>
          </form>
        ) : (
          <div className="admin-workspace">
            <div className="admin-head">
              <h1>Yönetim</h1>
              <div className="admin-tabs" role="group" aria-label="Yönetim sekmeleri">
                <button type="button" aria-pressed={tab === 'products'} onClick={() => setTab('products')}>Ürünler</button>
                <button type="button" aria-pressed={tab === 'orders'} onClick={() => setTab('orders')}>Siparişler</button>
              </div>
            </div>
            {error && <p role="alert" className="error">{error}</p>}
            {tab === 'products' ? <Products /> : <Orders />}
          </div>
        )}
      </main>
    </>
  )
}

function Products() {
  const [page, setPage] = useState(1)
  const [selection, select] = useState<string>()
  const { data, pending } = useResource<Page<Summary>>('/admin/products?page=' + page, selection)

  if (selection) return <Edit key={selection} id={selection} close={() => select(undefined)} />

  return (
    <section className="admin-card">
      <div className="admin-toolbar">
        <span className="eyebrow">KATALOG KAYITLARI</span>
        <button type="button" className="btn-solid btn-sm" onClick={() => select('new')}>Yeni ürün</button>
      </div>
      {!data ? pending : (
        <>
          {!data.items.length && <p className="muted">Ürün bulunamadı.</p>}
          <div className="admin-list">
            {data.items.map(p => (
              <button type="button" className="list-entry" key={p.id} onClick={() => select(p.id)}>
                <span className="entry-title">{p.name}</span>
                <span className={p.status === 'published' ? 'status-chip status-chip--live' : 'status-chip'}>
                  {p.status === 'draft' ? 'Taslak' : 'Yayında'}
                </span>
                <strong className="entry-price">{money(p.priceFromKurus)}</strong>
              </button>
            ))}
          </div>
          <Pages page={page} next={data.items.length === data.limit} change={setPage} />
        </>
      )}
    </section>
  )
}

function Edit({ id, close }: { id: string; close: () => void }) {
  const [current, setCurrent] = useState<Product | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(id !== 'new')

  useEffect(() => {
    if (id !== 'new') {
      api<Product>('/admin/products/' + id)
        .then(setCurrent)
        .catch(e => setError(message(e)))
        .finally(() => setLoading(false))
    }
  }, [id])

  if (loading) return <p role="status" className="notice">Yükleniyor…</p>
  if (error) return <p role="alert" className="error">{error} <button type="button" onClick={close}>Geri dön</button></p>

  return (
    <div className="admin-editor-stack">
      <section className="admin-card">
        <ProductEditor product={current} saved={setCurrent} close={close} />
      </section>
      {current && (
        <section className="admin-card">
          <h2>Stok yönetimi</h2>
          {current.variants.map(v => <Stock key={v.sku} sku={v.sku} />)}
        </section>
      )}
    </div>
  )
}

function Stock({ sku }: { sku: string }) {
  const [available, set] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const path = '/admin/stock/' + sku

  useEffect(() => {
    api<{ available: number }>(path).then(data => set(data.available))
      .catch(err => { if (err instanceof ApiError && err.status === 404) set(0); else setError(message(err)) })
  }, [path])

  async function adjust(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const delta = Number(new FormData(form).get('delta'))
    if (!delta) { setError('Sıfırdan farklı bir adet girin.'); return }
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api<{ available: number }>(path, 'PATCH', { delta })
      set(result.available)
      form.reset()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stock" onSubmit={adjust}>
      <strong>{sku} · {available ?? '—'} adet</strong>
      <label>
        Stok değişimi
        <input type="number" step="1" name="delta" placeholder="+ / −" required />
      </label>
      <button type="submit" className="btn-outline btn-sm" disabled={busy}>Stoku güncelle</button>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  )
}

function Orders() {
  const [page, setPage] = useState(1)
  const [selected, select] = useState('')
  const { data, pending } = useResource<Page<Order>>('/admin/orders?page=' + page, selected)

  if (selected) return <OrderDetails id={selected} close={() => select('')} />
  if (!data) return pending

  return (
    <section className="admin-card">
      <div className="admin-toolbar">
        <span className="eyebrow">SİPARİŞ KAYITLARI</span>
      </div>
      {!data.items.length && <p className="muted">Henüz sipariş yok.</p>}
      <div className="admin-list">
        {data.items.map(o => (
          <button type="button" className="list-entry" key={o.id} onClick={() => select(o.id)}>
            <span className="entry-title">
              {o.email}
              <small>{o.id}</small>
            </span>
            <span className="status-chip">{states[o.status]}</span>
            <strong className="entry-price">{money(o.totalKurus)}</strong>
          </button>
        ))}
      </div>
      <Pages page={page} next={data.items.length === data.limit} change={setPage} />
    </section>
  )
}

function OrderDetails({ id, close }: { id: string; close: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const { data, pending } = useResource<Order>('/admin/orders/' + id, refresh)

  useEffect(() => {
    if (data?.status !== 'ONAYLANDI' || !data.refundRequested) return
    const timer = setTimeout(() => setRefresh(n => n + 1), 1200)
    return () => clearTimeout(timer)
  }, [data])

  async function refund() {
    setBusy(true)
    setError('')
    try {
      await api('/admin/orders/' + id + '/refund', 'POST')
      setRefresh(refresh + 1)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="admin-card">
      <div className="actions">
        <button type="button" className="btn-outline btn-sm" onClick={close}>Siparişlere dön</button>
        <button type="button" className="btn-outline btn-sm" onClick={() => setRefresh(refresh + 1)}>Durumu yenile</button>
      </div>
      {data ? (
        <>
          <Receipt order={data} />
          {data.status === 'ONAYLANDI' && !data.refundRequested && (
            <div className="actions">
              <button type="button" className="btn-solid" disabled={busy} onClick={refund}>İade başlat</button>
            </div>
          )}
          {error && <p role="alert" className="error">{error}</p>}
        </>
      ) : pending}
    </section>
  )
}
