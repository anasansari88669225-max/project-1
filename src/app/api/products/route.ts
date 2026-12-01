import { handleError, ok } from '@/lib/api'
import { listProducts, type ProductQuery } from '@/lib/services/catalog'

export const dynamic = 'force-dynamic'

function parseQuery(url: URL): ProductQuery {
  const p = url.searchParams
  const num = (key: string): number | undefined => {
    const v = p.get(key)
    if (v == null || v.trim() === '') return undefined
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  const gender = p.get('gender')
  const sort = p.get('sort')

  return {
    q: p.get('q')?.slice(0, 100) ?? undefined,
    category: p.get('category') ?? undefined,
    gender: gender === 'MEN' || gender === 'WOMEN' || gender === 'UNISEX' ? gender : undefined,
    color: p.get('color') ?? undefined,
    size: p.get('size') ?? undefined,
    minPriceCents: num('minPrice') != null ? Math.round(num('minPrice')! * 100) : undefined,
    maxPriceCents: num('maxPrice') != null ? Math.round(num('maxPrice')! * 100) : undefined,
    inStock: p.get('inStock') === 'true',
    sort:
      sort === 'price-asc' || sort === 'price-desc' || sort === 'best' || sort === 'name'
        ? sort
        : 'newest',
    page: num('page'),
    perPage: num('perPage'),
  }
}

export async function GET(req: Request) {
  try {
    const data = await listProducts(parseQuery(new URL(req.url)))
    return ok(data)
  } catch (err) {
    return handleError(err)
  }
}
