import { useEffect, useState, type FormEvent } from 'react'
import { api, message, money, type Order } from './model.js'

export type Lookup = { email: string; orderId: string }

export const states = {
  ODEME_BEKLIYOR: 'Ödeme bekleniyor',
  ONAYLANDI: 'Sipariş onaylandı',
  IPTAL: 'Sipariş iptal edildi',
  IADE_EDILDI: 'İade edildi',
}

const payments = {
  PENDING: 'Bekliyor',
  SUCCEEDED: 'Başarılı',
  FAILED: 'Reddedildi',
  REFUNDED: 'İade edildi',
}

export function Receipt({ order }: { order: Order }) {
  return (
    <section className="receipt-card">
      <div className="receipt-head">
        <span className="eyebrow">SİPARİŞ DURUMU</span>
        <h2 aria-live="polite">{states[order.status]}</h2>
      </div>

      <div className="receipt-meta">
        <div>
          <span className="eyebrow">SİPARİŞ NUMARASI</span>
          <strong className="code">{order.id}</strong>
        </div>
        {order.email && (
          <div>
            <span className="eyebrow">E-POSTA</span>
            <span>{order.email}</span>
          </div>
        )}
        <div>
          <span className="eyebrow">TARİH</span>
          <span>{new Date(order.createdAt).toLocaleString('tr-TR')}</span>
        </div>
      </div>

      <hr className="hairline" />

      <div className="receipt-items">
        {order.items.map(item => (
          <div key={item.sku} className="summary-row">
            <span>{item.sku} × {item.quantity}</span>
            <span>{money(item.priceKurus * item.quantity)}</span>
          </div>
        ))}
      </div>

      <hr className="hairline" />

      <div className="summary-row summary-total">
        <strong>Toplam</strong>
        <strong>{money(order.totalKurus)}</strong>
      </div>

      <p className="receipt-payment">
        Ödeme · {order.payment ? payments[order.payment.status] : 'Kayıt hazırlanıyor'}
      </p>
      {order.refundRequested && order.status === 'ONAYLANDI' && (
        <p className="muted">İade talebi işleniyor.</p>
      )}
    </section>
  )
}

export function Track({ initial }: { initial: Lookup | null }) {
  const [lookup, setLookup] = useState(initial)
  const [order, setOrder] = useState<Order>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, refresh] = useState(0)

  useEffect(() => {
    if (!lookup) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const result = await api<Order>('/orders/track', 'POST', lookup)
        if (!active) return
        setOrder(result)
        setError('')
        if (result.status === 'ODEME_BEKLIYOR' || (result.status === 'ONAYLANDI' && result.refundRequested)) {
          timer = setTimeout(load, 1200)
        }
      } catch (err) {
        if (active) setError(message(err))
      }
    }
    void load()
    return () => { active = false; clearTimeout(timer) }
  }, [lookup, retry])

  async function settle(outcome: string) {
    if (!lookup || busy) return
    setBusy(true)
    try {
      await api('/orders/' + lookup.orderId + '/settle', 'POST', { email: lookup.email, outcome })
      refresh(retry + 1)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    setOrder(undefined)
    setError('')
    setLookup({ orderId: String(data.get('id')).trim(), email: String(data.get('email')).trim() })
  }

  return (
    <div className="container page-shell">
      <div className="page-heading">
        <h1>{initial ? 'ÖDEME' : 'SİPARİŞ TAKİBİ'}</h1>
        <p className="page-subtitle">
          {initial
            ? 'Sipariş numaranızı ileride sorgulamak üzere saklayın.'
            : 'Sipariş numaranız ve kayıtlı e-posta adresinizle güncel durumu görüntüleyin.'}
        </p>
      </div>

      <div className={initial ? 'track-layout track-layout--single' : 'track-layout'}>
        {!initial && (
          <form className="editorial-form" onSubmit={submit}>
            <h2 className="form-heading">SİPARİŞ SORGULAMA</h2>
            <label className="underline-field">
              <span>Sipariş numarası</span>
              <input name="id" required minLength={36} maxLength={36} placeholder="00000000-0000-0000-0000-000000000000" />
            </label>
            <label className="underline-field">
              <span>E-posta</span>
              <input type="email" name="email" required autoComplete="email" placeholder="ornek@alanadi.com" />
            </label>
            <button type="submit" className="btn-solid btn-block">Siparişi sorgula</button>
          </form>
        )}

        <div className="track-result">
          {error && (
            <p role="alert" className="error-box">
              {error}{' '}
              <button type="button" className="text-btn" onClick={() => refresh(retry + 1)}>Tekrar dene</button>
            </p>
          )}
          {lookup && !order && !error && <p role="status" className="notice">Sipariş bilgileri alınıyor…</p>}
          {order && <Receipt order={order} />}
          {order?.status === 'ODEME_BEKLIYOR' && order.payment?.status === 'PENDING' && !order.payment.cancelled && (
            <div className="payment-box">
              <span className="eyebrow">SİMÜLASYON</span>
              <h2>Test ödemesi</h2>
              <p className="muted">Bu işlemde gerçek kart verisi alınmaz ve gerçek para çekilmez.</p>
              <div className="actions">
                <button type="button" disabled={busy} className="btn-solid" onClick={() => settle('success')}>
                  Ödemeyi tamamla
                </button>
                <button type="button" disabled={busy} className="btn-outline" onClick={() => settle('failure')}>
                  Ödemeyi reddet
                </button>
              </div>
            </div>
          )}
          {order && order.status !== 'ODEME_BEKLIYOR' && (
            <div className="actions">
              <a className="back-link" href="#katalog">Alışverişe dön →</a>
              <button type="button" className="btn-outline" onClick={() => refresh(retry + 1)}>Durumu yenile</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
