export type Category = 'clothing' | 'footwear' | 'home'
export const categories = { clothing: 'Giyim', footwear: 'Ayakkabı', home: 'Ev eşyası' }
export type Variant = {
  sku: string
  priceKurus: number
  color: string
  size?: string
  shoeSize?: number
  dimensionsCm?: { width: number; height: number; depth: number }
  available?: number | null
}
export type Product = {
  id: string
  name: string
  category: Category
  description: string
  material: string
  status: 'draft' | 'published'
  variants: Variant[]
  images: { id: string; url: string; thumbnailUrl: string; color?: string }[]
}
export type Summary = Pick<Product, 'id' | 'name' | 'category' | 'status'> & {
  priceFromKurus: number
  thumbnailUrl: string | null
}
export type Order = {
  id: string
  status: 'ODEME_BEKLIYOR' | 'ONAYLANDI' | 'IPTAL' | 'IADE_EDILDI'
  createdAt: string
  totalKurus: number
  email?: string
  refundRequested?: boolean
  cancellationReason?: 'PAYMENT_FAILED' | 'PAYMENT_EXPIRED' | null
  items: { sku: string; productId: string; priceKurus: number; quantity: number }[]
  payment?: { status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED'; cancelled: boolean } | null
}
export type Customer = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  createdAt: string
}
export type Page<T> = { page: number; limit: number; items: T[] }
export const money = (value: number) => (value / 100).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' })
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
export async function api<T>(path: string, method = 'GET', data?: unknown, key?: string): Promise<T> {
  const headers = new Headers({ 'x-storefront': '1' })
  if (key) headers.set('Idempotency-Key', key)
  const file = data instanceof FormData
  if (!file && data !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch('/api' + path, {
    method, headers, body: file ? data : JSON.stringify(data), signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) {
    const messages: Record<number, string> = {
      400: 'Bilgileri kontrol edip tekrar deneyin.', 401: 'Giriş bilgilerinizi kontrol edin.',
      403: 'Bu işlem için yetkiniz yok.', 404: 'Kayıt bulunamadı.', 409: 'İşlem yapılamadı. Stok, SKU veya kayıt durumunu kontrol edin.',
      413: 'Görsel en fazla 5 MiB olabilir.', 415: 'JPEG, PNG veya WebP görsel kullanın.',
      422: 'Ürün artık satışta değil.', 429: 'Çok fazla deneme yapıldı. Biraz sonra tekrar deneyin.',
    }
    throw new ApiError(response.status, messages[response.status] ?? 'Hizmete şu an ulaşılamıyor.')
  }
  return response.status === 204 ? undefined as T : response.json()
}
export const message = (error: unknown) => error instanceof ApiError ? error.message : 'Bağlantı kurulamadı. Tekrar deneyin.'
