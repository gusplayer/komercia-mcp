
import {
  buildCardImageUrl,
  buildRawImageUrl,
  buildStorefrontImageUrl,
} from "./cloudinary.js";

import type { KomerciaCategory } from "./resources/categories.resource.js";
import type { KomerciaCustomer } from "./resources/customers.resource.js";
import type { KomerciaOrder } from "./resources/orders.resource.js";
import type { KomerciaProduct } from "./resources/products.resource.js";
import type {
  KomerciaBlogPost,
  KomerciaDiscount,
  KomerciaEntity,
  KomerciaGeolocation,
  KomerciaMarketingApis,
  KomerciaPolicies,
  KomerciaProductCategory,
  KomerciaProductSubcategory,
  KomerciaPublicProduct,
  KomerciaStoreLogo,
  KomerciaTemplateLookup,
  KomerciaWhatsappConfig,
} from "./resources/storefront-public.resource.js";
import type {
  BlogPost,
  Category,
  Customer,
  Order,
  Product,
  StoreCategoryTree,
  StoreDiscount,
  StoreEntity,
  StoreLocation,
  StoreLogos,
  StoreMarketingApis,
  StorePolicies,
  StoreSubcategory,
  StoreTemplateLookup,
  StoreWhatsappConfig,
  StoreWhatsappField,
} from "@komercia-mcp/shared";

// Adapters bridge between Komercia's Spanish API field names and the
// canonical English types used throughout the MCP layer.
// All fields marked TODO will be verified/corrected after discovery runs.

interface VariantCombination {
  precio?: unknown;
  estado?: unknown;
  unidades?: unknown;
  sku?: unknown;
  combinacion?: unknown;
}

/**
 * Komercia merchants that sell apparel/footwear/etc. set `con_variante: 1`
 * and keep the top-level `precio` at 0; the real prices live INSIDE the
 * variant combinations object, which itself is a JSON-encoded STRING the
 * API returns. Both Node `/products/public/paged` and Laravel
 * `/api/admin/productos` expose this shape.
 *
 * Returns the minimum price across active variants (most representative
 * "from" price), or null if no variant price can be extracted.
 */
function extractVariantPrice(raw: unknown): {
  price: number;
  stockSum: number;
  skuFromVariant: string | null;
} | null {
  // The `variantes` field can be a single object (Node paged) or a list
  // (Laravel admin). Normalise to an array.
  const variantsCandidate = Array.isArray(raw) ? raw : raw !== null && typeof raw === "object" ? [raw] : [];
  if (variantsCandidate.length === 0) return null;

  let minPrice = Infinity;
  let stockSum = 0;
  let firstSku: string | null = null;

  for (const variant of variantsCandidate) {
    if (variant === null || typeof variant !== "object") continue;
    const combosOuter = (variant as Record<string, unknown>)["combinaciones"];
    const outerList = Array.isArray(combosOuter) ? combosOuter : [];
    for (const outer of outerList) {
      if (outer === null || typeof outer !== "object") continue;
      const inner = (outer as Record<string, unknown>)["combinaciones"];
      let parsed: unknown;
      if (typeof inner === "string") {
        try { parsed = JSON.parse(inner); } catch { continue; }
      } else {
        parsed = inner;
      }
      if (!Array.isArray(parsed)) continue;
      for (const combo of parsed as VariantCombination[]) {
        if (combo.estado === false) continue;
        const p = combo.precio;
        if (typeof p === "number" && p > 0 && p < minPrice) minPrice = p;
        const u = combo.unidades;
        if (typeof u === "number") stockSum += u;
        else if (typeof u === "string" && /^\d+$/.test(u)) stockSum += Number(u);
        if (firstSku === null && typeof combo.sku === "string" && combo.sku.length > 0) {
          firstSku = combo.sku;
        }
      }
    }
  }

  if (minPrice === Infinity) return null;
  return { price: minPrice, stockSum, skuFromVariant: firstSku };
}

export function toProduct(k: KomerciaProduct): Product {
  let sku = typeof k["sku"] === "string" ? k["sku"] : null;

  // Category id can come from `categoria_id` (Node) or
  // `categoria_producto.id` (Laravel fallback).
  let categoryId: string | null = null;
  const rawCategoryId = k["categoria_id"];
  if (typeof rawCategoryId === "string" || typeof rawCategoryId === "number") {
    categoryId = String(rawCategoryId);
  } else {
    const catObj = k["categoria_producto"];
    if (catObj !== null && typeof catObj === "object") {
      const nestedId = (catObj as Record<string, unknown>)["id"];
      if (typeof nestedId === "string" || typeof nestedId === "number") {
        categoryId = String(nestedId);
      }
    }
  }

  // Collect the raw source URLs first — Node uses `imagenes: string[]`;
  // Laravel returns a single `foto_cloudinary` URL plus a less-reliable
  // `foto` path. We then derive THREE parallel arrays so consumers can
  // pick: optimized for embedding (`images`), original for downloads
  // (`images_original`), and storefront-CDN for browser rendering
  // (`images_storefront`). The `sin_foto.jpeg` sentinel drops to null
  // and filters out in every variant.
  const rawSources: string[] = [];
  const imgs = k["imagenes"];
  if (Array.isArray(imgs)) {
    for (const u of imgs) rawSources.push(String(u));
  } else {
    const photo = k["foto_cloudinary"];
    if (typeof photo === "string" && photo.length > 0) rawSources.push(photo);
  }
  const images = rawSources
    .map((u) => buildCardImageUrl(u))
    .filter((u): u is string => u !== null);
  const imagesOriginal = rawSources
    .map((u) => buildRawImageUrl(u))
    .filter((u): u is string => u !== null);
  const imagesStorefront = rawSources
    .map((u) => buildStorefrontImageUrl(u))
    .filter((u): u is string => u !== null);

  // Active: Node sends boolean; Laravel sends 1/0.
  const rawActive = k["activo"];
  const active = !(rawActive === false || rawActive === 0);

  // Stock: Node uses `stock`; Laravel uses `inventario`.
  let stock = 0;
  if (typeof k.stock === "number") {
    stock = k.stock;
  } else {
    const inv = k["inventario"];
    if (typeof inv === "number") stock = inv;
  }

  // Variant-based pricing: when con_variante=1 the top-level precio is
  // typically 0 — pull the real price (min across active variants) from
  // the variants combinations payload.
  let price = k.precio;
  const conVariante = k["con_variante"];
  const isVariantProduct = conVariante === 1 || conVariante === true;
  if (isVariantProduct && price === 0) {
    const variantInfo = extractVariantPrice(k["variantes"]);
    if (variantInfo !== null) {
      price = variantInfo.price;
      if (stock === 0) stock = variantInfo.stockSum;
      if (sku === null && variantInfo.skuFromVariant !== null) sku = variantInfo.skuFromVariant;
    }
  }

  const createdAt =
    typeof k["created_at"] === "string"
      ? k["created_at"]
      : new Date().toISOString();
  const updatedAt =
    typeof k["updated_at"] === "string" ? k["updated_at"] : createdAt;

  return {
    id: String(k.id),
    name: k.nombre,
    sku,
    price,
    compare_at_price: null,
    stock,
    category_id: categoryId,
    images,
    images_original: imagesOriginal,
    images_storefront: imagesStorefront,
    active,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function toOrder(k: KomerciaOrder): Order {
  const currency =
    typeof k["moneda"] === "string"
      ? k["moneda"]
      : typeof k["currency"] === "string"
        ? k["currency"]
        : "COP";

  // `usuario` from the Laravel paginator is a nested object with the
  // customer's data; from older shapes it can be a flat id. Handle both.
  let customerId: string | null = null;
  const rawCustomer = k["usuario"];
  if (typeof rawCustomer === "string" || typeof rawCustomer === "number") {
    customerId = String(rawCustomer);
  } else if (rawCustomer !== null && typeof rawCustomer === "object") {
    const cid = (rawCustomer as Record<string, unknown>)["id"];
    if (typeof cid === "string" || typeof cid === "number") {
      customerId = String(cid);
    }
  }

  const createdAt =
    typeof k["created_at"] === "string" ? k["created_at"] : "";
  const updatedAt =
    typeof k["updated_at"] === "string" ? k["updated_at"] : createdAt;

  // Komercia stores `estado` as a numeric code; map common ones to a
  // human-readable status. Unknown codes pass through as `code-N`.
  const rawStatus = k.estado;
  let status: string;
  if (typeof rawStatus === "number") {
    const map: Record<number, string> = {
      0: "pending",
      1: "confirmed",
      2: "paid",
      3: "shipped",
      4: "delivered",
      5: "cancelled",
    };
    status = map[rawStatus] ?? `code-${String(rawStatus)}`;
  } else if (typeof rawStatus === "string") {
    status = rawStatus;
  } else {
    status = "unknown";
  }

  return {
    id: String(k.id),
    status,
    total: typeof k.total === "number" ? k.total : 0,
    currency,
    customer_id: customerId,
    items: [],
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function toCustomer(k: KomerciaCustomer): Customer {
  const lastName =
    typeof k["apellido"] === "string" ? ` ${k["apellido"]}` : "";
  const name = k.nombre != null ? `${k.nombre}${lastName}`.trim() : String(k.id);
  const createdAt =
    typeof k["created_at"] === "string" ? k["created_at"] : "";

  return {
    id: String(k.id),
    name,
    email: k.email ?? "",
    phone: k.telefono ?? null,
    addresses: [], // TODO: map addresses after discovery
    created_at: createdAt,
  };
}

export function toCategory(k: KomerciaCategory): Category {
  return {
    id: String(k.id),
    name: k.nombre ?? String(k.id),
    slug: k.slug ?? String(k.id).toLowerCase(),
    parent_id: k.padre_id != null ? String(k.padre_id) : null,
    active: k.activo !== false,
  };
}

// ---------------------------------------------------------------------------
// Storefront-public adapters
// Missing/null Komercia fields → `null` on the canonical type (matches the
// `toProduct` convention). Optional canonical fields are omitted entirely
// rather than set to `undefined` so `exactOptionalPropertyTypes` is happy.
// ---------------------------------------------------------------------------

export function toStoreTemplateLookup(k: KomerciaTemplateLookup): StoreTemplateLookup {
  const domainRaw = k.domain;
  const customDomain = typeof domainRaw === "string" && domainRaw.length > 0
    ? domainRaw
    : null;

  let templateNumber: number | null = null;
  if (typeof k.templateNumber === "number") {
    templateNumber = k.templateNumber;
  } else if (typeof k.templateNumber === "string") {
    const parsed = Number.parseInt(k.templateNumber, 10);
    templateNumber = Number.isFinite(parsed) ? parsed : null;
  }

  return {
    store_id: String(k.storeId),
    subdomain: k.subdomain ?? "",
    custom_domain: customDomain,
    template_number: templateNumber,
    active: k.active === true,
    is_main: k.isMain === true,
  };
}

export function toStoreLogos(k: KomerciaStoreLogo | null): StoreLogos {
  if (k === null) return {};
  // The logos endpoint usually serves from api2.komercia.co (Komercia's own
  // logo CDN, not Cloudinary), but some merchants host on Cloudinary too —
  // running through buildCardImageUrl is a no-op for non-Cloudinary URLs
  // and applies the proxy + transformations when applicable.
  const rawLogo = typeof k.logo === "string" && k.logo.length > 0 ? k.logo : null;
  const result: StoreLogos = {};
  if (rawLogo !== null) {
    const optimized = buildCardImageUrl(rawLogo);
    if (optimized !== null) result.square = optimized;
  }
  return result;
}

export function toStoreSubcategory(k: KomerciaProductSubcategory): StoreSubcategory {
  return {
    id: String(k.id),
    name: k.nombreSubcategoria ?? String(k.id),
    category_id: k.categoria != null ? String(k.categoria) : "",
    image_url: typeof k.imagenCloudinary === "string" ? k.imagenCloudinary : null,
  };
}

/**
 * Assemble the canonical category tree from the two flat Komercia lists.
 * Subcategories whose parent does not appear in `categories` are dropped
 * (Komercia occasionally leaves orphan subcategories after manual edits).
 */
export function toStoreCategoryTree(
  categories: KomerciaProductCategory[],
  subcategories: KomerciaProductSubcategory[],
): StoreCategoryTree[] {
  const grouped = new Map<string, StoreSubcategory[]>();
  for (const raw of subcategories) {
    if (raw.categoria == null) continue;
    const parentId = String(raw.categoria);
    const list = grouped.get(parentId) ?? [];
    list.push(toStoreSubcategory(raw));
    grouped.set(parentId, list);
  }

  return categories.map((c) => {
    const id = String(c.id);
    return {
      id,
      name: c.nombreCategoriaProducto ?? id,
      order: typeof c.orden === "number" ? c.orden : 0,
      image_url: typeof c.imagenCloudinary === "string" ? c.imagenCloudinary : null,
      subcategories: grouped.get(id) ?? [],
    };
  });
}

export function toStoreLocation(k: KomerciaGeolocation): StoreLocation {
  return {
    id: String(k.id),
    name: k.nombreSede ?? String(k.id),
    address: k.direccion ?? "",
    city: k.ciudad != null ? String(k.ciudad) : null,
    phone: typeof k.telefono === "string" ? k.telefono : null,
    latitude: typeof k.latitud === "number" ? k.latitud : null,
    longitude: typeof k.longitud === "number" ? k.longitud : null,
    schedule: typeof k.horario === "string" ? k.horario : null,
  };
}

export function toStorePolicies(k: KomerciaPolicies | null): StorePolicies {
  if (k === null) {
    return {
      shipping: null,
      payments: null,
      returns: null,
      warranty: null,
      privacy: null,
    };
  }
  const pick = (key: string): string | null => {
    const value = k[key];
    return typeof value === "string" && value.length > 0 ? value : null;
  };
  return {
    shipping: pick("envios"),
    payments: pick("pagos"),
    returns: pick("devoluciones"),
    warranty: pick("garantia"),
    privacy: pick("privacidad"),
  };
}

export function toStoreEntity(k: KomerciaEntity): StoreEntity {
  return {
    id: String(k.id),
    name: k.nombre ?? String(k.id),
    tax_id: typeof k.identificacion === "string" ? k.identificacion : null,
    country: typeof k.pais === "string" ? k.pais : null,
    address: typeof k.direccion === "string" ? k.direccion : null,
  };
}

export function toStoreWhatsappConfig(k: KomerciaWhatsappConfig | null): StoreWhatsappConfig {
  if (k === null) return {};

  const result: StoreWhatsappConfig = {};
  if (k.id !== undefined) result.id = String(k.id);
  if (typeof k.numero === "string") result.number = k.numero;
  if (typeof k.textoBoton === "string") result.button_text = k.textoBoton;
  if (typeof k.habilitado === "boolean") result.enabled = k.habilitado;

  const fields = parseWhatsappFields(k.configuration);
  if (fields !== null) result.fields = fields;

  return result;
}

function parseWhatsappFields(raw: unknown): StoreWhatsappField[] | null {
  let entries: unknown;
  if (typeof raw === "string") {
    try {
      entries = JSON.parse(raw);
    } catch {
      return null;
    }
  } else {
    entries = raw;
  }
  if (!Array.isArray(entries)) return null;

  const fields: StoreWhatsappField[] = [];
  for (const item of entries) {
    if (item === null || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = obj["id"];
    const label = obj["textInput"];
    const type = obj["type"];
    const required = obj["requerid"]; // sic — Komercia typo preserved on the wire
    fields.push({
      id: typeof id === "number" ? id : Number(id ?? 0),
      label: typeof label === "string" ? label : "",
      type: typeof type === "string" ? type : "text",
      required: required === true,
    });
  }
  return fields;
}

export function toStoreDiscount(k: KomerciaDiscount): StoreDiscount {
  let priceRanges: unknown = k.rangos_precios;
  if (typeof priceRanges === "string") {
    try {
      priceRanges = JSON.parse(priceRanges);
    } catch {
      // Leave as the original string — callers can decide what to do.
    }
  }

  return {
    id: String(k.id),
    name: k.nombre ?? String(k.id),
    type: typeof k.tipo === "number" ? k.tipo : 0,
    percentage: typeof k.porcentaje_descuento === "number" ? k.porcentaje_descuento : null,
    amount: typeof k.valor_descuento === "number" ? k.valor_descuento : null,
    product_quantity: typeof k.cantidad_productos === "number" ? k.cantidad_productos : null,
    price_ranges: priceRanges,
    active: k.estado === 1,
    created_at: typeof k.created_at === "string" ? k.created_at : null,
    updated_at: typeof k.updated_at === "string" ? k.updated_at : null,
  };
}

export function toStoreMarketingApis(k: KomerciaMarketingApis | null): StoreMarketingApis {
  if (k === null) return {};
  const result: StoreMarketingApis = {};
  if (typeof k.analytics === "string" && k.analytics.length > 0) {
    result.google_analytics_id = k.analytics;
  }
  if (typeof k.tag_manager === "string" && k.tag_manager.length > 0) {
    result.gtm_id = k.tag_manager;
  }
  if (typeof k.pixel_facebook === "string" && k.pixel_facebook.length > 0) {
    result.facebook_pixel_id = k.pixel_facebook;
  }
  if (typeof k.facebook_chat === "string" && k.facebook_chat.length > 0) {
    result.facebook_chat_id = k.facebook_chat;
  }
  if (typeof k.facebook === "string" && k.facebook.length > 0) {
    result.facebook_app_id = k.facebook;
  }
  if (typeof k.google_merchant === "string" && k.google_merchant.length > 0) {
    result.google_merchant_id = k.google_merchant;
  }
  if (typeof k.mercadolibre === "string" && k.mercadolibre.length > 0) {
    result.mercadolibre_id = k.mercadolibre;
  }
  if (typeof k.tidio_user === "string" && k.tidio_user.length > 0) {
    result.tidio_user_id = k.tidio_user;
  }
  return result;
}

export function toBlogPost(k: KomerciaBlogPost): BlogPost {
  return {
    id: String(k.id),
    title: k.titulo ?? "",
    slug: k.slug ?? String(k.id),
    excerpt: typeof k.resumen === "string" && k.resumen.length > 0 ? k.resumen : null,
    body: typeof k.contenido === "string" && k.contenido.length > 0 ? k.contenido : null,
    author: typeof k.autor === "string" && k.autor.length > 0 ? k.autor : null,
    cover_image_url:
      typeof k.imagen_principal_url === "string" && k.imagen_principal_url.length > 0
        ? k.imagen_principal_url
        : null,
    published: k.estado === 1,
    // Komercia only exposes created_at / updated_at — we treat created_at as
    // the publish date, matching what the storefront actually renders.
    published_at: typeof k.created_at === "string" ? k.created_at : null,
    updated_at: typeof k.updated_at === "string" ? k.updated_at : null,
  };
}

/**
 * Adapt a Komercia public-paged product into the canonical Product.
 *
 * The /products/public/paged endpoint exposes the `categoria` NAME (not id),
 * `subcategoria` as the subcategory id, and lacks `created_at` / `updated_at`.
 * We set `category_id` to `null` rather than guessing — callers needing
 * category IDs should hit the merchant-authenticated endpoints.
 * `active` is always `true` because the resource hardcodes `active=1`.
 */
export function toPublicProduct(k: KomerciaPublicProduct): Product {
  let sku =
    typeof k.sku === "string" && k.sku.length > 0 ? k.sku : null;
  // Same triple-variant treatment as `toProduct`: optimized canonical,
  // original source, and storefront-CDN URLs. Both raw sources
  // (`foto_cloudinary` first, fall back to legacy `foto`) get the trio.
  const rawImage = typeof k.foto_cloudinary === "string" && k.foto_cloudinary.length > 0
    ? k.foto_cloudinary
    : typeof k.foto === "string" && k.foto.length > 0
      ? k.foto
      : null;
  const images: string[] = [];
  const imagesOriginal: string[] = [];
  const imagesStorefront: string[] = [];
  if (rawImage !== null) {
    const optimized = buildCardImageUrl(rawImage);
    if (optimized !== null) images.push(optimized);
    const original = buildRawImageUrl(rawImage);
    if (original !== null) imagesOriginal.push(original);
    const storefront = buildStorefrontImageUrl(rawImage);
    if (storefront !== null) imagesStorefront.push(storefront);
  }

  let price = k.precio;
  let stock = typeof k.stock === "number" ? k.stock : 0;
  if (k.con_variante === 1 && price === 0) {
    const variantInfo = extractVariantPrice(k.variantes);
    if (variantInfo !== null) {
      price = variantInfo.price;
      if (stock === 0) stock = variantInfo.stockSum;
      if (sku === null && variantInfo.skuFromVariant !== null) sku = variantInfo.skuFromVariant;
    }
  }

  return {
    id: String(k.id),
    name: k.nombre,
    sku,
    price,
    compare_at_price: null,
    stock,
    category_id: null,
    images,
    images_original: imagesOriginal,
    images_storefront: imagesStorefront,
    active: true,
    created_at: "",
    updated_at: "",
  };
}
