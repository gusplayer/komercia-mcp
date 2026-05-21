import type { HttpClient } from '../http.js';

// ---------------------------------------------------------------------------
// Raw Komercia response shapes for the storefront-public endpoints.
// All endpoints under /api/v1/(stores|templates)/* on the NodeJS backend
// wrap the payload in { success, message, data }. `data` may be `null`,
// `[]`, an object, or an array depending on whether the merchant has
// configured the feature — adapters in adapters.ts normalise those cases.
// Shapes validated 2026-05 against stores 18173 (altatekmarket) and 1559.
// ---------------------------------------------------------------------------

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
}

export interface KomerciaTemplateLookup {
  _id?: string;
  storeId: number | string;
  subdomain?: string;
  templateNumber?: number | string;
  templateId?: string;
  domain?: string | null;
  isMain?: boolean;
  active?: boolean;
  [key: string]: unknown;
}

export interface KomerciaStoreLogo {
  identifier?: string;
  logo?: string;
  logoMigrated?: boolean | number;
  [key: string]: unknown;
}

export interface KomerciaProductCategory {
  id: number | string;
  nombreCategoriaProducto?: string;
  orden?: number;
  imagenCloudinary?: string | null;
  [key: string]: unknown;
}

export interface KomerciaProductSubcategory {
  id: number | string;
  nombreSubcategoria?: string;
  categoria?: number | string;
  imagenCloudinary?: string | null;
  [key: string]: unknown;
}

export interface KomerciaGeolocation {
  id: number | string;
  nombreSede?: string;
  tienda?: number | string;
  direccion?: string;
  ciudad?: number | string | null;
  latitud?: number | null;
  longitud?: number | null;
  horario?: string | null;
  telefono?: string | null;
  fotoTienda?: string | null;
  [key: string]: unknown;
}

export interface KomerciaPolicies {
  idTienda?: number | string;
  envios?: string | null;
  pagos?: string | null;
  datos?: string | null;
  garantia?: string | null;
  devoluciones?: string | null;
  privacidad?: string | null;
  [key: string]: unknown;
}

export interface KomerciaEntity {
  id: number | string;
  nombre?: string;
  identificacion?: string | null;
  pais?: string | null;
  direccion?: string | null;
  [key: string]: unknown;
}

export interface KomerciaWhatsappConfig {
  id?: number | string;
  numero?: string;
  textoBoton?: string;
  habilitado?: boolean;
  configuration?: string | unknown[];
  [key: string]: unknown;
}

export interface KomerciaDiscount {
  id: number | string;
  tiendas_id?: number | string;
  nombre?: string;
  porcentaje_descuento?: number | null;
  valor_descuento?: number | null;
  cantidad_productos?: number | null;
  rangos_precios?: unknown;
  opcion?: number;
  estado?: number;
  tipo?: number;
  created_at?: string | null;
  updated_at?: string | null;
  [key: string]: unknown;
}

export interface KomerciaMarketingApis {
  tienda_id?: number | string;
  analytics?: string | null;
  tag_manager?: string | null;
  pixel_facebook?: string | null;
  facebook_chat?: string | null;
  facebook?: string | null;
  facebook_pixel_metatag_1?: string | null;
  google_merchant?: string | null;
  mercadolibre?: string | null;
  tidio_user?: string | null;
  [key: string]: unknown;
}

export interface KomerciaBlogPost {
  id: number | string;
  titulo?: string;
  slug?: string;
  resumen?: string | null;
  contenido?: string | null;
  autor?: string | null;
  imagen_principal_url?: string | null;
  imagen_principal_id?: string | null;
  estado?: number;
  created_at?: string | null;
  updated_at?: string | null;
  [key: string]: unknown;
}

interface KomerciaBlogListPayload {
  data: KomerciaBlogPost[] | null;
  count: number;
}

export interface BlogListParams {
  page?: number;
  limit?: number;
  title?: string;
}

export interface BlogListResult {
  posts: KomerciaBlogPost[];
  count: number;
}

/**
 * StorefrontPublicResource — Komercia NodeJS public routes.
 *
 * All endpoints accept a single API key header (`KOMERCIA_PUBLIC_ROUTES_KEY`)
 * and do not require a merchant Bearer token, so this resource can be used
 * for unauthenticated lookups (e.g. resolving a subdomain to a storeId,
 * fetching the public storefront snapshot for the chat UI, etc.).
 *
 * Methods return the raw Komercia shapes — call the adapters in
 * `adapters.ts` to convert to canonical English types.
 */
export class StorefrontPublicResource {
  constructor(
    private readonly nodeHttp: HttpClient,
    private readonly publicRoutesKey: string,
  ) {}

  /**
   * Look up a storefront template by subdomain or custom domain.
   * GET /api/v1/templates/websites/template?criteria={subdomain_or_domain}
   */
  async lookupTemplate(criteria: string): Promise<KomerciaTemplateLookup | null> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaTemplateLookup | null>>(
      `/api/v1/templates/websites/template?criteria=${encodeURIComponent(criteria)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? null;
  }

  /**
   * Logos for a store (square, horizontal, favicon, banner).
   * GET /api/v1/stores/logos/{storeId}
   * Returns null when the store has no logo configured.
   */
  async getLogos(storeId: string): Promise<KomerciaStoreLogo | null> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaStoreLogo | null>>(
      `/api/v1/stores/logos/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? null;
  }

  /**
   * Top-level product categories for a store.
   * GET /api/v1/stores/products-categories/{storeId}
   */
  async getProductsCategories(storeId: string): Promise<KomerciaProductCategory[]> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaProductCategory[] | null>>(
      `/api/v1/stores/products-categories/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? [];
  }

  /**
   * Subcategories for a store — each item carries a `categoria` field
   * pointing to its parent category id.
   * GET /api/v1/stores/products-subcategories/{storeId}
   */
  async getProductsSubcategories(storeId: string): Promise<KomerciaProductSubcategory[]> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaProductSubcategory[] | null>>(
      `/api/v1/stores/products-subcategories/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? [];
  }

  /**
   * Physical store locations / sedes.
   * GET /api/v1/stores/geolocations/{storeId}
   */
  async getGeolocations(storeId: string): Promise<KomerciaGeolocation[]> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaGeolocation[] | null>>(
      `/api/v1/stores/geolocations/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? [];
  }

  /**
   * Storefront policies (shipping, payments, returns, warranty, privacy).
   * GET /api/v1/stores/policies/{storeId}
   * Returns null when the merchant has not configured any policies.
   */
  async getPolicies(storeId: string): Promise<KomerciaPolicies | null> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaPolicies | null>>(
      `/api/v1/stores/policies/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? null;
  }

  /**
   * Legal entities / billing partners associated with a store.
   * GET /api/v1/stores/entities/{storeId}
   */
  async getEntities(storeId: string): Promise<KomerciaEntity[]> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaEntity[] | null>>(
      `/api/v1/stores/entities/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? [];
  }

  /**
   * WhatsApp checkout configuration.
   * GET /api/v1/stores/whatsapp-checkout/{storeId}
   * Returns null when the merchant has not configured WhatsApp checkout.
   */
  async getWhatsappCheckout(storeId: string): Promise<KomerciaWhatsappConfig | null> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaWhatsappConfig | null>>(
      `/api/v1/stores/whatsapp-checkout/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? null;
  }

  /**
   * Active and inactive discounts / promotions configured for a store.
   * GET /api/v1/stores/discounts/{storeId}
   */
  async getDiscounts(storeId: string): Promise<KomerciaDiscount[]> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaDiscount[] | null>>(
      `/api/v1/stores/discounts/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? [];
  }

  /**
   * Marketing API IDs (Google Analytics, GTM, Facebook Pixel, etc.).
   * GET /api/v1/stores/apis/{storeId}
   * Returns null when no marketing integrations are configured.
   */
  async getMarketingApis(storeId: string): Promise<KomerciaMarketingApis | null> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaMarketingApis | null>>(
      `/api/v1/stores/apis/${encodeURIComponent(storeId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? null;
  }

  /**
   * List blog posts for a store, optionally filtered by title.
   * GET /api/v1/stores/blogs/{storeId}?page=N&limit=M&title=foo
   * The endpoint returns { data: { data: [...], count: N } }.
   */
  async listBlogs(storeId: string, params?: BlogListParams): Promise<BlogListResult> {
    const query = buildBlogQuery(params);
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaBlogListPayload | null>>(
      `/api/v1/stores/blogs/${encodeURIComponent(storeId)}${query}`,
      { apiKeyHeader: this.publicRoutesKey },
    );

    const payload = response.data;
    if (payload === null) {
      return { posts: [], count: 0 };
    }
    return {
      posts: payload.data ?? [],
      count: payload.count,
    };
  }

  /**
   * Fetch a single blog post by id.
   * GET /api/v1/stores/blogs/{storeId}/{blogId}
   */
  async getBlog(storeId: string, blogId: string): Promise<KomerciaBlogPost | null> {
    const response = await this.nodeHttp.get<ApiEnvelope<KomerciaBlogPost | null>>(
      `/api/v1/stores/blogs/${encodeURIComponent(storeId)}/${encodeURIComponent(blogId)}`,
      { apiKeyHeader: this.publicRoutesKey },
    );
    return response.data ?? null;
  }
}

function buildBlogQuery(params?: BlogListParams): string {
  if (params === undefined) return '';
  const parts: string[] = [];
  if (params.page !== undefined) parts.push(`page=${String(params.page)}`);
  if (params.limit !== undefined) parts.push(`limit=${String(params.limit)}`);
  if (params.title !== undefined) parts.push(`title=${encodeURIComponent(params.title)}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}
