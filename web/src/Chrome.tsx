import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, categories, money, type Category, type Customer, type Page, type Summary } from './model.js'
import { AccountIcon, BagIcon, CloseIcon, EmblemIcon, MenuIcon, SearchIcon } from './icons.js'

type HeaderProps = {
  route: string
  solid: boolean
  count: number
  customer: Customer | null | undefined
  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
  onSelectCategory: (category: Category | '', query?: string, scrollTo?: 'top' | 'catalog') => void
}

export function StoreHeader({
  route,
  solid,
  count,
  customer,
  searchOpen,
  setSearchOpen,
  onSelectCategory,
}: HeaderProps) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<Summary[] | null>(null)
  const [loading, setLoading] = useState(false)
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  const searchBtnRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setDrawerOpen(false)
    setSearchOpen(false)
  }, [route, setSearchOpen])

  useEffect(() => {
    if (!drawerOpen && !searchOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (searchOpen) {
        setSearchOpen(false)
        searchBtnRef.current?.focus()
      } else if (drawerOpen) {
        setDrawerOpen(false)
        menuBtnRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen, searchOpen, setSearchOpen])

  useEffect(() => {
    if (!searchOpen) return
    setDrawerOpen(false)
    searchInputRef.current?.focus()
  }, [searchOpen])

  useEffect(() => {
    if (!searchOpen) return
    const q = term.trim()
    if (!q) {
      setResults(null)
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q, limit: '6', page: '1' })
      api<Page<Summary>>('/products?' + params)
        .then(data => { if (active) setResults(data.items) })
        .catch(() => { if (active) setResults([]) })
        .finally(() => { if (active) setLoading(false) })
    }, 200)
    return () => { active = false; clearTimeout(timer) }
  }, [term, searchOpen])

  const headerSolid = solid || drawerOpen || searchOpen

  function toggleDrawer() {
    setSearchOpen(false)
    setDrawerOpen(open => !open)
  }

  function toggleSearch() {
    setDrawerOpen(false)
    setSearchOpen(!searchOpen)
  }

  function pickCategory(category: Category | '', scrollTo: 'top' | 'catalog' = 'catalog') {
    setDrawerOpen(false)
    setSearchOpen(false)
    onSelectCategory(category, '', scrollTo)
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault()
    const clean = term.trim()
    setSearchOpen(false)
    onSelectCategory('', clean, 'catalog')
  }

  return (
    <>
      <header className={headerSolid ? 'site-header site-header--solid' : 'site-header site-header--glass'}>
        <div className="header-inner">
          <div className="header-left">
            <button
              ref={menuBtnRef}
              type="button"
              className="icon-btn"
              aria-label={drawerOpen ? 'Menüyü kapat' : 'Menüyü aç'}
              aria-expanded={drawerOpen}
              aria-controls="category-drawer"
              onClick={toggleDrawer}
            >
              {drawerOpen ? <CloseIcon /> : <MenuIcon />}
            </button>
            <a
              href="#katalog"
              className="brand-mark"
              aria-label="UĞUR Ana Sayfa"
              onClick={() => onSelectCategory('', '', 'top')}
            >
              <EmblemIcon />
              <span className="brand-wordmark">UĞUR</span>
            </a>
          </div>

          <div className="header-right">
            <button
              ref={searchBtnRef}
              type="button"
              className="icon-btn"
              aria-label={searchOpen ? 'Aramayı kapat' : 'Arama aç'}
              aria-expanded={searchOpen}
              aria-controls="search-overlay"
              onClick={toggleSearch}
            >
              {searchOpen ? <CloseIcon /> : <SearchIcon />}
            </button>
            <a
              href="#hesap"
              className="icon-btn account-trigger"
              aria-label={customer ? `Hesabım (${customer.firstName})` : 'Hesabım'}
              aria-current={route === 'hesap' ? 'page' : undefined}
              title={customer ? `${customer.firstName} ${customer.lastName}` : 'Hesabım'}
            >
              <AccountIcon />
              {customer && <span className="account-dot" aria-hidden="true" />}
            </a>
            <a
              href="#sepet"
              className="icon-btn bag-trigger"
              aria-label={`Sepet (${count} ürün)`}
              aria-current={route === 'sepet' ? 'page' : undefined}
              title="Sepet"
            >
              <BagIcon />
              {count > 0 && <span className="bag-badge" aria-hidden="true">{count}</span>}
            </a>
          </div>
        </div>
      </header>

      {drawerOpen && (
        <div className="overlay-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside
            id="category-drawer"
            className="category-drawer"
            aria-label="Kategori menüsü"
            onClick={e => e.stopPropagation()}
          >
            <nav className="drawer-nav" aria-label="Koleksiyonlar">
              <a
                href="#katalog"
                className="drawer-link drawer-link--seasonal"
                onClick={e => { e.preventDefault(); pickCategory('', 'top') }}
              >
                YENİ YIL SEÇKİSİ
              </a>
              <a
                href="#katalog"
                className="drawer-link"
                onClick={e => { e.preventDefault(); pickCategory('', 'catalog') }}
              >
                TÜM KOLEKSİYON
              </a>
              {(Object.keys(categories) as Category[]).map(key => (
                <a
                  key={key}
                  href="#katalog"
                  className="drawer-link"
                  onClick={e => { e.preventDefault(); pickCategory(key, 'catalog') }}
                >
                  {categories[key].toLocaleUpperCase('tr-TR')}
                </a>
              ))}
              <hr className="drawer-divider" />
              <a href="#hesap" className="drawer-link drawer-link--muted" onClick={() => setDrawerOpen(false)}>
                HESABIM
              </a>
              <a href="#takip" className="drawer-link drawer-link--muted" onClick={() => setDrawerOpen(false)}>
                SİPARİŞ TAKİBİ
              </a>
              <a href="#yonetim" className="drawer-link drawer-link--muted" onClick={() => setDrawerOpen(false)}>
                YÖNETİM PANELİ
              </a>
            </nav>
          </aside>
        </div>
      )}

      {searchOpen && (
        <div className="overlay-backdrop overlay-backdrop--search" onClick={() => setSearchOpen(false)}>
          <div
            id="search-overlay"
            className="search-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Ürün arama"
            onClick={e => e.stopPropagation()}
          >
            <form className="search-overlay-form" onSubmit={submitSearch}>
              <SearchIcon />
              <input
                ref={searchInputRef}
                type="search"
                value={term}
                maxLength={100}
                placeholder="Ürün, kategori veya SKU ara…"
                aria-label="Koleksiyonda ara"
                onChange={e => setTerm(e.target.value)}
              />
              {term && (
                <button type="button" className="text-btn" onClick={() => setTerm('')}>
                  Temizle
                </button>
              )}
              <button type="submit" className="btn-solid btn-sm">Ara</button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Aramayı kapat"
                onClick={() => setSearchOpen(false)}
              >
                <CloseIcon />
              </button>
            </form>

            <div className="search-overlay-body">
              {!term.trim() ? (
                <div className="search-shortcuts">
                  <span className="eyebrow">KOLEKSİYONLAR</span>
                  <div className="shortcut-row">
                    {(Object.keys(categories) as Category[]).map(key => (
                      <button
                        key={key}
                        type="button"
                        className="shortcut-link"
                        onClick={() => pickCategory(key, 'catalog')}
                      >
                        {categories[key]}
                      </button>
                    ))}
                  </div>
                </div>
              ) : loading ? (
                <p className="muted" role="status">Aranıyor…</p>
              ) : results && results.length > 0 ? (
                <div className="search-results">
                  {results.map(item => (
                    <a
                      key={item.id}
                      href={'#urun/' + item.id}
                      className="search-result-item"
                      onClick={() => setSearchOpen(false)}
                    >
                      <div className="search-thumb">
                        {item.thumbnailUrl ? <img src={'/api' + item.thumbnailUrl} alt="" /> : null}
                      </div>
                      <div>
                        <span className="eyebrow">{categories[item.category]}</span>
                        <strong>{item.name}</strong>
                        <span>{money(item.priceFromKurus)}</span>
                      </div>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="muted" role="status">Eşleşen ürün bulunamadı.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

type FooterProps = {
  onSelectCategory: (category: Category | '', query?: string, scrollTo?: 'top' | 'catalog') => void
  onOpenSearch: () => void
}

export function StoreFooter({ onSelectCategory, onOpenSearch }: FooterProps) {
  return (
    <footer className="site-footer">
      <div className="footer-grid">
        <div className="footer-col footer-col--brand">
          <a
            href="#katalog"
            className="footer-logo"
            onClick={() => onSelectCategory('', '', 'top')}
          >
            <EmblemIcon />
            <span className="brand-wordmark">UĞUR</span>
          </a>
          <p className="footer-note">
            Doğal malzemelerle tasarlanan zamansız giyim, kanvas ayakkabı ve yalın ev nesneleri.
          </p>
          <div className="footer-locale">
            <span className="footer-locale-label">Bölge / Para Birimi</span>
            <strong>Türkiye (₺) · Türkçe</strong>
          </div>
        </div>

        <nav className="footer-col" aria-label="Koleksiyonlar">
          <h2 className="footer-heading">KOLEKSİYONLAR</h2>
          <ul className="footer-links">
            <li>
              <a href="#katalog" onClick={e => { e.preventDefault(); onSelectCategory('', '', 'top') }}>
                Yeni Yıl Seçkisi
              </a>
            </li>
            <li>
              <a href="#katalog" onClick={e => { e.preventDefault(); onSelectCategory('', '', 'catalog') }}>
                Tüm Koleksiyon
              </a>
            </li>
            {(Object.keys(categories) as Category[]).map(key => (
              <li key={key}>
                <a href="#katalog" onClick={e => { e.preventDefault(); onSelectCategory(key, '', 'catalog') }}>
                  {categories[key]}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <nav className="footer-col" aria-label="Müşteri hizmetleri">
          <h2 className="footer-heading">MÜŞTERİ HİZMETLERİ</h2>
          <ul className="footer-links">
            <li>
              <a href="#hesap">Hesabım</a>
            </li>
            <li>
              <a href="#katalog" onClick={() => onSelectCategory('', '', 'catalog')}>Katalog</a>
            </li>
            <li>
              <a href="#takip">Sipariş takibi</a>
            </li>
            <li>
              <a href="#sepet">Sepet</a>
            </li>
            <li>
              <button type="button" className="footer-link-btn" onClick={onOpenSearch}>
                Ürün Arama
              </button>
            </li>
          </ul>
        </nav>

        <div className="footer-col">
          <h2 className="footer-heading">MARKA BİLGİLERİ</h2>
          <ul className="footer-links">
            <li>
              <a href="#yonetim">Yönetim</a>
            </li>
          </ul>
          <div className="footer-facts">
            <p>Sipariş sorgulama, sipariş numarası ve e-posta eşleşmesiyle yapılır.</p>
            <p>Stok rezervasyonu ve fiyat doğrulaması sipariş anında sunucu tarafından gerçekleştirilir.</p>
          </div>
        </div>
      </div>

      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} UĞUR</span>
        <div className="footer-legal">
          <span>Yerel Vitrin &amp; Sipariş Sistemi</span>
          <span>·</span>
          <span>Test Ödeme Modu</span>
          <span>·</span>
          <span>İstanbul</span>
        </div>
      </div>
    </footer>
  )
}
