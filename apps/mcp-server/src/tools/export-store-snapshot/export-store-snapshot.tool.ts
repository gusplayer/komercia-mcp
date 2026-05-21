import {
  KomerciaClient,
  toBlogPost,
  toStoreCategoryTree,
  toStoreDiscount,
  toStoreEntity,
  toStoreLocation,
  toStoreLogos,
  toStoreMarketingApis,
  toStorePolicies,
  toStoreTemplateLookup,
  toStoreWhatsappConfig,
} from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type {
  BlogListParams,
  BlogListResult,
  KomerciaBlogPost,
  KomerciaDiscount,
  KomerciaEntity,
  KomerciaGeolocation,
  KomerciaMarketingApis,
  KomerciaPolicies,
  KomerciaProductCategory,
  KomerciaProductSubcategory,
  KomerciaStoreLogo,
  KomerciaTemplateLookup,
  KomerciaWhatsappConfig,
} from '@komercia-mcp/komercia-client';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const BLOG_FETCH_LIMIT = 100;
const BLOG_SNAPSHOT_LIMIT = 50;

export interface StorefrontPublicSnapshotClient {
  storefrontPublic: {
    lookupTemplate(criteria: string): Promise<KomerciaTemplateLookup | null>;
    getLogos(storeId: string): Promise<KomerciaStoreLogo | null>;
    getProductsCategories(storeId: string): Promise<KomerciaProductCategory[]>;
    getProductsSubcategories(storeId: string): Promise<KomerciaProductSubcategory[]>;
    getGeolocations(storeId: string): Promise<KomerciaGeolocation[]>;
    getPolicies(storeId: string): Promise<KomerciaPolicies | null>;
    getEntities(storeId: string): Promise<KomerciaEntity[]>;
    getWhatsappCheckout(storeId: string): Promise<KomerciaWhatsappConfig | null>;
    getDiscounts(storeId: string): Promise<KomerciaDiscount[]>;
    getMarketingApis(storeId: string): Promise<KomerciaMarketingApis | null>;
    listBlogs(storeId: string, params?: BlogListParams): Promise<BlogListResult>;
  };
}

function failureReason(result: PromiseSettledResult<unknown>): string {
  if (result.status === 'fulfilled') return '';
  const reason: unknown = result.reason;
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' ? reason : 'unknown error';
}

@Injectable()
export class ExportStoreSnapshotTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'export_store_snapshot',
    description:
      'Captures a full snapshot of the public storefront in a single call: branding (logos), ' +
      'catalog (categories + subcategories), physical locations, policies, legal entities, ' +
      'WhatsApp checkout config, discounts, marketing/analytics IDs, and the most recent blog posts. ' +
      'Each section is fetched in parallel; sections that fail are returned as null and listed under "errors" ' +
      'so the rest of the snapshot is still usable. ' +
      'Useful as a one-shot backup before migrating away from Komercia. ' +
      'Example prompts: "Take a full snapshot of my storefront", ' +
      '"Back up everything public about my store", ' +
      '"Give me a JSON dump of my storefront for migration".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedClient: StorefrontPublicSnapshotClient | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    _args: unknown,
    merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    const storeId = merchantContext.storeId;

    let client: StorefrontPublicSnapshotClient;
    try {
      client = this.injectedClient ?? (await this.buildPublicClient());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      return {
        content: [
          {
            type: 'text',
            text: `Failed to initialize Komercia client: ${message}`,
          },
        ],
      };
    }

    const sp = client.storefrontPublic;
    const results = await Promise.allSettled([
      sp.lookupTemplate(storeId),
      sp.getLogos(storeId),
      sp.getProductsCategories(storeId),
      sp.getProductsSubcategories(storeId),
      sp.getGeolocations(storeId),
      sp.getPolicies(storeId),
      sp.getEntities(storeId),
      sp.getWhatsappCheckout(storeId),
      sp.getDiscounts(storeId),
      sp.getMarketingApis(storeId),
      sp.listBlogs(storeId, { limit: BLOG_FETCH_LIMIT }),
    ]);

    const [
      infoRes,
      logosRes,
      catsRes,
      subcatsRes,
      locationsRes,
      policiesRes,
      entitiesRes,
      whatsappRes,
      discountsRes,
      marketingRes,
      blogsRes,
    ] = results;

    const errors: { section: string; reason: string }[] = [];
    const snapshot: Record<string, unknown> = {
      store_id: storeId,
      captured_at: new Date().toISOString(),
    };

    if (infoRes.status === 'fulfilled' && infoRes.value !== null) {
      snapshot['info'] = toStoreTemplateLookup(infoRes.value);
    } else if (infoRes.status === 'rejected') {
      errors.push({ section: 'info', reason: failureReason(infoRes) });
    }

    // Branding
    if (logosRes.status === 'fulfilled') {
      snapshot['branding'] = { logos: toStoreLogos(logosRes.value) };
    } else {
      snapshot['branding'] = { logos: null };
      errors.push({ section: 'branding.logos', reason: failureReason(logosRes) });
    }

    // Catalog (categories + subcategories merged via toStoreCategoryTree)
    const catalog: Record<string, unknown> = {};
    if (catsRes.status === 'fulfilled' && subcatsRes.status === 'fulfilled') {
      catalog['categories'] = toStoreCategoryTree(catsRes.value, subcatsRes.value);
    } else {
      catalog['categories'] = null;
      if (catsRes.status === 'rejected') {
        errors.push({ section: 'catalog.categories', reason: failureReason(catsRes) });
      }
      if (subcatsRes.status === 'rejected') {
        errors.push({ section: 'catalog.subcategories', reason: failureReason(subcatsRes) });
      }
    }
    snapshot['catalog'] = catalog;

    // Locations
    if (locationsRes.status === 'fulfilled') {
      snapshot['locations'] = locationsRes.value.map(toStoreLocation);
    } else {
      snapshot['locations'] = null;
      errors.push({ section: 'locations', reason: failureReason(locationsRes) });
    }

    // Policies
    if (policiesRes.status === 'fulfilled') {
      snapshot['policies'] = toStorePolicies(policiesRes.value);
    } else {
      snapshot['policies'] = null;
      errors.push({ section: 'policies', reason: failureReason(policiesRes) });
    }

    // Legal entities
    if (entitiesRes.status === 'fulfilled') {
      snapshot['legal_entities'] = entitiesRes.value.map(toStoreEntity);
    } else {
      snapshot['legal_entities'] = null;
      errors.push({ section: 'legal_entities', reason: failureReason(entitiesRes) });
    }

    // Checkout
    const checkout: Record<string, unknown> = {};
    if (whatsappRes.status === 'fulfilled') {
      checkout['whatsapp'] = toStoreWhatsappConfig(whatsappRes.value);
    } else {
      checkout['whatsapp'] = null;
      errors.push({ section: 'checkout.whatsapp', reason: failureReason(whatsappRes) });
    }
    snapshot['checkout'] = checkout;

    // Marketing
    const marketing: Record<string, unknown> = {};
    if (discountsRes.status === 'fulfilled') {
      marketing['discounts'] = discountsRes.value.map(toStoreDiscount);
    } else {
      marketing['discounts'] = null;
      errors.push({ section: 'marketing.discounts', reason: failureReason(discountsRes) });
    }
    if (marketingRes.status === 'fulfilled') {
      marketing['analytics'] = toStoreMarketingApis(marketingRes.value);
    } else {
      marketing['analytics'] = null;
      errors.push({ section: 'marketing.analytics', reason: failureReason(marketingRes) });
    }
    snapshot['marketing'] = marketing;

    // Content (blogs) — truncate to BLOG_SNAPSHOT_LIMIT
    const content: Record<string, unknown> = {};
    if (blogsRes.status === 'fulfilled') {
      const posts: KomerciaBlogPost[] = blogsRes.value.posts;
      const trimmed = posts.slice(0, BLOG_SNAPSHOT_LIMIT).map(toBlogPost);
      content['blog_posts'] = trimmed;
      if (posts.length > BLOG_SNAPSHOT_LIMIT) {
        content['_truncated'] = true;
      }
    } else {
      content['blog_posts'] = null;
      errors.push({ section: 'content.blog_posts', reason: failureReason(blogsRes) });
    }
    snapshot['content'] = content;

    if (errors.length > 0) {
      snapshot['errors'] = errors;
    }

    const json = JSON.stringify(snapshot, null, 2);
    const errorNote =
      errors.length > 0
        ? `\n\n_Some sections failed (${String(errors.length)}). The successful sections are above._`
        : '';
    const output =
      `# Storefront Snapshot — store ${storeId}\n\n` +
      `\`\`\`json\n${json}\n\`\`\`${errorNote}`;

    return { content: [{ type: 'text', text: output }] };
  }

  private async buildPublicClient(): Promise<StorefrontPublicSnapshotClient> {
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
