/**
 * Replace the catalog (categories, products, variants, accessories) with the
 * contents of scripts/catalog/catalog.json.
 *
 *   python scripts/catalog/build_catalog.py      # spreadsheet -> catalog.json
 *   npm run import:hit -- --yes                  # catalog.json -> database
 *
 * - Backs up the existing catalog to scripts/catalog/backups/ before deleting.
 * - Leaves users, leads, services, clients, resources and the media library alone.
 * - Product images are uploaded once; their media IDs are cached in
 *   scripts/catalog/media-manifest.json so re-runs don't upload them again.
 * - Safe to re-run: every run wipes and rebuilds the catalog from the JSON.
 */
import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

import { getPayload, type Payload } from 'payload'

import config from '../src/payload.config'

type Spec = { label: string; value: string }

type CatalogCategory = { key: string; name: string; icon: string; description: string; sortOrder: number }

type CatalogProduct = {
  name: string
  category: string
  subCategory: string
  brand: string
  series: string
  modelCode: string
  isFeatured: boolean
  shortDescription: string
  description: string
  applications: string[]
  keyFeatures: string[]
  standardsSupported: string[]
  specTable: Spec[]
  heroImage: string | null
  metaTitle?: string
  metaDescription?: string
  metaKeywords?: string
  ogTitle?: string
  ogDescription?: string
}

type CatalogVariant = {
  product: string
  modelName: string
  type: string
  displayOrder: number
  featuredVariant: boolean
  majorLoads: string
  minorLoads: string
  resolution: string
  shortDescription: string
  features: string[]
  standards: string[]
  specTable: Spec[]
}

type CatalogAccessory = {
  name: string
  category: 'standard' | 'optional'
  description: string
  products: string[]
  variants: { product: string; modelName: string }[]
}

type Catalog = {
  imageDir: string
  categories: CatalogCategory[]
  products: CatalogProduct[]
  variants: CatalogVariant[]
  accessories: CatalogAccessory[]
}

type ID = number | string

const dirname = path.dirname(fileURLToPath(import.meta.url))
const CATALOG_DIR = path.join(dirname, 'catalog')
const CATALOG_FILE = path.join(CATALOG_DIR, 'catalog.json')
const MANIFEST_FILE = path.join(CATALOG_DIR, 'media-manifest.json')
const BACKUP_DIR = path.join(CATALOG_DIR, 'backups')

const CATALOG_COLLECTIONS = ['products', 'productVariants', 'accessories', 'categories'] as const

// The DB pool defaults to 10 connections; stay well under it.
const CONCURRENCY = 5

/** Run `fn` over `items` with at most `limit` in flight; results keep input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const toRows = <K extends string>(key: K, values: string[]) => values.map((v) => ({ [key]: v }) as Record<K, string>)

function step(label: string) {
  const start = Date.now()
  process.stdout.write(`• ${label}... `)
  return (detail = '') => console.log(`done${detail ? ` (${detail})` : ''} in ${((Date.now() - start) / 1000).toFixed(1)}s`)
}

async function backup(payload: Payload) {
  const done = step('Backing up current catalog')
  const out: Record<string, unknown[]> = {}
  for (const collection of CATALOG_COLLECTIONS) {
    const res = await payload.find({ collection, pagination: false, depth: 0, overrideAccess: true })
    out[collection] = res.docs
  }
  await fs.mkdir(BACKUP_DIR, { recursive: true })
  const file = path.join(BACKUP_DIR, `catalog-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  await fs.writeFile(file, JSON.stringify(out, null, 2))
  done(`${Object.entries(out).map(([k, v]) => `${k}=${v.length}`).join(', ')} -> ${path.relative(process.cwd(), file)}`)
}

async function wipe(payload: Payload) {
  const done = step('Deleting existing catalog records')
  const counts: string[] = []
  // Products first: they hold the relationships to variants and accessories.
  for (const collection of CATALOG_COLLECTIONS) {
    const res = await payload.delete({ collection, where: { id: { exists: true } }, depth: 0, overrideAccess: true })
    if (res.errors.length) {
      throw new Error(`Failed deleting ${collection}: ${res.errors.map((e) => e.message).join('; ')}`)
    }
    counts.push(`${collection}=${res.docs.length}`)
  }
  done(counts.join(', '))
}

async function uploadImages(payload: Payload, catalog: Catalog): Promise<Map<string, ID>> {
  const done = step('Uploading product images')
  let manifest: Record<string, ID> = {}
  try {
    manifest = JSON.parse(await fs.readFile(MANIFEST_FILE, 'utf8'))
  } catch {
    // first run
  }

  const files = [...new Set(catalog.products.map((p) => p.heroImage).filter((f): f is string => !!f))]
  const altFor = new Map(catalog.products.filter((p) => p.heroImage).map((p) => [p.heroImage as string, p.name]))
  let uploaded = 0

  await mapLimit(files, CONCURRENCY, async (filename) => {
    const cached = manifest[filename]
    if (cached != null) {
      const existing = await payload
        .findByID({ collection: 'media', id: cached, depth: 0, overrideAccess: true, disableErrors: true })
        .catch(() => null)
      if (existing) return
    }
    const data = await fs.readFile(path.join(catalog.imageDir, filename))
    const doc = await payload.create({
      collection: 'media',
      data: { alt: altFor.get(filename) ?? filename },
      file: { data, mimetype: 'image/jpeg', name: filename, size: data.length },
      depth: 0,
      overrideAccess: true,
    })
    manifest[filename] = doc.id
    uploaded++
  })

  await fs.writeFile(MANIFEST_FILE, JSON.stringify(manifest, null, 2))
  done(`${uploaded} uploaded, ${files.length - uploaded} reused`)
  return new Map(Object.entries(manifest))
}

async function run() {
  const confirmed = process.argv.includes('--yes')
  const catalog: Catalog = JSON.parse(await fs.readFile(CATALOG_FILE, 'utf8'))
  console.log(
    `Catalog: ${catalog.categories.length} categories, ${catalog.products.length} products, ` +
      `${catalog.variants.length} variants, ${catalog.accessories.length} accessories`,
  )
  if (!confirmed) {
    console.log('\nThis DELETES all categories, products, variants and accessories, then imports the catalog.')
    console.log('Re-run with --yes to proceed.')
    process.exit(0)
  }

  const payload = await getPayload({ config })
  const t0 = Date.now()

  await backup(payload)
  await wipe(payload)
  const media = await uploadImages(payload, catalog)
  const mediaID = (file: string | null) => (file ? media.get(file) ?? null : null)

  // Categories (use a featured product's photo as the category image)
  let done = step('Creating categories')
  const categoryIDs = new Map<string, ID>()
  for (const cat of catalog.categories) {
    const inCat = catalog.products.filter((p) => p.category === cat.key && p.heroImage)
    const cover = inCat.find((p) => p.isFeatured) ?? inCat[0]
    const doc = await payload.create({
      collection: 'categories',
      data: {
        name: cat.name,
        slug: '', // generated from name by the collection hook
        description: cat.description,
        icon: cat.icon,
        sortOrder: cat.sortOrder,
        status: 'active',
        featured: true,
        heroImage: (cover && mediaID(cover.heroImage)) as number | null,
      },
      depth: 0,
      overrideAccess: true,
    })
    categoryIDs.set(cat.key, doc.id)
  }
  done(`${categoryIDs.size}`)

  // Accessories
  done = step('Creating accessories')
  const accessoryIDs = await mapLimit(catalog.accessories, CONCURRENCY, async (acc) => {
    const doc = await payload.create({
      collection: 'accessories',
      data: { name: acc.name, category: acc.category, description: acc.description || undefined },
      depth: 0,
      overrideAccess: true,
    })
    return doc.id
  })
  done(`${accessoryIDs.length}`)

  // Accessory links per product / variant.
  // An accessory linked to a product without naming any of *that product's* variants applies to all of them.
  const productAccessories = new Map<string, ID[]>()
  const restrictedAccessories = new Map<string, ID[]>() // key: product|model
  const productHasRestricted = new Set<string>()
  catalog.accessories.forEach((acc, i) => {
    const id = accessoryIDs[i]
    for (const product of acc.products) {
      productAccessories.set(product, [...(productAccessories.get(product) ?? []), id])
      const own = acc.variants.filter((v) => v.product === product)
      if (own.length) productHasRestricted.add(product)
      for (const v of own) {
        const key = `${product}|${v.modelName}`
        restrictedAccessories.set(key, [...(restrictedAccessories.get(key) ?? []), id])
      }
    }
  })
  const unrestrictedFor = (product: string) =>
    catalog.accessories
      .map((acc, i) => ({ acc, id: accessoryIDs[i] }))
      .filter(({ acc }) => acc.products.includes(product) && !acc.variants.some((v) => v.product === product))
      .map(({ id }) => id)

  // Products (variants are linked once they exist)
  done = step('Creating products')
  const productIDs = new Map<string, ID>()
  await mapLimit(catalog.products, CONCURRENCY, async (p) => {
    const hero = mediaID(p.heroImage)
    const doc = await payload.create({
      collection: 'products',
      data: {
        name: p.name,
        slug: '', // generated from name by the collection hook
        category: categoryIDs.get(p.category) as number,
        subCategory: p.subCategory,
        brand: p.brand || undefined,
        series: p.series || undefined,
        modelCode: p.modelCode || undefined,
        isFeatured: p.isFeatured,
        heroImage: hero as number | null,
        shortDescription: p.shortDescription || undefined,
        description: p.description || undefined,
        applications: p.applications.join('\n') || undefined,
        keyFeatures: toRows('feature', p.keyFeatures),
        standardsSupported: toRows('standard', p.standardsSupported),
        specTable: p.specTable,
        variantSelectorType: 'dropdown',
        accessories: (productAccessories.get(p.name) ?? []) as number[],
        metaTitle: p.metaTitle,
        metaDescription: p.metaDescription,
        metaKeywords: p.metaKeywords,
        ogTitle: p.ogTitle,
        ogDescription: p.ogDescription,
        ogImage: hero as number | null,
      },
      depth: 0,
      overrideAccess: true,
    })
    productIDs.set(p.name, doc.id)
  })
  done(`${productIDs.size}`)

  // Variants
  done = step('Creating variants')
  const variantIDs = await mapLimit(catalog.variants, CONCURRENCY, async (v) => {
    const accessories = productHasRestricted.has(v.product)
      ? [...unrestrictedFor(v.product), ...(restrictedAccessories.get(`${v.product}|${v.modelName}`) ?? [])]
      : [] // empty -> the site falls back to the product's accessories
    const doc = await payload.create({
      collection: 'productVariants',
      data: {
        modelName: v.modelName,
        type: v.type || undefined,
        majorLoads: v.majorLoads || undefined,
        minorLoads: v.minorLoads || undefined,
        resolution: v.resolution || undefined,
        shortDescription: v.shortDescription || undefined,
        features: toRows('feature', v.features),
        standards: toRows('standard', v.standards),
        specTable: v.specTable,
        accessories: accessories as number[],
        parentFamily: productIDs.get(v.product) as number,
        featuredVariant: v.featuredVariant,
        displayOrder: v.displayOrder,
      },
      depth: 0,
      overrideAccess: true,
    })
    return doc.id
  })
  done(`${variantIDs.length}`)

  // Link variants back to their product, in display order
  done = step('Linking variants to products')
  const byProduct = new Map<string, { id: ID; order: number }[]>()
  catalog.variants.forEach((v, i) => {
    byProduct.set(v.product, [...(byProduct.get(v.product) ?? []), { id: variantIDs[i], order: v.displayOrder }])
  })
  await mapLimit([...byProduct.entries()], CONCURRENCY, async ([product, list]) => {
    await payload.update({
      collection: 'products',
      id: productIDs.get(product) as ID,
      data: { variants: list.sort((a, b) => a.order - b.order).map((x) => x.id) as number[] },
      depth: 0,
      overrideAccess: true,
    })
  })
  done(`${byProduct.size} products`)

  console.log(`\nImport complete in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  process.exit(0)
}

run().catch((err) => {
  console.error('\nImport failed:', err)
  process.exit(1)
})
