import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AccountPage } from './account.js'
import { StoreFooter, StoreHeader } from './Chrome.js'
import { Catalog, Cart, Detail, type Line } from './shop.js'
import { Track, type Lookup } from './track.js'
import { Admin } from './admin.js'
import { api, type Category, type Customer } from './model.js'
import './style.css'

function App() {
  const [route, setRoute] = useState(location.hash.slice(1) || 'katalog')
  const [cart, update] = useState<Line[]>([])
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [customer, setCustomer] = useState<Customer | null | undefined>(undefined)
  const customerId = useRef<string | undefined>(undefined)
  const [catalogCategory, setCatalogCategory] = useState<Category | ''>('')
  const [catalogQuery, setCatalogQuery] = useState('')
  const [scrollCommand, setScrollCommand] = useState<{ target: 'top' | 'catalog'; tick: number } | null>(null)
  const [overLight, setOverLight] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const count = cart.reduce((sum, line) => sum + line.quantity, 0)
  const isHome = route === 'katalog'
  const isAdmin = route === 'yonetim'

  function changeCustomer(next: Customer | null) {
    if (customerId.current !== next?.id) {
      customerId.current = next?.id
      setLookup(null)
    }
    setCustomer(next)
  }

  useEffect(() => {
    let active = true
    api<{ customer: Customer | null }>('/auth/session')
      .then(res => { if (active) changeCustomer(res.customer) })
      .catch(() => { if (active) changeCustomer(null) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    function navigate() {
      const next = location.hash.slice(1) || 'katalog'
      setRoute(next)
      if (next !== 'katalog') {
        window.scrollTo(0, 0)
      }
      document.querySelector('main')?.focus({ preventScroll: true })
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('snap-home', isHome)
    if (!isHome) setOverLight(true)
    return () => { document.documentElement.classList.remove('snap-home') }
  }, [isHome])

  const handleSelectCategory = useCallback((category: Category | '', query?: string, scrollTo: 'top' | 'catalog' = 'catalog') => {
    setCatalogCategory(category)
    if (query !== undefined) setCatalogQuery(query)
    if (location.hash.slice(1) !== 'katalog') {
      location.hash = 'katalog'
    }
    setScrollCommand(prev => ({ target: scrollTo, tick: (prev?.tick ?? 0) + 1 }))
  }, [])

  function add(line: Line) {
    const current = cart.find(item => item.variant.sku === line.variant.sku)
    update(current ? cart.map(item => item === current ? { ...line, quantity: current.quantity + line.quantity } : item) : [...cart, line])
  }

  if (isAdmin) {
    return (
      <div className="admin-layout">
        <Admin />
      </div>
    )
  }

  return (
    <div className="storefront-layout">
      <StoreHeader
        route={route}
        solid={!isHome || overLight}
        count={count}
        customer={customer}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        onSelectCategory={handleSelectCategory}
      />
      <main
        tabIndex={-1}
        key={route}
        className={isHome ? 'main-home' : 'main-page'}
      >
        {route.startsWith('urun/') ? (
          <Detail id={route.slice(5)} cart={cart} add={add} />
        ) : route === 'sepet' ? (
          <Cart
            cart={cart}
            update={update}
            customerEmail={customer?.email}
            checkout={(email, orderId) => {
              // A checkout can finish after navigation and logout.
              if (customer?.id !== customerId.current) return
              setLookup({ email, orderId })
              update([])
              location.hash = 'odeme'
            }}
          />
        ) : route === 'hesap' ? (
          <AccountPage
            key={customer?.id}
            customer={customer}
            onAuthChange={next => {
              if (customer?.id === customerId.current) changeCustomer(next)
            }}
          />
        ) : route === 'takip' || route === 'odeme' ? (
          <Track key={customer?.id} initial={route === 'odeme' ? lookup : null} />
        ) : (
          <Catalog
            category={catalogCategory}
            setCategory={setCatalogCategory}
            search={catalogQuery}
            setSearch={setCatalogQuery}
            scrollCommand={scrollCommand}
            onLightSurfaceChange={setOverLight}
          />
        )}
      </main>
      <StoreFooter
        onSelectCategory={handleSelectCategory}
        onOpenSearch={() => setSearchOpen(true)}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
