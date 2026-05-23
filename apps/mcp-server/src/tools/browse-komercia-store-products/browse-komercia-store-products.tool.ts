import { KomerciaClient, fetchImageAsDataUri, toPublicProduct } from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { ToolRegistry } from '../../mcp/tool.registry.js';
import { normalizeDomain } from '../lookup-komercia-store/lookup-komercia-store.tool.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type {
  KomerciaPublicProductsResponse,
  KomerciaTemplateLookup,
  PublicProductsParams,
} from '@komercia-mcp/komercia-client';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export interface BrowseStorefrontClient {
  storefrontPublic: {
    lookupTemplate(criteria: string): Promise<KomerciaTemplateLookup | null>;
    listPublicProducts(
      storeId: string,
      params?: PublicProductsParams,
    ): Promise<KomerciaPublicProductsResponse>;
  };
}

type SortKey = 'price_asc' | 'price_desc' | 'alphabetic' | 'top_sales' | 'favorite';

interface BrowseArgs {
  target: string;
  page?: number;
  limit?: number;
  search?: string;
  category_id?: string;
  subcategory_id?: string;
  free_shipping_only?: boolean;
  min_price?: number;
  max_price?: number;
  sort?: SortKey;
  embed_images?: boolean;
}

const DIGIT_RE = /^\d+$/;
const EMBED_IMAGES_LIMIT = 30;

function isBrowseArgs(val: unknown): val is BrowseArgs {
  if (typeof val !== 'object' || val === null) return false;
  const obj = val as Record<string, unknown>;
  if (typeof obj['target'] !== 'string' || obj['target'].trim().length === 0) return false;

  const optInt = (k: string): boolean => {
    const v = obj[k];
    return v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 1);
  };
  const optNumber = (k: string): boolean => {
    const v = obj[k];
    return v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
  };
  const optString = (k: string): boolean => {
    const v = obj[k];
    return v === undefined || (typeof v === 'string' && v.length > 0);
  };
  const optBool = (k: string): boolean => {
    const v = obj[k];
    return v === undefined || typeof v === 'boolean';
  };

  if (!optInt('page') || !optInt('limit')) return false;
  if (!optString('search') || !optString('category_id') || !optString('subcategory_id')) return false;
  if (!optBool('free_shipping_only') || !optBool('embed_images')) return false;
  if (!optNumber('min_price') || !optNumber('max_price')) return false;
  if (obj['sort'] !== undefined) {
    const allowed: SortKey[] = ['price_asc', 'price_desc', 'alphabetic', 'top_sales', 'favorite'];
    if (typeof obj['sort'] !== 'string' || !allowed.includes(obj['sort'] as SortKey)) return false;
  }
  return true;
}

function buildPublicParams(args: BrowseArgs): PublicProductsParams {
  const page = args.page ?? 1;
  const limit = Math.min(args.limit ?? 20, 50);
  const params: PublicProductsParams = { page, limit };
  if (args.search !== undefined) params.name = args.search;
  if (args.category_id !== undefined) params.category = args.category_id;
  if (args.subcategory_id !== undefined) params.subcategory = args.subcategory_id;
  if (args.free_shipping_only === true) params.freeShipping = true;
  if (args.min_price !== undefined) params.minPrice = args.min_price;
  if (args.max_price !== undefined) params.maxPrice = args.max_price;
  if (args.sort === 'price_asc') params.price = 'asc';
  else if (args.sort === 'price_desc') params.price = 'desc';
  else if (args.sort === 'alphabetic') params.alphabetic = true;
  else if (args.sort === 'top_sales') params.topSales = true;
  else if (args.sort === 'favorite') params.favorite = true;
  return params;
}

function escapeMarkdownCell(value: string | number): string {
  return String(value).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function formatCop(n: number): string {
  return `$${n.toLocaleString('es-CO')}`;
}

@Injectable()
export class BrowseKomerciaStoreProductsTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'browse_komercia_store_products',
    description:
      'List PUBLIC products of ANY Komercia storefront. Accepts a subdomain ' +
      '("altatekmarket"), custom domain ("altatekmarket.com"), or numeric storeId. ' +
      'No merchant authentication required — only active (published) products are returned; ' +
      'drafts and inactive products are not exposed. Supports pagination, name search, ' +
      'category/subcategory filters, price range, free-shipping filter, and sorting. ' +
      'Useful for competitor research, price comparisons, or browsing any Komercia storefront. ' +
      'Example prompts: "List published products from altatekmarket.com", ' +
      '"What does store 1559 sell under $50,000?", ' +
      '"Browse Macbooks from altatekmarket".',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description:
            'Subdomain, custom domain, full URL, or numeric storeId. ' +
            'Examples: "altatekmarket", "altatekmarket.com", "18173".',
        },
        page: { type: 'integer', minimum: 1, description: 'Page number (default 1).' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Products per page (default 20, max 50).' },
        search: { type: 'string', description: 'Filter products by name substring.' },
        category_id: { type: 'string', description: 'Category id to filter by.' },
        subcategory_id: { type: 'string', description: 'Subcategory id to filter by.' },
        free_shipping_only: { type: 'boolean', description: 'Only return free-shipping products.' },
        min_price: { type: 'number', minimum: 0, description: 'Minimum price (inclusive).' },
        max_price: { type: 'number', minimum: 0, description: 'Maximum price (inclusive).' },
        sort: {
          type: 'string',
          enum: ['price_asc', 'price_desc', 'alphabetic', 'top_sales', 'favorite'],
          description: 'Sort order.',
        },
        embed_images: {
          type: 'boolean',
          description:
            'Optional. When true, fetches the first image of each product (up to 30) ' +
            'server-side and returns it as a base64 data URI in `images[0]`. Required ' +
            'for rendering inside sandboxed iframes (Claude.ai artifacts, ChatGPT ' +
            'canvas) where CSP blocks external image hosts. Increases response size by ' +
            '~28KB per product. For real storefronts/PWAs, use the https URLs instead.',
        },
      },
      required: ['target'],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedClient: BrowseStorefrontClient | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(args: unknown, _merchantContext: MerchantContext): Promise<CallToolResult> {
    void _merchantContext;

    if (!isBrowseArgs(args)) {
      return {
        content: [
          {
            type: 'text',
            text:
              'Invalid arguments. "target" is required (subdomain, custom domain, full URL, or numeric storeId). ' +
              'Optional: page (≥1), limit (1-50), search, category_id, subcategory_id, ' +
              'free_shipping_only, min_price, max_price, sort.',
          },
        ],
      };
    }

    try {
      const client = this.injectedClient ?? (await this.buildPublicClient());

      let storeId: string;
      let displayLabel: string;
      const target = args.target.trim();

      if (DIGIT_RE.test(target)) {
        storeId = target;
        displayLabel = `store ${storeId}`;
      } else {
        const criteria = normalizeDomain(target);
        // Komercia's templates lookup returns HTTP 500 (not null) when the
        // criteria doesn't match any store, so we treat ANY throw from it as
        // "not found" and surface the friendly message instead of leaking
        // the upstream HTTP code.
        let lookup;
        try {
          lookup = await client.storefrontPublic.lookupTemplate(criteria);
        } catch {
          lookup = null;
        }
        if (lookup === null) {
          return {
            content: [
              {
                type: 'text',
                text: `No Komercia store matches "${criteria}". Double-check spelling or pass the numeric storeId.`,
              },
            ],
          };
        }
        storeId = String(lookup.storeId);
        const domain = typeof lookup.domain === 'string' && lookup.domain.length > 0
          ? lookup.domain
          : (typeof lookup.subdomain === 'string' ? lookup.subdomain : criteria);
        displayLabel = `${domain} (store ${storeId})`;
      }

      const params = buildPublicParams(args);
      const response = await client.storefrontPublic.listPublicProducts(storeId, params);
      const products = response.publicProductList.map(toPublicProduct);

      // Server-side base64 embed for sandboxed-iframe consumers. Capped at
      // EMBED_IMAGES_LIMIT so a hot store doesn't blow up response size.
      let embedNote = '';
      if (args.embed_images === true) {
        const subset = products.slice(0, EMBED_IMAGES_LIMIT);
        let embedded = 0;
        let failed = 0;
        await Promise.all(
          subset.map(async (p) => {
            const firstImage = p.images[0];
            if (firstImage === undefined || firstImage === '') return;
            const dataUri = await fetchImageAsDataUri(firstImage);
            if (dataUri !== null) {
              p.images[0] = dataUri;
              embedded += 1;
            } else {
              failed += 1;
            }
          }),
        );
        embedNote = `\n\n_Embedded ${String(embedded)} product images as base64 data URIs` +
          (failed > 0 ? ` (${String(failed)} failed to fetch)` : '') +
          `. Use \`images[0]\` directly in <img src=""> — works inside CSP-restricted artifact iframes._`;
      }

      if (products.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text:
                `No published products found for ${displayLabel}` +
                (args.search !== undefined ? ` matching "${args.search}"` : '') +
                '. The store may be inactive, have no public catalogue, or all products may be drafts.',
            },
          ],
        };
      }

      const headerLines = [
        `# Storefront Products — ${displayLabel}`,
        '',
        `**Page:** ${String(response.page)} | **Per page:** ${String(response.limit)} | **Total products:** ${String(response.count)}`,
      ];
      if (response.priceMinimum !== null && response.priceLimit !== null) {
        headerLines.push(
          `**Catalogue price range:** ${formatCop(response.priceMinimum)} — ${formatCop(response.priceLimit)}`,
        );
      }
      headerLines.push('');
      headerLines.push('| ID | Name | Price | Stock | Image |');
      headerLines.push('| --- | --- | ---: | ---: | --- |');

      for (const p of products) {
        const firstImg = p.images[0];
        const img = firstImg !== undefined ? `[link](${firstImg})` : '—';
        headerLines.push(
          `| ${escapeMarkdownCell(p.id)} | ${escapeMarkdownCell(p.name)} | ${formatCop(p.price)} | ${String(p.stock)} | ${img} |`,
        );
      }

      headerLines.push('');
      headerLines.push('_Only active (published) products are shown. For the full catalogue including drafts, the store owner must connect via OAuth._');

      return { content: [{ type: 'text', text: headerLines.join('\n') + embedNote }] };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred';
      return {
        content: [
          {
            type: 'text',
            text: `Unable to browse storefront products at this time. Error: ${message}`,
          },
        ],
      };
    }
  }

  private async buildPublicClient(): Promise<BrowseStorefrontClient> {
    const { config } = await import('../../config/env.js');
    return new KomerciaClient({
      nodeUrl: config.nodeUrl,
      laravelUrl: config.laravelUrl,
      editorUrl: config.editorUrl,
      nodePublicKey: config.nodePublicKey,
      nodeToken: '',
      laravelToken: '',
      storeId: '',
    });
  }
}
