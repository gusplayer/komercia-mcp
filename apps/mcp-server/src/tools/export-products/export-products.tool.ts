import { KomerciaClient, fetchImageAsDataUri, toProduct, toPublicProduct } from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit } from '@nestjs/common';

import { KomerciaSessionService } from '../../auth/komercia-session.service.js';
import { NodeTokenRefresher } from '../../auth/node-token-refresher.service.js';
import { config } from '../../config/env.js';
import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type { Product } from '@komercia-mcp/shared';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const DISPLAY_LIMIT = 50;
const JSON_TRUNCATE_LIMIT = 100;
// Komercia returns 500 when limit > total products in the store.
// Using a small page size avoids this for stores with few products.
const PAGE_SIZE = 5;

// Hard cap on how many images we'll fetch+base64 server-side when
// embed_images=true. Each image is ~20-30KB raw / ~28-40KB base64 — beyond
// this we'd blow the MCP response size budget and slow the tool to a crawl.
const EMBED_IMAGES_LIMIT = 30;

interface ExportProductsArgs {
  format: 'csv' | 'json' | 'shopify' | 'woocommerce';
  category_id?: string;
  embed_images?: boolean;
}

function isExportProductsArgs(val: unknown): val is ExportProductsArgs {
  if (typeof val !== 'object' || val === null) return false;
  const obj = val as Record<string, unknown>;
  if (typeof obj['format'] !== 'string' || !['csv', 'json', 'shopify', 'woocommerce'].includes(obj['format'])) {
    return false;
  }
  if (obj['embed_images'] !== undefined && typeof obj['embed_images'] !== 'boolean') return false;
  return true;
}

/**
 * For each product (up to EMBED_IMAGES_LIMIT), fetch its first canonical
 * Cloudinary URL server-side and replace `images[0]` with a base64 data URI.
 * Required for consumers with restrictive CSPs (Claude.ai artifacts, ChatGPT
 * canvas) that block external image hosts. Falls back to the https URL when
 * the fetch fails so the consumer always sees SOMETHING.
 */
async function embedImagesInline(products: Product[]): Promise<{ embedded: number; failed: number }> {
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
  return { embedded, failed };
}

function escapeCsvField(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvRow(fields: (string | number | boolean | null | undefined)[]): string {
  return fields.map(escapeCsvField).join(',');
}

function productsToJson(products: Product[], total: number): string {
  const truncated = products.slice(0, JSON_TRUNCATE_LIMIT);
  const note =
    total > JSON_TRUNCATE_LIMIT
      ? `\n\n// Note: Showing ${String(JSON_TRUNCATE_LIMIT)} of ${String(total)} products. Use category_id to filter.`
      : '';
  return JSON.stringify(truncated, null, 2) + note;
}

function productsToCsv(products: Product[]): string {
  const header = toCsvRow([
    'id', 'name', 'sku', 'price', 'compare_at_price', 'stock', 'category_id',
    'image_url', 'image_url_original', 'image_url_storefront',
    'active', 'created_at', 'updated_at',
  ]);
  const rows = products.map((p) =>
    toCsvRow([
      p.id, p.name, p.sku, p.price, p.compare_at_price, p.stock, p.category_id,
      p.images[0] ?? '', p.images_original[0] ?? '', p.images_storefront[0] ?? '',
      p.active, p.created_at, p.updated_at,
    ]),
  );
  return [header, ...rows].join('\n');
}

function productsToShopifyCsv(products: Product[]): string {
  const header = toCsvRow([
    'Handle', 'Title', 'Body HTML', 'Vendor', 'Type', 'Tags', 'Published',
    'Option1 Name', 'Option1 Value', 'Variant Price', 'Variant Inventory Qty',
    'Image Src',
  ]);
  const rows = products.map((p) => {
    const handle = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return toCsvRow([
      handle,
      p.name,
      '',
      'Komercia',
      '',
      '',
      p.active ? 'TRUE' : 'FALSE',
      'Title',
      'Default Title',
      p.price,
      p.stock,
      // Shopify import works best with the original full-res URL — Shopify
      // re-encodes images server-side and a downscaled source loses quality.
      p.images_original[0] ?? '',
    ]);
  });
  return [header, ...rows].join('\n');
}

function productsToWooCommerceCsv(products: Product[]): string {
  const header = toCsvRow([
    'ID', 'Type', 'SKU', 'Name', 'Regular price', 'Stock quantity', 'Categories',
    'Images',
  ]);
  const rows = products.map((p) =>
    toCsvRow([
      p.id,
      'simple',
      p.sku ?? '',
      p.name,
      p.price,
      p.stock,
      p.category_id ?? '',
      // WooCommerce import accepts a comma-separated list of original URLs.
      p.images_original.join(', '),
    ]),
  );
  return [header, ...rows].join('\n');
}

@Injectable()
export class ExportProductsTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'export_products',
    description:
      'Exports the full product catalog from the merchant\'s Komercia store. ' +
      'Supports multiple export formats: "csv" for spreadsheet use, "json" for developers, ' +
      '"shopify" for migrating to Shopify, and "woocommerce" for migrating to WooCommerce. ' +
      'Optionally filter by a specific category. ' +
      'Pass embed_images=true when building HTML artifacts/canvases (Claude.ai, ChatGPT): ' +
      'the first image per product (up to 30) is fetched server-side and returned as a ' +
      'base64 data URI so it renders inside sandboxed iframes that block external image hosts. ' +
      'Example prompts: "Export all my products as CSV", ' +
      '"Give me my product list in Shopify format", ' +
      '"Build an HTML catalog of my top products" (set embed_images=true).',
    inputSchema: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          enum: ['csv', 'json', 'shopify', 'woocommerce'],
          description:
            'The export format. Use "shopify" or "woocommerce" for platform migration.',
        },
        category_id: {
          type: 'string',
          description:
            'Optional. Filter products to a specific category by its ID.',
        },
        embed_images: {
          type: 'boolean',
          description:
            'Optional. When true, fetches the first image of each product (up to 30) ' +
            'server-side and returns it as a base64 data URI. Required for rendering ' +
            'in sandboxed iframes (Claude.ai artifacts, ChatGPT canvas) where CSP ' +
            'blocks external image hosts. Increases response size by ~28KB per product.',
        },
      },
      required: ['format'],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly sessionService: KomerciaSessionService,
    private readonly nodeTokenRefresher: NodeTokenRefresher,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    args: unknown,
    merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    if (!isExportProductsArgs(args)) {
      return {
        content: [{ type: 'text', text: 'Invalid arguments: "format" is required and must be one of csv, json, shopify, woocommerce.' }],
      };
    }

    const session = await this.sessionService.getSession(merchantContext.jti);

    if (session === null) {
      return {
        content: [
          {
            type: 'text',
            text: 'Authentication required: your Komercia session has expired or was not found. Please log in again at mcp.komercia.co.',
          },
        ],
      };
    }

    try {
      await this.nodeTokenRefresher.ensureFresh(session);
      const client = new KomerciaClient({
        nodeUrl: config.nodeUrl,
        laravelUrl: config.laravelUrl,
        editorUrl: config.editorUrl,
        nodePublicKey: config.nodePublicKey,
        nodeToken: session.nodeToken,
        laravelToken: session.laravelToken,
        storeId: merchantContext.storeId,
      });

      // Fallback chain:
      //   1. Laravel `/api/admin/productos` (full catalogue WITH variant prices,
      //      includes drafts). The richest payload — required for merchants
      //      using variant-based pricing (con_variante=1). Primary path.
      //   2. Node `filter-products` (paginated, lighter; does NOT include the
      //      variantes payload so prices stay at 0 for variant-based stores).
      //   3. Public storefront `products/public/paged` (active only, no
      //      merchant auth — last resort when Laravel + Node both fail).
      let rawProducts;
      let usedPublicFallback = false;
      try {
        rawProducts = await client.products.listAllFromLaravel();
      } catch {
        try {
          rawProducts = await client.products.exportPaged({ limit: PAGE_SIZE });
        } catch {
          rawProducts = null;
        }
      }

      let allProducts: Product[];
      if (rawProducts !== null) {
        allProducts = rawProducts
          .map(toProduct)
          .filter((p) =>
            args.category_id !== undefined ? p.category_id === args.category_id : true,
          );
      } else {
        // Public endpoint paginates — fetch pages until total is reached.
        usedPublicFallback = true;
        const publicProducts = await this.fetchAllPublicProducts(
          client,
          merchantContext.storeId,
        );
        allProducts = publicProducts.map(toPublicProduct);
        // category_id filter cannot be applied here (the public endpoint
        // exposes category NAME, not id — adapter sets category_id to null).
      }

      const total = allProducts.length;
      const displayProducts = allProducts.slice(0, DISPLAY_LIMIT);

      // Server-side base64 embed for sandboxed-iframe consumers. Runs only
      // on the displayed slice (max DISPLAY_LIMIT) AND is capped further
      // inside the helper at EMBED_IMAGES_LIMIT to keep response size sane.
      let embedNote = '';
      if (args.embed_images === true) {
        const { embedded, failed } = await embedImagesInline(displayProducts);
        embedNote = `\n\n_Embedded ${String(embedded)} product images as base64 data URIs` +
          (failed > 0 ? ` (${String(failed)} failed to fetch)` : '') +
          `. Use \`images[0]\` directly in <img src=""> — works inside CSP-restricted artifact iframes._`;
      }

      const truncationNote =
        total > DISPLAY_LIMIT
          ? `\n\n_Showing ${String(DISPLAY_LIMIT)} of ${String(total)} products. Use category_id to filter or ask for a specific page._`
          : '';
      const publicFallbackNote = usedPublicFallback
        ? '\n\n_Note: served from the public storefront endpoint — only active products are included; drafts and unpublished items are not exposed by this endpoint._'
        : '';

      let output: string;
      let prefix = '';

      switch (args.format) {
        case 'json':
          output = productsToJson(displayProducts, total);
          prefix = `**Products Export (JSON) — ${String(total)} total**\n\n\`\`\`json\n`;
          output = prefix + output + '\n```' + truncationNote + publicFallbackNote + embedNote;
          break;

        case 'csv':
          output = productsToCsv(displayProducts);
          output = `**Products Export (CSV) — ${String(total)} total**\n\n\`\`\`csv\n${output}\n\`\`\`` + truncationNote + publicFallbackNote + embedNote;
          break;

        case 'shopify':
          output = productsToShopifyCsv(displayProducts);
          output = `**Products Export (Shopify CSV) — ${String(total)} total**\n\nImport this file at: Shopify Admin → Products → Import\n\n\`\`\`csv\n${output}\n\`\`\`` + truncationNote + publicFallbackNote + embedNote;
          break;

        case 'woocommerce':
          output = productsToWooCommerceCsv(displayProducts);
          output = `**Products Export (WooCommerce CSV) — ${String(total)} total**\n\nImport via: WooCommerce → Products → Import\n\n\`\`\`csv\n${output}\n\`\`\`` + truncationNote + publicFallbackNote + embedNote;
          break;
      }

      return { content: [{ type: 'text', text: output }] };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return {
        content: [
          {
            type: 'text',
            text: `Unable to export products at this time. Error: ${detail}`,
          },
        ],
      };
    }
  }

  /**
   * Paginate through the public storefront endpoint until the full catalogue
   * is collected. Used only as the third fallback when both authenticated
   * paths fail — the public endpoint always works but exposes active items only.
   */
  private async fetchAllPublicProducts(
    client: KomerciaClient,
    storeId: string,
  ): Promise<Awaited<ReturnType<KomerciaClient['storefrontPublic']['listPublicProducts']>>['publicProductList']> {
    const PUBLIC_PAGE_SIZE = 20;
    const MAX_PAGES = 50; // safety cap (~1000 products)
    const accumulated: Awaited<ReturnType<KomerciaClient['storefrontPublic']['listPublicProducts']>>['publicProductList'] = [];

    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await client.storefrontPublic.listPublicProducts(storeId, {
        page,
        limit: PUBLIC_PAGE_SIZE,
      });
      accumulated.push(...r.publicProductList);
      if (
        r.publicProductList.length < PUBLIC_PAGE_SIZE ||
        accumulated.length >= r.count
      ) {
        break;
      }
    }
    return accumulated;
  }
}
