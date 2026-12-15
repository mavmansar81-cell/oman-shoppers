import { supabase } from '@/lib/supabase'
import {
  type Category,
  type Device,
  type Product,
  type Retailer,
  PRODUCTS,
} from '@/data/products'
import { seedOffers, type Offer, type ProductType } from '@/data/offers'

type SupabaseMasterProduct = {
  master_product_id: string
  category_id: string
  brand_id: string
  product_type_id: string
  product_name: string
  model_number: string
}

type SupabaseBrand = { brand_id: string; brand_name: string }
type SupabaseCategory = { category_id: string; category_name: string }
type SupabaseProductType = { product_type_id: string; product_type_name: string }
type SupabaseCompany = { company_id: string; company_name: string | null }
type SupabaseRetailerProduct = {
  retailer_product_id: string
  company_id: string
  master_product_id: string
  retailer_product_code: string
  listed_price: number
}
type SupabaseProductImage = {
  image_id: string
  retailer_product_id: string
  image_url: string
  display_order: number
}
type SupabaseSpecification = {
  specification_id: string
  master_product_id: string
  specification_name: string
  specification_value: string
}

export type CatalogSource = 'supabase' | 'fallback'

export type SupabaseCatalog = {
  products: Product[]
  offers: Offer[]
  source: CatalogSource
}

function mapCategory(categoryName: string, productTypeName: string): Exclude<Category, 'All'> {
  const category = categoryName.toLowerCase()
  const type = productTypeName.toLowerCase()
  if (category.includes('laptop') || type.includes('laptop')) return 'Laptops'
  if (category.includes('gaming') || type.includes('game') || type.includes('console')) return 'Gaming'
  if (category.includes('phone') || category.includes('smartphone') || category.includes('tablet') || type.includes('phone') || type.includes('tablet')) return 'Mobiles'
  return 'Audio'
}

function mapDevice(category: Exclude<Category, 'All'>, productTypeName: string): Device {
  const type = productTypeName.toLowerCase()
  if (category === 'Laptops') return 'laptop'
  if (category === 'Gaming') return 'gaming'
  if (category === 'Audio' && (type.includes('ear') || type.includes('headphone') || type.includes('speaker'))) return 'audio'
  if (category === 'Mobiles') return 'mobile'
  return 'audio'
}

function mapProductType(category: Exclude<Category, 'All'>): ProductType {
  if (category === 'Mobiles') return 'Mobile'
  if (category === 'Laptops') return 'Laptop'
  if (category === 'Gaming') return 'Gaming'
  return 'Accessory'
}

function warnSupabase(label: string, error: unknown) {
  const item = error as { code?: unknown; message?: unknown; hint?: unknown } | null
  console.warn(`Supabase catalog fallback (${label})`, {
    code: item?.code ?? 'unknown',
    message: item?.message ?? (error instanceof Error ? error.message : String(error)),
    hint: item?.hint ?? null,
  })
}

let warnedMissingSupabaseConfig = false

export async function loadSupabaseCatalog(): Promise<SupabaseCatalog> {
  if (!supabase) {
    if (!warnedMissingSupabaseConfig) {
      console.warn('Supabase catalog fallback (configuration)', {
        code: 'MISSING_CONFIG',
        message: 'Supabase URL and anon key are required to load the live catalogue',
        hint: 'Using the existing static catalogue and browser offers',
      })
      warnedMissingSupabaseConfig = true
    }
    return fallbackCatalog()
  }

  try {
    const [
      masterResult,
      brandResult,
      categoryResult,
      typeResult,
      specificationResult,
      retailerResult,
      companyResult,
      imageResult,
    ] = await Promise.all([
      supabase
        .from('master_products')
        .select('master_product_id, category_id, brand_id, product_type_id, product_name, model_number'),
      supabase
        .from('brands')
        .select('brand_id, brand_name'),
      supabase
        .from('categories')
        .select('category_id, category_name'),
      supabase
        .from('product_types')
        .select('product_type_id, product_type_name'),
      supabase
        .from('product_specifications')
        .select('specification_id, master_product_id, specification_name, specification_value'),
      supabase
        .from('retailer_products')
        .select('retailer_product_id, company_id, master_product_id, retailer_product_code, listed_price'),
      supabase
        .from('companies')
        .select('company_id, company_name'),
      supabase
        .from('product_images')
        .select('image_id, retailer_product_id, image_url, display_order'),
    ])

    const results = [
      ['master_products', masterResult],
      ['brands', brandResult],
      ['categories', categoryResult],
      ['product_types', typeResult],
      ['product_specifications', specificationResult],
      ['retailer_products', retailerResult],
      ['companies', companyResult],
      ['product_images', imageResult],
    ] as const

    for (const [label, result] of results) {
      if (result.error) {
        warnSupabase(label, result.error)
        return fallbackCatalog()
      }
    }

    const masterRows = (masterResult.data ?? []) as SupabaseMasterProduct[]
    if (masterRows.length === 0) {
      console.warn('Supabase catalog fallback (master_products)', {
        code: 'EMPTY_RESULT',
        message: 'master_products returned zero rows',
        hint: 'Using the existing static catalogue and browser offers',
      })
      return fallbackCatalog()
    }

    const brands = new Map(
      ((brandResult.data ?? []) as SupabaseBrand[]).map((row) => [row.brand_id, row.brand_name]),
    )
    const categories = new Map(
      ((categoryResult.data ?? []) as SupabaseCategory[]).map((row) => [row.category_id, row.category_name]),
    )
    const types = new Map(
      ((typeResult.data ?? []) as SupabaseProductType[]).map((row) => [row.product_type_id, row.product_type_name]),
    )
    const companies = new Map<string, SupabaseCompany>(
      ((companyResult.data ?? []) as SupabaseCompany[]).map((row) => [String(row.company_id), row]),
    )

    const specifications = (specificationResult.data ?? []) as SupabaseSpecification[]
    const specsByProduct = new Map<string, string[]>()
    for (const spec of specifications) {
      const list = specsByProduct.get(spec.master_product_id) ?? []
      list.push(`${spec.specification_name}: ${spec.specification_value}`)
      specsByProduct.set(spec.master_product_id, list)
    }

    const products: Product[] = masterRows.map((row) => {
      const brand = brands.get(row.brand_id) ?? ''
      const categoryName = categories.get(row.category_id) ?? ''
      const productTypeName = types.get(row.product_type_id) ?? ''
      const category = mapCategory(categoryName, productTypeName)
      const terms = [
        row.product_name,
        brand,
        row.model_number,
        ...specsByProduct.get(row.master_product_id) ?? [],
      ]
        .join(' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)

      return {
        id: row.master_product_id,
        name: row.product_name,
        brand,
        category,
        device: mapDevice(category, productTypeName),
        terms: Array.from(new Set(terms)),
        retailers: [],
      }
    })

    const retailerRows = (retailerResult.data ?? []) as SupabaseRetailerProduct[]
    const imageRows = ((imageResult.data ?? []) as SupabaseProductImage[]).sort(
      (a, b) => a.display_order - b.display_order,
    )
    const imagesByRetailer = new Map<string, SupabaseProductImage[]>()
    for (const image of imageRows) {
      const list = imagesByRetailer.get(image.retailer_product_id) ?? []
      list.push(image)
      imagesByRetailer.set(image.retailer_product_id, list)
    }

    const offers: Offer[] = retailerRows.map((row) => {
      const product = products.find((item) => item.id === row.master_product_id)
      const retailerId = String(row.company_id)
      const companyName = companies.get(retailerId)?.company_name ?? ''
      const images = imagesByRetailer.get(row.retailer_product_id) ?? []
      const specs = (specsByProduct.get(row.master_product_id) ?? []).slice(0, 3)

      return {
        productId: row.retailer_product_id,
        retailerId,
        shop: companyName,
        store: companyName,
        type: mapProductType(product?.category ?? 'Audio'),
        brand: product?.brand ?? '',
        name: product?.name ?? '',
        model: row.retailer_product_code,
        specs: [
          specs[0] ?? product?.category ?? '',
          specs[1] ?? product?.brand ?? '',
          specs[2] ?? '',
        ],
        listedPrice: Number(row.listed_price),
        maxPrice: 0,
        minPrice: 0,
        offerActive: true,
        offerFrom: '',
        offerTo: '',
        negotiable: false,
        image1: images[0]?.image_url ?? '',
        image2: images[1]?.image_url ?? '',
        leadEmail: '',
        leadPhone: '',
        updated: '',
        priceUpdatedAt: null,
        lastSeenAt: null,
        image1Path: null,
        image2Path: null,
        documentPaths: [],
        marketSlug: row.master_product_id,
        masterLink: {
          masterProductId: row.master_product_id,
          status: 'approved',
          score: 1,
          reason: 'Linked by retailer_products.master_product_id.',
          candidateProductId: row.master_product_id,
          reviewedBy: null,
          reviewedAt: null,
        },
      }
    })

    const retailersByProduct = new Map<string, Retailer[]>()
    for (const offer of offers) {
      if (!Number.isFinite(offer.listedPrice) || offer.listedPrice <= 0) continue
      const productId = offer.masterLink?.masterProductId ?? offer.marketSlug ?? ''
      const list = retailersByProduct.get(productId) ?? []
      list.push({
        shop: offer.shop,
        area: offer.store,
        price: offer.listedPrice,
        updated: '',
        sample: offer.shop.includes('(Sample row)'),
        retailerId: offer.retailerId,
        retailerProductId: offer.productId,
        priceUpdatedAt: null,
      })
      retailersByProduct.set(productId, list)
    }

    for (const product of products) {
      product.retailers = retailersByProduct.get(product.id) ?? []
    }

    return { products, offers, source: 'supabase' }
  } catch (error) {
    warnSupabase('catalog request', error)
    return fallbackCatalog()
  }
}

function fallbackCatalog(): SupabaseCatalog {
  return { products: PRODUCTS, offers: seedOffers(), source: 'fallback' }
}

export function searchSupabaseCatalog(query: string, products: Product[]) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return products.map((product) => ({ product, score: 0 }))

  return products
    .map((product) => {
      const haystack = `${product.name} ${product.brand} ${product.terms.join(' ')}`.toLowerCase()
      let score = 0
      for (const word of words) {
        if (haystack.includes(word)) score += 1
      }
      return { product, score }
    })
    .filter((hit) => hit.score === words.length)
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name))
}
