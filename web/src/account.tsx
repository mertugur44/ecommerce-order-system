import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, message, money, type Customer, type Order, type Page } from './model.js'
import { Pages, useResource } from './shop.js'
import { Receipt, states } from './track.js'
import { EyeIcon, EyeOffIcon } from './icons.js'

type AccountTab = 'profile' | 'orders' | 'password'

type AccountProps = {
  customer: Customer | null | undefined
  onAuthChange: (customer: Customer | null) => void
}

type PasswordRule = { id: string; label: string; met: boolean }

function evaluatePassword(value: string): PasswordRule[] {
  return [
    { id: 'len', label: 'En az 12 karakter', met: value.length >= 12 && value.length <= 128 },
    { id: 'upper', label: 'En az bir büyük harf (A–Z)', met: /\p{Lu}/u.test(value) },
    { id: 'lower', label: 'En az bir küçük harf (a–z)', met: /\p{Ll}/u.test(value) },
    { id: 'num', label: 'En az bir rakam (0–9)', met: /[0-9]/.test(value) },
    { id: 'special', label: 'En az bir özel karakter (!@#$…)', met: /[^0-9\p{L}\s]/u.test(value) },
  ]
}

function PasswordInput({
  label,
  name,
  value,
  onChange,
  autoComplete,
  required = true,
  maxLength = 128,
}: {
  label: string
  name: string
  value?: string
  onChange?: (value: string) => void
  autoComplete: string
  required?: boolean
  maxLength?: number
}) {
  const [visible, setVisible] = useState(false)
  return (
    <label className="underline-field">
      <span>{label}</span>
      <div className="password-wrap">
        <input
          type={visible ? 'text' : 'password'}
          name={name}
          required={required}
          maxLength={maxLength}
          autoComplete={autoComplete}
          {...(value !== undefined ? { value, onChange: e => onChange?.(e.target.value) } : {})}
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={visible ? `${label} gizle` : `${label} göster`}
          aria-pressed={visible}
          onClick={() => setVisible(v => !v)}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
    </label>
  )
}

function PasswordChecklist({ password, confirm }: { password: string; confirm: string }) {
  const rules = evaluatePassword(password)
  const hasConfirm = confirm.length > 0
  const matches = hasConfirm && password === confirm
  return (
    <div className="password-feedback" aria-live="polite">
      <ul className="password-rules" aria-label="Parola gereksinimleri">
        {rules.map(rule => (
          <li key={rule.id} className={rule.met ? 'password-rule is-met' : 'password-rule'}>
            <span className="rule-dot" aria-hidden="true">{rule.met ? '✓' : '·'}</span>
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
      {hasConfirm && (
        <p className={matches ? 'password-match is-met' : 'password-match is-mismatch'}>
          {matches ? 'Parolalar eşleşiyor.' : 'Parolalar eşleşmiyor.'}
        </p>
      )}
    </div>
  )
}

export function AccountPage({ customer, onAuthChange }: AccountProps) {
  const [tab, setTab] = useState<AccountTab>('profile')
  const [busyLogout, setBusyLogout] = useState(false)

  if (customer === undefined) {
    return (
      <div className="container page-shell">
        <p role="status" className="notice">Hesap bilgileri kontrol ediliyor…</p>
      </div>
    )
  }

  if (!customer) {
    return <AuthView onSuccess={next => { onAuthChange(next); setTab('profile') }} />
  }

  async function logout() {
    if (busyLogout) return
    setBusyLogout(true)
    try {
      await api('/auth/logout', 'POST')
      onAuthChange(null)
    } finally {
      setBusyLogout(false)
    }
  }

  return (
    <div className="container page-shell">
      <div className="account-layout">
        <aside className="account-sidebar" aria-label="Hesap menüsü">
          <div className="account-identity">
            <strong className="account-name">
              {`${customer.firstName} ${customer.lastName}`.toLocaleUpperCase('tr-TR')}
            </strong>
            <button type="button" className="text-btn account-logout" disabled={busyLogout} onClick={logout}>
              Çıkış Yap
            </button>
          </div>

          <nav className="account-nav" aria-label="Hesap sekmeleri">
            <button
              type="button"
              className={tab === 'orders' ? 'account-nav-link is-active' : 'account-nav-link'}
              aria-current={tab === 'orders' ? 'page' : undefined}
              onClick={() => setTab('orders')}
            >
              SİPARİŞLERİM
            </button>
            <button
              type="button"
              className={tab === 'profile' ? 'account-nav-link is-active' : 'account-nav-link'}
              aria-current={tab === 'profile' ? 'page' : undefined}
              onClick={() => setTab('profile')}
            >
              ÜYELİK BİLGİLERİM
            </button>
            <button
              type="button"
              className={tab === 'password' ? 'account-nav-link is-active' : 'account-nav-link'}
              aria-current={tab === 'password' ? 'page' : undefined}
              onClick={() => setTab('password')}
            >
              ŞİFRE DEĞİŞTİRME
            </button>
            <hr className="hairline account-nav-divider" />
            <a href="#takip" className="account-nav-link account-nav-link--sub">
              MİSAFİR SİPARİŞ SORGULA
            </a>
          </nav>
        </aside>

        <div className="account-content">
          {tab === 'profile' ? (
            <ProfileSection customer={customer} onUpdated={onAuthChange} />
          ) : tab === 'orders' ? (
            <CustomerOrders customerEmail={customer.email} />
          ) : (
            <PasswordSection />
          )}
        </div>
      </div>
    </div>
  )
}

function AuthView({ onSuccess }: { onSuccess: (customer: Customer) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [regPassword, setRegPassword] = useState('')
  const [regConfirm, setRegConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const fd = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      const res = await api<{ customer: Customer }>('/auth/login', 'POST', {
        email: String(fd.get('email')).trim(),
        password: String(fd.get('password')),
      })
      onSuccess(res.customer)
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'E-posta veya parola hatalı.' : message(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRegister(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const rules = evaluatePassword(regPassword)
    if (!rules.every(r => r.met)) {
      setError('Parola tüm güvenlik gereksinimlerini karşılamalıdır.')
      return
    }
    if (regPassword !== regConfirm) {
      setError('Parolalar eşleşmiyor.')
      return
    }
    const fd = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      const res = await api<{ customer: Customer }>('/auth/register', 'POST', {
        firstName: String(fd.get('firstName')).trim(),
        lastName: String(fd.get('lastName')).trim(),
        phone: String(fd.get('phone') ?? '').trim(),
        email: String(fd.get('email')).trim(),
        password: regPassword,
      })
      onSuccess(res.customer)
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? 'Bu e-posta adresi zaten kayıtlı.' : message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="container page-shell">
      <div className="auth-shell">
        <div className="page-heading auth-heading">
          <h1>HESABIM</h1>
          <p className="page-subtitle">
            Sipariş geçmişinizi görüntülemek ve bilgilerinizi yönetmek için giriş yapın veya hesap oluşturun.
          </p>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Hesap işlemleri">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'auth-tab is-active' : 'auth-tab'}
            onClick={() => { setMode('login'); setError('') }}
          >
            Giriş Yap
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'auth-tab is-active' : 'auth-tab'}
            onClick={() => { setMode('register'); setError('') }}
          >
            Hesap Oluştur
          </button>
        </div>

        {mode === 'login' ? (
          <form className="editorial-form auth-card" onSubmit={handleLogin}>
            <label className="underline-field">
              <span>E-posta</span>
              <input type="email" name="email" required autoComplete="email" maxLength={254} placeholder="ornek@alanadi.com" />
            </label>
            <PasswordInput label="Parola" name="password" autoComplete="current-password" />
            {error && <p role="alert" className="error">{error}</p>}
            <button type="submit" className="btn-solid btn-block" disabled={busy}>
              {busy ? 'Giriş yapılıyor…' : 'Giriş yap'}
            </button>
          </form>
        ) : (
          <form className="editorial-form auth-card" onSubmit={handleRegister}>
            <div className="account-field-grid">
              <label className="underline-field">
                <span>Ad</span>
                <input type="text" name="firstName" required maxLength={80} autoComplete="given-name" />
              </label>
              <label className="underline-field">
                <span>Soyad</span>
                <input type="text" name="lastName" required maxLength={80} autoComplete="family-name" />
              </label>
            </div>
            <label className="underline-field">
              <span>Telefon (isteğe bağlı)</span>
              <input type="tel" name="phone" maxLength={32} autoComplete="tel" placeholder="+90 5xx xxx xx xx" />
            </label>
            <label className="underline-field">
              <span>E-posta</span>
              <input type="email" name="email" required autoComplete="email" maxLength={254} placeholder="ornek@alanadi.com" />
            </label>
            <PasswordInput
              label="Parola"
              name="password"
              value={regPassword}
              onChange={setRegPassword}
              autoComplete="new-password"
            />
            <PasswordInput
              label="Parola tekrarı"
              name="passwordConfirm"
              value={regConfirm}
              onChange={setRegConfirm}
              autoComplete="new-password"
            />
            <PasswordChecklist password={regPassword} confirm={regConfirm} />
            {error && <p role="alert" className="error">{error}</p>}
            <button type="submit" className="btn-solid btn-block" disabled={busy}>
              {busy ? 'Hesap oluşturuluyor…' : 'Hesap oluştur'}
            </button>
          </form>
        )}

        <p className="auth-guest-note">
          Üye olmadan verdiğiniz siparişleri sorgulamak için{' '}
          <a href="#takip" className="back-link">Misafir sipariş sorgulama →</a>
        </p>
      </div>
    </div>
  )
}

function ProfileSection({ customer, onUpdated }: { customer: Customer; onUpdated: (c: Customer) => void }) {
  const [firstName, setFirstName] = useState(customer.firstName)
  const [lastName, setLastName] = useState(customer.lastName)
  const [phone, setPhone] = useState(customer.phone)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    setFirstName(customer.firstName)
    setLastName(customer.lastName)
    setPhone(customer.phone)
  }, [customer])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const res = await api<{ customer: Customer }>('/account/me', 'PATCH', {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim(),
      })
      onUpdated(res.customer)
      setStatus('Bilgileriniz güncellendi.')
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section">
      <h1 className="account-title">ÜYELİK BİLGİLERİM</h1>

      <form className="account-form" onSubmit={save}>
        <h2 className="account-subheading">KİŞİSEL BİLGİLERİM</h2>
        <div className="account-field-grid">
          <label className="underline-field">
            <span>Ad</span>
            <input type="text" required maxLength={80} value={firstName} onChange={e => setFirstName(e.target.value)} />
          </label>
          <label className="underline-field">
            <span>Soyad</span>
            <input type="text" required maxLength={80} value={lastName} onChange={e => setLastName(e.target.value)} />
          </label>
          <label className="underline-field">
            <span>Telefon Numarası</span>
            <input type="tel" maxLength={32} value={phone} onChange={e => setPhone(e.target.value)} placeholder="+90 5xx xxx xx xx" />
          </label>
        </div>

        {error && <p role="alert" className="error">{error}</p>}
        {status && <p role="status" className="account-status">{status}</p>}

        <div className="account-submit-wrap">
          <button type="submit" className="btn-solid account-save-btn" disabled={busy}>
            {busy ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </form>

      <hr className="hairline account-section-divider" />

      <div className="account-contact">
        <h2 className="account-subheading">İLETİŞİM BİLGİLERİM</h2>
        <div className="account-contact-grid">
          <div>
            <span className="eyebrow">E-POSTA</span>
            <p className="account-contact-value">{customer.email}</p>
          </div>
          <div>
            <span className="eyebrow">ÜYELİK TARİHİ</span>
            <p className="account-contact-value">{new Date(customer.createdAt).toLocaleDateString('tr-TR')}</p>
          </div>
        </div>
      </div>
    </section>
  )
}

function PasswordSection() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    if (!evaluatePassword(newPassword).every(r => r.met)) {
      setError('Yeni parola tüm güvenlik gereksinimlerini karşılamalıdır.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Yeni parolalar eşleşmiyor.')
      return
    }
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await api('/account/password', 'POST', { currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setStatus('Parolanız güncellendi. Diğer aktif oturumlar kapatıldı.')
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Mevcut parola hatalı.' : message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section">
      <h1 className="account-title">ŞİFRE DEĞİŞTİRME</h1>
      <form className="account-form account-form--narrow" onSubmit={submit}>
        <PasswordInput
          label="Mevcut parola"
          name="currentPassword"
          value={currentPassword}
          onChange={setCurrentPassword}
          autoComplete="current-password"
        />
        <PasswordInput
          label="Yeni parola"
          name="newPassword"
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
        />
        <PasswordInput
          label="Yeni parola tekrarı"
          name="confirmPassword"
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
        />
        <PasswordChecklist password={newPassword} confirm={confirmPassword} />
        {error && <p role="alert" className="error">{error}</p>}
        {status && <p role="status" className="account-status">{status}</p>}
        <div className="account-submit-wrap">
          <button type="submit" className="btn-solid account-save-btn" disabled={busy}>
            {busy ? 'Güncelleniyor…' : 'Parolayı güncelle'}
          </button>
        </div>
      </form>
    </section>
  )
}

function CustomerOrders({ customerEmail }: { customerEmail: string }) {
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('')
  const { data, pending } = useResource<Page<Order>>('/account/orders?page=' + page, selectedId)

  if (selectedId) {
    return (
      <CustomerOrderDetail
        id={selectedId}
        customerEmail={customerEmail}
        onBack={() => setSelectedId('')}
      />
    )
  }

  return (
    <section className="account-section">
      <h1 className="account-title">SİPARİŞLERİM</h1>
      {!data ? pending : data.items.length === 0 ? (
        <div className="account-empty">
          <p className="muted">Hesabınıza bağlı henüz bir sipariş bulunmuyor.</p>
          <p className="muted account-empty-note">
            Üye olmadan verdiğiniz önceki siparişleri sipariş numarası ve e-posta ile sorgulamaya devam edebilirsiniz.
          </p>
          <div className="actions">
            <a href="#katalog" className="btn-solid">Koleksiyonu keşfet</a>
            <a href="#takip" className="btn-outline">Misafir sipariş sorgula</a>
          </div>
        </div>
      ) : (
        <>
          <div className="admin-list">
            {data.items.map(order => (
              <button
                type="button"
                className="list-entry"
                key={order.id}
                onClick={() => setSelectedId(order.id)}
              >
                <span className="entry-title">
                  {new Date(order.createdAt).toLocaleString('tr-TR')}
                  <small>{order.id}</small>
                </span>
                <span className="status-chip">{states[order.status]}</span>
                <strong className="entry-price">{money(order.totalKurus)}</strong>
              </button>
            ))}
          </div>
          <Pages page={page} next={data.items.length === data.limit} change={setPage} />
        </>
      )}
    </section>
  )
}

function CustomerOrderDetail({ id, customerEmail, onBack }: { id: string; customerEmail: string; onBack: () => void }) {
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { data: order, pending } = useResource<Order>('/account/orders/' + id, refresh)

  useEffect(() => {
    if (!order) return
    if (order.status === 'ODEME_BEKLIYOR' || (order.status === 'ONAYLANDI' && order.refundRequested)) {
      const timer = setTimeout(() => setRefresh(n => n + 1), 1200)
      return () => clearTimeout(timer)
    }
  }, [order])

  async function settle(outcome: 'success' | 'failure') {
    if (!order || busy) return
    setBusy(true)
    setError('')
    try {
      await api('/orders/' + order.id + '/settle', 'POST', { email: order.email || customerEmail, outcome })
      setRefresh(n => n + 1)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="account-section">
      <h1 className="account-title">SİPARİŞ DETAYI</h1>
      <div className="actions account-detail-bar">
        <button type="button" className="btn-outline btn-sm" onClick={onBack}>Siparişlere dön</button>
        <button type="button" className="btn-outline btn-sm" onClick={() => setRefresh(n => n + 1)}>Durumu yenile</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {!order ? pending : (
        <div className="track-result">
          <Receipt order={order} />
          {order.status === 'ODEME_BEKLIYOR' && order.payment?.status === 'PENDING' && !order.payment.cancelled && (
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
        </div>
      )}
    </section>
  )
}
