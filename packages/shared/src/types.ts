import type { Scope } from './constants.js';

export type { Scope };

export interface MerchantJWTPayload {
  sub: string;
  store_id: string;
  email: string;
  scope: Scope;
  jti: string;
  iat: number;
  exp: number;
  iss?: string;
  aud?: string;
}

export interface Store {
  id: string;
  name: string;
  domain: string;
  plan: string;
  email: string;
  created_at: string;
  active: boolean;
}

export interface Product {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  compare_at_price: number | null;
  stock: number;
  category_id: string | null;
  /**
   * Canonical optimized URLs (res.cloudinary.com + f_auto,q_auto,c_fill).
   * Default for inline rendering — universally allowed in sandboxed iframes.
   */
  images: string[];
  /**
   * Original source URLs straight from Komercia (no transformations applied).
   * Use for download archives, migrations to platforms that resize on import,
   * or anywhere full-resolution matters.
   */
  images_original: string[];
  /**
   * Optimized URLs served via Komercia's own CDN proxy (img.komercia.store).
   * Matches what the live storefront uses; benefits from Komercia edge cache.
   * Some sandbox allowlists don't include this host — prefer `images` for
   * embeddable contexts.
   */
  images_storefront: string[];
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  product_id: string;
  name: string;
  sku: string | null;
  quantity: number;
  unit_price: number;
}

export interface Order {
  id: string;
  status: string;
  total: number;
  currency: string;
  customer_id: string | null;
  items: OrderItem[];
  created_at: string;
  updated_at: string;
}

export interface Address {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  country: string;
  postal_code: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  addresses: Address[];
  created_at: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  active: boolean;
}

export interface InventoryMovement {
  id: string;
  product_id: string;
  type: 'in' | 'out' | 'adjustment';
  quantity: number;
  reason: string | null;
  created_at: string;
}

export type ExportFormat = 'csv' | 'json' | 'shopify' | 'woocommerce';

export interface DateRange {
  from: string;
  to: string;
}

export interface PaginationParams {
  page?: number;
  per_page?: number;
}

// ---------------------------------------------------------------------------
// Storefront-public (Komercia NodeJS public routes, KOMERCIA_PUBLIC_ROUTES_KEY)
// ---------------------------------------------------------------------------

/**
 * Canonical store logo set. Komercia exposes a single primary logo plus a
 * Cloudinary-hosted "migrated" URL; we keep both, and reserve dedicated fields
 * for layouts that surface horizontal/favicon/banner assets in the future.
 * All fields are optional because not every store has every asset.
 */
export interface StoreLogos {
  square?: string;
  horizontal?: string;
  favicon?: string;
  banner?: string;
}

/**
 * Category with optional nested subcategories. The Komercia API returns
 * categories and subcategories as separate lists; the adapter reassembles
 * them into a tree.
 */
export interface StoreCategoryTree {
  id: string;
  name: string;
  order: number;
  image_url: string | null;
  subcategories: StoreSubcategory[];
}

export interface StoreSubcategory {
  id: string;
  name: string;
  category_id: string;
  image_url: string | null;
}

/**
 * Physical store location ("sede"). Latitude/longitude are optional because
 * older locations were registered without geocoding.
 */
export interface StoreLocation {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  schedule: string | null;
}

/**
 * Merchant-published policies. Komercia stores each section as raw HTML.
 * The endpoint can return `null` when the merchant has not configured any
 * policies — adapters normalise that to all-null fields.
 */
export interface StorePolicies {
  shipping: string | null;
  payments: string | null;
  returns: string | null;
  warranty: string | null;
  privacy: string | null;
}

/**
 * Legal entity linked to a store (billing / supplier records).
 */
export interface StoreEntity {
  id: string;
  name: string;
  tax_id: string | null;
  country: string | null;
  address: string | null;
}

/**
 * WhatsApp checkout config. The Komercia payload stores the form field list
 * as a JSON-encoded string — we expose it as a parsed object plus the raw
 * value for forward-compat.
 */
export interface StoreWhatsappConfig {
  id?: string;
  number?: string;
  button_text?: string;
  enabled?: boolean;
  fields?: StoreWhatsappField[];
}

export interface StoreWhatsappField {
  id: number;
  label: string;
  type: string;
  required: boolean;
}

/**
 * Coupon / promotion record. Komercia models the "type" field with a numeric
 * enum that we keep as-is (the meaning is documented per discount strategy).
 */
export interface StoreDiscount {
  id: string;
  name: string;
  type: number;
  percentage: number | null;
  amount: number | null;
  product_quantity: number | null;
  price_ranges: unknown;
  active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

/**
 * Marketing / analytics integration IDs configured by the merchant.
 */
export interface StoreMarketingApis {
  google_analytics_id?: string;
  gtm_id?: string;
  facebook_pixel_id?: string;
  facebook_chat_id?: string;
  facebook_app_id?: string;
  google_merchant_id?: string;
  mercadolibre_id?: string;
  tidio_user_id?: string;
}

/**
 * Blog post (storefront content). `body` is HTML; `excerpt` is the merchant
 * resumen and can be empty.
 */
export interface BlogPost {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  body: string | null;
  author: string | null;
  cover_image_url: string | null;
  published: boolean;
  published_at: string | null;
  updated_at: string | null;
}

/**
 * Template lookup result for a subdomain/domain. Used to resolve a public
 * storefront URL back to a Komercia storeId without auth.
 */
export interface StoreTemplateLookup {
  store_id: string;
  subdomain: string;
  custom_domain: string | null;
  template_number: number | null;
  active: boolean;
  is_main: boolean;
}
