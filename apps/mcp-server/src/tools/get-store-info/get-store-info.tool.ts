import {
  KomerciaClient,
  toStoreLogos,
  toStoreTemplateLookup,
} from '@komercia-mcp/komercia-client';
import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { KomerciaSessionService } from '../../auth/komercia-session.service.js';
import { NodeTokenRefresher } from '../../auth/node-token-refresher.service.js';
import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type {
  KomerciaStoreLogo,
  KomerciaTemplateLookup,
} from '@komercia-mcp/komercia-client';
import type {
  Store,
  StoreLogos,
  StoreTemplateLookup,
} from '@komercia-mcp/shared';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export interface KomerciaStoresClient {
  get(storeId: string): Promise<Store>;
}

export interface StorefrontPublicInfoClient {
  lookupTemplate(criteria: string): Promise<KomerciaTemplateLookup | null>;
  getLogos(storeId: string): Promise<KomerciaStoreLogo | null>;
}

export interface KomerciaClientInterface {
  stores: KomerciaStoresClient;
  storefrontPublic?: StorefrontPublicInfoClient;
}

@Injectable()
export class GetStoreInfoTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'get_store_info',
    description:
      "Returns basic information about the merchant's Komercia store, " +
      'including the store name, domain URL, current plan, registration email, ' +
      'creation date, and whether the store is currently active. ' +
      'Use this tool first to confirm you are connected to the right store before ' +
      'running any exports or data queries. ' +
      "Example prompts: \"What's the name of my store?\", \"Show me my store details\", " +
      '"Is my store active?", "What plan am I on?".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedClient: KomerciaClientInterface | null,
    @Optional() @Inject(KomerciaSessionService)
    private readonly sessionService: KomerciaSessionService | null = null,
    @Optional() @Inject(NodeTokenRefresher)
    private readonly nodeTokenRefresher: NodeTokenRefresher | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    _args: unknown,
    merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    try {
      // If an injected test client is provided, use it directly (test mode / DI override)
      if (this.injectedClient != null) {
        const store = await this.injectedClient.stores.get(merchantContext.storeId);
        const storefront = await fetchStorefrontExtras(
          this.injectedClient.storefrontPublic ?? null,
          store,
          merchantContext.storeId,
        );
        return { content: [{ type: 'text', text: formatStore(store, storefront) }] };
      }

      // Session-based flow (production) — requires sessionService to be wired up
      if (this.sessionService === null) {
        return {
          content: [
            {
              type: 'text',
              text: [
                '# Store Information (Mock)',
                '',
                `Store ID: ${merchantContext.storeId}`,
                'Name: My Komercia Store',
                'Domain: https://my-store.komercia.co',
                'Plan: Basic',
                'Email: owner@example.com',
                'Created: 2024-01-15',
                'Status: Active',
                '',
                '(Note: Komercia client is not configured. Showing placeholder data.)',
              ].join('\n'),
            },
          ],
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

      if (this.nodeTokenRefresher !== null) {
        await this.nodeTokenRefresher.ensureFresh(session);
      }

      // Import config lazily so tests that don't reach this branch
      // don't require JWT_SECRET to be present in the environment.
      const { config } = await import('../../config/env.js');

      const client = new KomerciaClient({
        nodeUrl: config.nodeUrl,
        laravelUrl: config.laravelUrl,
        editorUrl: config.editorUrl,
        nodePublicKey: config.nodePublicKey,
        nodeToken: session.nodeToken,
        laravelToken: session.laravelToken,
        storeId: merchantContext.storeId,
      });

      const store = await client.stores.get(merchantContext.storeId);
      const storefront = await fetchStorefrontExtras(
        client.storefrontPublic,
        store,
        merchantContext.storeId,
      );

      return {
        content: [
          {
            type: 'text',
            text: formatStore(store, storefront),
          },
        ],
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'An unknown error occurred';

      return {
        content: [
          {
            type: 'text',
            text: `Failed to retrieve store information: ${message}`,
          },
        ],
      };
    }
  }
}

interface StorefrontExtras {
  lookup: StoreTemplateLookup | null;
  logos: StoreLogos | null;
}

/**
 * Best-effort fetch of subdomain/template/logos info to enrich the primary
 * store record. Failures are swallowed — the main store-info response should
 * never be blocked by a public-routes hiccup.
 */
async function fetchStorefrontExtras(
  sp: StorefrontPublicInfoClient | null | undefined,
  store: Store,
  storeId: string,
): Promise<StorefrontExtras> {
  if (sp === null || sp === undefined) {
    return { lookup: null, logos: null };
  }
  const slug = deriveSubdomain(store.domain);
  const settled = await Promise.allSettled([
    slug !== null ? sp.lookupTemplate(slug) : Promise.resolve(null),
    sp.getLogos(storeId),
  ]);

  const [lookupRes, logosRes] = settled;
  const lookup =
    lookupRes.status === 'fulfilled' && lookupRes.value !== null
      ? toStoreTemplateLookup(lookupRes.value)
      : null;
  const logos = logosRes.status === 'fulfilled' ? toStoreLogos(logosRes.value) : null;
  return { lookup, logos };
}

function deriveSubdomain(domain: string): string | null {
  if (typeof domain !== 'string' || domain.length === 0) return null;
  let value = domain.trim().replace(/^[a-zA-Z]+:\/\//, '').replace(/^www\./i, '');
  const slashIdx = value.indexOf('/');
  if (slashIdx !== -1) value = value.slice(0, slashIdx);
  if (value.length === 0) return null;
  // For *.komercia.co URLs, use the first label as the subdomain criteria.
  const labels = value.split('.');
  if (value.endsWith('.komercia.co') && labels[0] !== undefined && labels[0].length > 0) {
    return labels[0].toLowerCase();
  }
  return value.toLowerCase();
}

function formatStore(store: Store, extras: StorefrontExtras): string {
  const lines = [
    '# Store Information',
    '',
    `**Name:** ${store.name}`,
    `**Store ID:** ${store.id}`,
    `**Domain:** ${store.domain}`,
    `**Plan:** ${store.plan}`,
    `**Email:** ${store.email !== '' ? store.email : 'N/A'}`,
    `**Status:** ${store.active ? 'Active' : 'Inactive'}`,
  ];

  const storefrontLines: string[] = [];
  const lookup = extras.lookup;
  if (lookup !== null) {
    if (lookup.subdomain !== '') {
      storefrontLines.push(`**Subdomain:** ${lookup.subdomain}`);
    }
    if (lookup.template_number !== null) {
      storefrontLines.push(`**Template Number:** ${String(lookup.template_number)}`);
    }
    if (lookup.custom_domain !== null) {
      storefrontLines.push(`**Custom Domain:** ${lookup.custom_domain}`);
    }
  }
  const square = extras.logos?.square;
  if (typeof square === 'string' && square.length > 0) {
    storefrontLines.push(`**Logo:** ${square}`);
  }

  if (storefrontLines.length > 0) {
    lines.push('', '## Storefront', '', ...storefrontLines);
  }

  return lines.join('\n');
}
