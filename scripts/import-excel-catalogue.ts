/**
 * import-excel-catalogue.ts
 *
 * Automated Excel Importer & Parser for Horizon India Technologies Payload CMS.
 *
 * Usage:
 *   Dry-run (JSON catalogue output, no DB write):
 *     pnpm run import:excel:dry
 *     npx tsx scripts/import-excel-catalogue.ts --dry-run
 *
 *   Live Import (upsert into Payload CMS database):
 *     pnpm run import:excel
 *     npx tsx scripts/import-excel-catalogue.ts
 */

import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import XLSX from 'xlsx'
import { slugify } from '../src/lib/slugify.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// ---------------------------------------------------------------------------
// Configuration & CLI Arguments
// ---------------------------------------------------------------------------

const args = process.argv.slice(2)
const isDryRun = args.includes('--dry-run')
const isVerbose = args.includes('--verbose')

function getArgValue(flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined
}

const defaultDocsDir = path.resolve(__dirname, '../../../hit/docs')
const absoluteFallbackDocsDir = 'C:\\Users\\mailt\\Documents\\projects\\hit\\docs'
const docsDir =
  getArgValue('--docs-dir') ||
  (fs.existsSync(defaultDocsDir) ? defaultDocsDir : absoluteFallbackDocsDir)

const defaultOutFile = path.resolve(__dirname, '../src/data/consolidated-catalogue.json')
const outFile = getArgValue('--out') || defaultOutFile

// ---------------------------------------------------------------------------
// Category Icon Mapping
// ---------------------------------------------------------------------------

const CATEGORY_ICON_MAP: Record<string, string> = {
  'Brinell Hardness Testing Machines': 'Gauge',
  'Vickers Hardness Testing Machine': 'Gauge',
  'Micro Vickers Hardness Testing Machines': 'Gauge',
  'Impact Specimen Notch Broaching Machines': 'Wrench',
  'Universal Testing Machine': 'ArrowUpDown',
  'Compression Testing Machines': 'ArrowDownToLine',
  'Impact Testing Machines': 'Hammer',
  'Impact Testing Accessories': 'ShieldAlert',
  'Material Testing Equipment': 'Scale',
  'Digital Microscopes': 'Microscope',
  'Whole Slide Scanners': 'Scan',
  'Metallurgical Microscopes': 'Microscope',
  'Stereo Zoom Microscopes': 'Microscope',
  'Digital Video Microscopes': 'Video',
  'Monocular Zoom Microscopes': 'Microscope',
  'Illuminated Magnifiers': 'Sparkles',
  'Microscope Accessories': 'Layers',
}

function getCategoryIcon(name: string): string {
  if (CATEGORY_ICON_MAP[name]) return CATEGORY_ICON_MAP[name]
  const lower = name.toLowerCase()
  if (lower.includes('hardness') || lower.includes('gauge')) return 'Gauge'
  if (lower.includes('microscope')) return 'Microscope'
  if (lower.includes('impact')) return 'Hammer'
  if (lower.includes('universal') || lower.includes('testing')) return 'ArrowUpDown'
  if (lower.includes('compression')) return 'ArrowDownToLine'
  if (lower.includes('broach')) return 'Wrench'
  return 'Layers'
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ParsedSpecRow {
  label: string
  value: string
}

export interface ParsedFeatureRow {
  feature: string
}

export interface ParsedStandardRow {
  standard: string
}

export interface ParsedVariant {
  sourceFile: string
  parentProduct: string
  modelName: string
  type: string
  displayOrder: number
  featuredVariant: boolean
  majorLoads: string
  minorLoads: string
  resolution: string
  shortDescription: string
  features: ParsedFeatureRow[]
  standards: ParsedStandardRow[]
  specTable: ParsedSpecRow[]
  image?: string
  specSheetPdf?: string
  accessories: string[] // List of accessory names
}

export interface ParsedProduct {
  sourceFile: string
  name: string
  slug: string
  categoryName: string
  brand: string
  series: string
  modelCode: string
  isFeatured: boolean
  shortDescription: string
  description: string
  applications: string
  keyFeatures: ParsedFeatureRow[]
  standardsSupported: ParsedStandardRow[]
  specTable: ParsedSpecRow[]
  heroImage?: string
  galleryImages: string[]
  specSheetPdf?: string
  metaTitle: string
  metaDescription: string
  metaKeywords: string
  ogTitle: string
  ogDescription: string
  variants: ParsedVariant[]
  accessories: string[] // List of accessory names
}

export interface ParsedAccessory {
  sourceFile: string
  name: string
  category: 'standard' | 'optional'
  description: string
  imageFilename?: string
  linkedProductNames: string[]
  linkedVariantNames: string[]
}

export interface ParsedCategory {
  name: string
  slug: string
  icon: string
  description: string
  status: 'active' | 'draft'
  productCount: number
}

export interface ConsolidatedCatalogue {
  metadata: {
    generatedAt: string
    sourceDocsDir: string
    sourceFilesCount: number
    categoriesCount: number
    productsCount: number
    variantsCount: number
    accessoriesCount: number
    uniqueAccessoriesCount: number
  }
  categories: ParsedCategory[]
  products: ParsedProduct[]
  accessories: ParsedAccessory[]
}

// ---------------------------------------------------------------------------
// Standard Column Mappings
// ---------------------------------------------------------------------------

const STANDARD_PRODUCT_COLS = [
  'product_name',
  'category',
  'brand',
  'series',
  'model_code',
  'is_featured',
  'short_description',
  'full_description',
  'typical_applications',
  'feature_1',
  'feature_2',
  'feature_3',
  'feature_4',
  'feature_5',
  'feature_6',
  'standard_1',
  'standard_2',
  'standard_3',
  'standard_4',
  'spec_label_1',
  'spec_value_1',
  'spec_label_2',
  'spec_value_2',
  'spec_label_3',
  'spec_value_3',
  'spec_label_4',
  'spec_value_4',
  'spec_label_5',
  'spec_value_5',
  'spec_label_6',
  'spec_value_6',
  'hero_image',
  'gallery_image_1',
  'gallery_image_2',
  'gallery_image_3',
  'spec_sheet_pdf',
  'meta_title',
  'meta_description',
  'meta_keywords',
  'og_title',
  'og_description',
]

const STANDARD_VARIANT_COLS = [
  'parent_product_name',
  'variant_model_name',
  'type_description',
  'display_order',
  'is_featured_variant',
  'major_loads',
  'minor_loads',
  'resolution',
  'short_description',
  'feature_1',
  'feature_2',
  'feature_3',
  'standard_1',
  'standard_2',
  'spec_label_1',
  'spec_value_1',
  'spec_label_2',
  'spec_value_2',
  'spec_label_3',
  'spec_value_3',
  'spec_label_4',
  'spec_value_4',
  'variant_image',
  'spec_sheet_pdf',
]

function normalizeKey(str: string): string {
  return str
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function parseBool(val: any): boolean {
  if (typeof val === 'boolean') return val
  if (typeof val === 'number') return val === 1
  if (!val) return false
  const s = String(val).trim().toLowerCase()
  return s === 'yes' || s === 'true' || s === '1' || s === 'y'
}

function parseNumber(val: any, fallback = 1): number {
  if (typeof val === 'number' && !isNaN(val)) return val
  const parsed = parseInt(String(val || '').trim(), 10)
  return isNaN(parsed) ? fallback : parsed
}

function cleanString(val: any): string {
  if (val === null || val === undefined) return ''
  return String(val).trim()
}

// ---------------------------------------------------------------------------
// Excel Parsing Engine
// ---------------------------------------------------------------------------

export function parseExcelCatalogue(targetDocsDir: string): ConsolidatedCatalogue {
  if (!fs.existsSync(targetDocsDir)) {
    throw new Error(`Catalogue documents directory not found: ${targetDocsDir}`)
  }

  const files = fs
    .readdirSync(targetDocsDir)
    .filter((f) => f.endsWith('.xlsx') && !f.startsWith('~$'))
    .sort()

  if (files.length === 0) {
    throw new Error(`No .xlsx files found in ${targetDocsDir}`)
  }

  console.log(`\n📂 Reading ${files.length} Excel files from: ${targetDocsDir}\n`)

  const productsMap = new Map<string, ParsedProduct>()
  const rawVariants: ParsedVariant[] = []
  const accessoriesMap = new Map<string, ParsedAccessory>()
  const categoriesMap = new Map<string, ParsedCategory>()

  // -------------------------------------------------------------------------
  // PASS 1: Parse PRODUCTS from all sheets
  // -------------------------------------------------------------------------
  for (const file of files) {
    const filePath = path.join(targetDocsDir, file)
    const wb = XLSX.readFile(filePath)

    for (const sheetName of wb.SheetNames) {
      const sLower = sheetName.toLowerCase()
      if (
        !sLower.includes('product') ||
        sLower.includes('variant') ||
        sLower.includes('instruction')
      ) {
        continue
      }

      const rawData = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 }) as any[][]
      if (!rawData || rawData.length === 0) continue

      // Detect header row
      let headerRowIdx = -1
      let headers = STANDARD_PRODUCT_COLS

      for (let r = 0; r < Math.min(8, rawData.length); r++) {
        const row = (rawData[r] || []).map((c) => String(c || '').trim().toLowerCase())
        if (
          row.filter(Boolean).length >= 4 &&
          row.some((c) => c.includes('product name') && !c.includes('parent'))
        ) {
          headerRowIdx = r
          headers = (rawData[r] || []).map((c) => normalizeKey(String(c || '')))
          break
        }
      }

      const startRow = headerRowIdx !== -1 ? headerRowIdx + 1 : 4

      for (let r = startRow; r < rawData.length; r++) {
        const row = rawData[r]
        if (!row || !row.some((c) => c !== null && c !== undefined && String(c).trim() !== '')) {
          continue
        }

        const name = cleanString(
          row[0] || (headerRowIdx !== -1 ? row[headers.indexOf('product_name')] : undefined),
        )
        const lowerName = name.toLowerCase()
        if (
          !name ||
          lowerName.includes('horizon') ||
          lowerName.includes('required') ||
          lowerName.includes('basic') ||
          lowerName.includes('product name') ||
          lowerName.includes('how to')
        ) {
          continue
        }

        const categoryName = cleanString(
          row[1] || (headerRowIdx !== -1 ? row[headers.indexOf('category')] : undefined) || 'General',
        )
        const brand = cleanString(
          row[2] || (headerRowIdx !== -1 ? row[headers.indexOf('brand')] : undefined),
        )
        const series = cleanString(
          row[3] || (headerRowIdx !== -1 ? row[headers.indexOf('series')] : undefined),
        )
        const modelCode = cleanString(
          row[4] || (headerRowIdx !== -1 ? row[headers.indexOf('model_code')] : undefined),
        )
        const isFeatured = parseBool(
          row[5] || (headerRowIdx !== -1 ? row[headers.indexOf('is_featured')] : undefined),
        )
        const shortDescription = cleanString(
          row[6] || (headerRowIdx !== -1 ? row[headers.indexOf('short_description')] : undefined),
        )
        const description = cleanString(
          row[7] || (headerRowIdx !== -1 ? row[headers.indexOf('full_description')] : undefined),
        )
        const applications = cleanString(
          row[8] || (headerRowIdx !== -1 ? row[headers.indexOf('typical_applications')] : undefined),
        )

        // Key Features (up to 6)
        const keyFeatures: ParsedFeatureRow[] = []
        for (let fi = 1; fi <= 6; fi++) {
          const colIdx = headerRowIdx !== -1 ? headers.indexOf(`feature_${fi}`) : 8 + fi
          const fVal = colIdx !== -1 && row[colIdx] ? cleanString(row[colIdx]) : ''
          if (fVal) keyFeatures.push({ feature: fVal })
        }

        // Standards (up to 4)
        const standardsSupported: ParsedStandardRow[] = []
        for (let si = 1; si <= 4; si++) {
          const colIdx = headerRowIdx !== -1 ? headers.indexOf(`standard_${si}`) : 14 + si
          const sVal = colIdx !== -1 && row[colIdx] ? cleanString(row[colIdx]) : ''
          if (sVal) standardsSupported.push({ standard: sVal })
        }

        // Specifications (up to 6 pairs)
        const specTable: ParsedSpecRow[] = []
        for (let spi = 1; spi <= 6; spi++) {
          const lIdx = headerRowIdx !== -1 ? headers.indexOf(`spec_label_${spi}`) : 17 + spi * 2
          const vIdx = headerRowIdx !== -1 ? headers.indexOf(`spec_value_${spi}`) : 18 + spi * 2
          const label = lIdx !== -1 && row[lIdx] ? cleanString(row[lIdx]) : ''
          const value = vIdx !== -1 && row[vIdx] ? cleanString(row[vIdx]) : ''
          if (label && value) {
            specTable.push({ label, value })
          }
        }

        // Media filenames
        const heroImage = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('hero_image')] : row[31],
        )
        const galleryImages: string[] = []
        for (let gi = 1; gi <= 3; gi++) {
          const gIdx = headerRowIdx !== -1 ? headers.indexOf(`gallery_image_${gi}`) : 31 + gi
          const gVal = gIdx !== -1 && row[gIdx] ? cleanString(row[gIdx]) : ''
          if (gVal) galleryImages.push(gVal)
        }
        const specSheetPdf = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('spec_sheet_pdf')] : row[35],
        )

        // SEO
        const metaTitle = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('meta_title')] : row[36],
        )
        const metaDescription = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('meta_description')] : row[37],
        )
        const metaKeywords = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('meta_keywords')] : row[38],
        )
        const ogTitle = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('og_title')] : row[39],
        )
        const ogDescription = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('og_description')] : row[40],
        )

        const product: ParsedProduct = {
          sourceFile: file,
          name,
          slug: slugify(name),
          categoryName,
          brand,
          series,
          modelCode,
          isFeatured,
          shortDescription,
          description,
          applications,
          keyFeatures,
          standardsSupported,
          specTable,
          heroImage: heroImage || undefined,
          galleryImages,
          specSheetPdf: specSheetPdf || undefined,
          metaTitle,
          metaDescription,
          metaKeywords,
          ogTitle,
          ogDescription,
          variants: [],
          accessories: [],
        }

        productsMap.set(name, product)

        // Register category
        if (!categoriesMap.has(categoryName)) {
          categoriesMap.set(categoryName, {
            name: categoryName,
            slug: slugify(categoryName),
            icon: getCategoryIcon(categoryName),
            description: `${categoryName} industrial testing instruments and equipment.`,
            status: 'active',
            productCount: 0,
          })
        }
        categoriesMap.get(categoryName)!.productCount++
      }
    }
  }

  const knownProductNames = new Set(productsMap.keys())

  // -------------------------------------------------------------------------
  // PASS 2: Parse PRODUCT VARIANTS from all sheets
  // -------------------------------------------------------------------------
  for (const file of files) {
    const filePath = path.join(targetDocsDir, file)
    const wb = XLSX.readFile(filePath)

    for (const sheetName of wb.SheetNames) {
      const sLower = sheetName.toLowerCase()
      if (!sLower.includes('variant') || sLower.includes('instruction')) continue

      const rawData = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 }) as any[][]
      if (!rawData || rawData.length === 0) continue

      let headerRowIdx = -1
      let headers = STANDARD_VARIANT_COLS

      for (let r = 0; r < Math.min(8, rawData.length); r++) {
        const row = (rawData[r] || []).map((c) => String(c || '').trim().toLowerCase())
        if (
          row.filter(Boolean).length >= 4 &&
          row.some((c) => c.includes('variant model') || c.includes('parent product'))
        ) {
          headerRowIdx = r
          headers = (rawData[r] || []).map((c) => normalizeKey(String(c || '')))
          break
        }
      }

      for (let r = 0; r < rawData.length; r++) {
        const row = rawData[r]
        if (!row || !row[0]) continue

        const parentProduct = cleanString(row[0])
        // If parentProduct does not match any known product in our catalog, skip
        if (!knownProductNames.has(parentProduct)) continue

        const modelName = cleanString(
          row[1] || (headerRowIdx !== -1 ? row[headers.indexOf('variant_model_name')] : undefined),
        )
        if (!modelName) continue

        const type = cleanString(
          row[2] || (headerRowIdx !== -1 ? row[headers.indexOf('type_description')] : undefined),
        )
        const displayOrder = parseNumber(
          row[3] || (headerRowIdx !== -1 ? row[headers.indexOf('display_order')] : undefined),
          1,
        )
        const featuredVariant = parseBool(
          row[4] || (headerRowIdx !== -1 ? row[headers.indexOf('is_featured_variant')] : undefined),
        )
        const majorLoads = cleanString(
          row[5] || (headerRowIdx !== -1 ? row[headers.indexOf('major_loads')] : undefined),
        )
        const minorLoads = cleanString(
          row[6] || (headerRowIdx !== -1 ? row[headers.indexOf('minor_loads')] : undefined),
        )
        const resolution = cleanString(
          row[7] || (headerRowIdx !== -1 ? row[headers.indexOf('resolution')] : undefined),
        )
        const shortDescription = cleanString(
          row[8] || (headerRowIdx !== -1 ? row[headers.indexOf('short_description')] : undefined),
        )

        // Features (up to 3)
        const features: ParsedFeatureRow[] = []
        for (let fi = 1; fi <= 3; fi++) {
          const colIdx = headerRowIdx !== -1 ? headers.indexOf(`feature_${fi}`) : 8 + fi
          const fVal = colIdx !== -1 && row[colIdx] ? cleanString(row[colIdx]) : ''
          if (fVal) features.push({ feature: fVal })
        }

        // Standards (up to 2)
        const standards: ParsedStandardRow[] = []
        for (let si = 1; si <= 2; si++) {
          const colIdx = headerRowIdx !== -1 ? headers.indexOf(`standard_${si}`) : 11 + si
          const sVal = colIdx !== -1 && row[colIdx] ? cleanString(row[colIdx]) : ''
          if (sVal) standards.push({ standard: sVal })
        }

        // Specifications (up to 4 pairs)
        const specTable: ParsedSpecRow[] = []
        for (let spi = 1; spi <= 4; spi++) {
          const lIdx = headerRowIdx !== -1 ? headers.indexOf(`spec_label_${spi}`) : 12 + spi * 2
          const vIdx = headerRowIdx !== -1 ? headers.indexOf(`spec_value_${spi}`) : 13 + spi * 2
          const label = lIdx !== -1 && row[lIdx] ? cleanString(row[lIdx]) : ''
          const value = vIdx !== -1 && row[vIdx] ? cleanString(row[vIdx]) : ''
          if (label && value) {
            specTable.push({ label, value })
          }
        }

        const image = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('variant_image')] : row[22],
        )
        const specSheetPdf = cleanString(
          headerRowIdx !== -1 ? row[headers.indexOf('spec_sheet_pdf')] : row[23],
        )

        const variant: ParsedVariant = {
          sourceFile: file,
          parentProduct,
          modelName,
          type,
          displayOrder,
          featuredVariant,
          majorLoads,
          minorLoads,
          resolution,
          shortDescription,
          features,
          standards,
          specTable,
          image: image || undefined,
          specSheetPdf: specSheetPdf || undefined,
          accessories: [],
        }

        rawVariants.push(variant)

        // Link directly to Parent Product
        const parentProd = productsMap.get(parentProduct)
        if (parentProd) {
          parentProd.variants.push(variant)
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // PASS 3: Parse ACCESSORIES from all sheets
  // -------------------------------------------------------------------------
  for (const file of files) {
    const filePath = path.join(targetDocsDir, file)
    const wb = XLSX.readFile(filePath)

    for (const sheetName of wb.SheetNames) {
      const sLower = sheetName.toLowerCase()
      if (!sLower.includes('accessor') || sLower.includes('instruction')) continue

      const rawData = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 }) as any[][]
      if (!rawData || rawData.length === 0) continue

      let headerRowIdx = -1
      for (let r = 0; r < Math.min(8, rawData.length); r++) {
        const row = (rawData[r] || []).map((c) => String(c || '').trim().toLowerCase())
        if (row.filter(Boolean).length >= 3 && row.some((c) => c.includes('accessory name'))) {
          headerRowIdx = r
          break
        }
      }

      const startRow = headerRowIdx !== -1 ? headerRowIdx + 1 : 3

      for (let r = startRow; r < rawData.length; r++) {
        const row = rawData[r]
        if (!row || !row[0]) continue

        const name = cleanString(row[0])
        const lowerName = name.toLowerCase()
        if (
          !name ||
          lowerName.includes('accessories') ||
          lowerName.includes('accessory name') ||
          lowerName.includes('step') ||
          lowerName.includes('how to')
        ) {
          continue
        }

        const rawCat = cleanString(row[1]).toLowerCase()
        const category: 'standard' | 'optional' = rawCat.includes('opt') ? 'optional' : 'standard'
        const description = cleanString(row[2])
        const imageFilename = cleanString(row[3]) || undefined

        // Links to Product Names (split by semicolon or newline)
        const linkedProductNames = row[4]
          ? String(row[4])
              .split(/[;\n]+/)
              .map((s) => cleanString(s))
              .filter(Boolean)
          : []

        // Links to Variant Names (split by semicolon, comma, or newline)
        const linkedVariantNames = row[5]
          ? String(row[5])
              .split(/[;\n,]+/)
              .map((s) => cleanString(s))
              .filter(Boolean)
          : []

        // Deduplicate or merge accessories by name
        if (accessoriesMap.has(name)) {
          const existing = accessoriesMap.get(name)!
          // Merge linked products
          for (const p of linkedProductNames) {
            if (!existing.linkedProductNames.includes(p)) existing.linkedProductNames.push(p)
          }
          // Merge linked variants
          for (const v of linkedVariantNames) {
            if (!existing.linkedVariantNames.includes(v)) existing.linkedVariantNames.push(v)
          }
          if (!existing.description && description) {
            existing.description = description
          }
        } else {
          accessoriesMap.set(name, {
            sourceFile: file,
            name,
            category,
            description,
            imageFilename,
            linkedProductNames,
            linkedVariantNames,
          })
        }

        // Connect accessory name to linked products
        for (const pName of linkedProductNames) {
          const prod = productsMap.get(pName)
          if (prod && !prod.accessories.includes(name)) {
            prod.accessories.push(name)
          }
        }

        // Connect accessory name to linked variants
        for (const vName of linkedVariantNames) {
          // If vName is "Model-dependent" or generic, it's a note rather than variant model
          if (vName.toLowerCase().includes('model-dependent')) continue
          for (const v of rawVariants) {
            if (v.modelName === vName && !v.accessories.includes(name)) {
              v.accessories.push(name)
            }
          }
        }
      }
    }
  }

  const productsList = Array.from(productsMap.values())
  const accessoriesList = Array.from(accessoriesMap.values())
  const categoriesList = Array.from(categoriesMap.values())

  return {
    metadata: {
      generatedAt: new Date().toISOString(),
      sourceDocsDir: targetDocsDir,
      sourceFilesCount: files.length,
      categoriesCount: categoriesList.length,
      productsCount: productsList.length,
      variantsCount: rawVariants.length,
      accessoriesCount: accessoriesList.length,
      uniqueAccessoriesCount: accessoriesMap.size,
    },
    categories: categoriesList,
    products: productsList,
    accessories: accessoriesList,
  }
}

// ---------------------------------------------------------------------------
// Live Upsert Engine for Payload CMS
// ---------------------------------------------------------------------------

async function liveImportPayload(catalogue: ConsolidatedCatalogue): Promise<void> {
  console.log('\n🚀 Initializing Payload CMS for Live Import...\n')

  // Dynamic import of Payload configuration
  const { getPayload } = await import('payload')
  const configModule = await import('../src/payload.config.js')
  const config = configModule.default || configModule

  const payload = await getPayload({ config })
  console.log('✓ Connected to Payload CMS Database.\n')

  // 1. Upsert Categories
  console.log(`--- [1/4] Upserting ${catalogue.categories.length} Categories ---`)
  const categoryIdMap = new Map<string, number>()

  for (const cat of catalogue.categories) {
    const existing = await payload.find({
      collection: 'categories',
      where: { slug: { equals: cat.slug } },
      limit: 1,
      depth: 0,
    })

    let catId: number
    if (existing.docs.length > 0) {
      catId = existing.docs[0].id as number
      await payload.update({
        collection: 'categories',
        id: catId,
        data: {
          name: cat.name,
          icon: cat.icon,
          status: 'active',
        },
      })
      if (isVerbose) console.log(`  [Category Updated] ${cat.name} (id: ${catId})`)
    } else {
      const created = await payload.create({
        collection: 'categories',
        data: {
          name: cat.name,
          slug: cat.slug,
          icon: cat.icon,
          status: 'active',
          description: cat.description,
        },
      })
      catId = created.id as number
      if (isVerbose) console.log(`  [Category Created] ${cat.name} (id: ${catId})`)
    }
    categoryIdMap.set(cat.name, catId)
  }
  console.log(`✓ Categories complete (${categoryIdMap.size} ready).\n`)

  // 2. Upsert Accessories
  console.log(`--- [2/4] Upserting ${catalogue.accessories.length} Accessories ---`)
  const accessoryIdMap = new Map<string, number>()

  for (const acc of catalogue.accessories) {
    const existing = await payload.find({
      collection: 'accessories',
      where: { name: { equals: acc.name } },
      limit: 1,
      depth: 0,
    })

    let accId: number
    if (existing.docs.length > 0) {
      accId = existing.docs[0].id as number
      await payload.update({
        collection: 'accessories',
        id: accId,
        data: {
          category: acc.category,
          ...(acc.description ? { description: acc.description } : {}),
        },
      })
      if (isVerbose) console.log(`  [Accessory Updated] ${acc.name} (id: ${accId})`)
    } else {
      const created = await payload.create({
        collection: 'accessories',
        data: {
          name: acc.name,
          category: acc.category,
          description: acc.description,
        },
      })
      accId = created.id as number
      if (isVerbose) console.log(`  [Accessory Created] ${acc.name} (id: ${accId})`)
    }
    accessoryIdMap.set(acc.name, accId)
  }
  console.log(`✓ Accessories complete (${accessoryIdMap.size} ready).\n`)

  // 3. Upsert Products & Variants
  console.log(`--- [3/4] Upserting ${catalogue.products.length} Products & Variants ---`)

  let totalVariantsImported = 0

  for (const prod of catalogue.products) {
    const catId = categoryIdMap.get(prod.categoryName)
    if (!catId) {
      console.warn(`  ⚠️ Category not found for product: ${prod.name} (Cat: ${prod.categoryName})`)
      continue
    }

    // Find or create product
    const existing = await payload.find({
      collection: 'products',
      where: { slug: { equals: prod.slug } },
      limit: 1,
      depth: 0,
    })

    let prodId: number
    const prodData: Record<string, any> = {
      name: prod.name,
      slug: prod.slug,
      category: catId,
      brand: prod.brand,
      series: prod.series,
      modelCode: prod.modelCode,
      isFeatured: prod.isFeatured,
      shortDescription: prod.shortDescription,
      description: prod.description,
      applications: prod.applications,
      keyFeatures: prod.keyFeatures,
      standardsSupported: prod.standardsSupported,
      specTable: prod.specTable,
      metaTitle: prod.metaTitle,
      metaDescription: prod.metaDescription,
      metaKeywords: prod.metaKeywords,
      ogTitle: prod.ogTitle,
      ogDescription: prod.ogDescription,
    }

    if (existing.docs.length > 0) {
      prodId = existing.docs[0].id as number
      await payload.update({
        collection: 'products',
        id: prodId,
        data: prodData,
      })
      console.log(`  [Product Updated] ${prod.name} (id: ${prodId})`)
    } else {
      const created = await payload.create({
        collection: 'products',
        data: prodData as any,
      })
      prodId = created.id as number
      console.log(`  [Product Created] ${prod.name} (id: ${prodId})`)
    }

    // Upsert Variants for this Product
    const variantIds: number[] = []

    for (const v of prod.variants) {
      const vAccIds = v.accessories
        .map((aName) => accessoryIdMap.get(aName))
        .filter((id): id is number => id !== undefined)

      const existingVar = await payload.find({
        collection: 'productVariants',
        where: {
          and: [{ modelName: { equals: v.modelName } }, { parentFamily: { equals: prodId } }],
        },
        limit: 1,
        depth: 0,
      })

      let varId: number
      const varData: Record<string, any> = {
        modelName: v.modelName,
        parentFamily: prodId,
        type: v.type,
        displayOrder: v.displayOrder,
        featuredVariant: v.featuredVariant,
        majorLoads: v.majorLoads,
        minorLoads: v.minorLoads,
        resolution: v.resolution,
        shortDescription: v.shortDescription,
        features: v.features,
        standards: v.standards,
        specTable: v.specTable,
        accessories: vAccIds,
      }

      if (existingVar.docs.length > 0) {
        varId = existingVar.docs[0].id as number
        await payload.update({
          collection: 'productVariants',
          id: varId,
          data: varData,
        })
      } else {
        const createdVar = await payload.create({
          collection: 'productVariants',
          data: varData as any,
        })
        varId = createdVar.id as number
      }

      variantIds.push(varId)
      totalVariantsImported++
    }

    // Link variant IDs and accessory IDs to Product
    const prodAccIds = prod.accessories
      .map((aName) => accessoryIdMap.get(aName))
      .filter((id): id is number => id !== undefined)

    await payload.update({
      collection: 'products',
      id: prodId,
      data: {
        variants: variantIds,
        accessories: prodAccIds,
      },
    })

    if (isVerbose) {
      console.log(`    ↳ Attached ${variantIds.length} variants & ${prodAccIds.length} accessories`)
    }
  }

  console.log(`\n--- [4/4] Final Verification ---`)
  console.log(`✓ Products Upserted: ${catalogue.products.length}`)
  console.log(`✓ Variants Upserted: ${totalVariantsImported}`)
  console.log(`✓ Accessories Upserted: ${catalogue.accessories.length}`)
  console.log('\n🎉 Live import completed successfully!')
}

// ---------------------------------------------------------------------------
// Main Entrypoint
// ---------------------------------------------------------------------------

async function main() {
  const startTime = Date.now()
  console.log('='.repeat(70))
  console.log('🏭 HORIZON INDIA TECHNOLOGIES · AUTOMATED EXCEL IMPORTER')
  console.log('='.repeat(70))
  console.log(`Mode: ${isDryRun ? '🔍 DRY-RUN (Validation & JSON Output)' : '⚡ LIVE DATABASE IMPORT'}`)
  console.log(`Source Folder: ${docsDir}`)
  console.log(`Output JSON:   ${outFile}`)
  console.log('='.repeat(70))

  // 1. Parse Excel Files
  const catalogue = parseExcelCatalogue(docsDir)

  // 2. Validate Relational Integrity
  console.log('🔍 Validating Catalog Relational Integrity...')
  let integrityErrors = 0
  const productNames = new Set(catalogue.products.map((p) => p.name))
  const variantModels = new Set(
    catalogue.products.flatMap((p) => p.variants.map((v) => v.modelName)),
  )

  for (const prod of catalogue.products) {
    for (const v of prod.variants) {
      if (!productNames.has(v.parentProduct)) {
        console.error(`  ❌ Variant "${v.modelName}" references unknown product "${v.parentProduct}"`)
        integrityErrors++
      }
    }
  }

  for (const acc of catalogue.accessories) {
    for (const p of acc.linkedProductNames) {
      if (!productNames.has(p)) {
        console.error(`  ❌ Accessory "${acc.name}" references unknown product "${p}"`)
        integrityErrors++
      }
    }
  }

  if (integrityErrors === 0) {
    console.log('✓ Zero relational errors! All parent product links & accessory links match.')
  } else {
    console.error(`⚠️ Found ${integrityErrors} relational integrity errors!`)
  }

  // 3. Write Consolidated JSON
  const outDir = path.dirname(outFile)
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true })
  }
  fs.writeFileSync(outFile, JSON.stringify(catalogue, null, 2), 'utf-8')
  console.log(`\n💾 Saved consolidated catalogue to: ${outFile}`)

  // 4. Print Summary Statistics
  console.log('\n' + '='.repeat(70))
  console.log('📊 IMPORT SUMMARY STATISTICS')
  console.log('='.repeat(70))
  console.log(`  Source Excel Files:      ${catalogue.metadata.sourceFilesCount}`)
  console.log(`  Categories Identified:   ${catalogue.metadata.categoriesCount}`)
  console.log(`  Product Families:        ${catalogue.metadata.productsCount}`)
  console.log(`  Product Variants:        ${catalogue.metadata.variantsCount}`)
  console.log(`  Total Accessories:       ${catalogue.metadata.accessoriesCount}`)
  console.log(`  Relational Integrity:    ${integrityErrors === 0 ? '100% VALID (0 errors)' : `${integrityErrors} ERRORS`}`)

  console.log('\n📁 CATEGORIES BREAKDOWN:')
  for (const cat of catalogue.categories) {
    console.log(`  • ${cat.name.padEnd(45)} [Icon: ${cat.icon.padEnd(14)}] Products: ${cat.productCount}`)
  }

  // 5. Live Import or Dry-run conclusion
  if (isDryRun) {
    console.log('\n' + '='.repeat(70))
    console.log('✨ Dry-run completed cleanly without database modification.')
    console.log(`Total time: ${((Date.now() - startTime) / 1000).toFixed(2)}s`)
    console.log('='.repeat(70) + '\n')
  } else {
    await liveImportPayload(catalogue)
    console.log(`Total time: ${((Date.now() - startTime) / 1000).toFixed(2)}s`)
  }
}

main().catch((err) => {
  console.error('\n❌ Fatal error during catalogue import:', err)
  process.exit(1)
})
