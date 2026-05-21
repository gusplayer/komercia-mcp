import { KomerciaClient, toStoreTemplateLookup } from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type { KomerciaTemplateLookup } from '@komercia-mcp/komercia-client';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export interface StorefrontPublicLookupClient {
  storefrontPublic: {
    lookupTemplate(criteria: string): Promise<KomerciaTemplateLookup | null>;
  };
}

interface LookupArgs {
  domain: string;
}

function isLookupArgs(val: unknown): val is LookupArgs {
  if (typeof val !== 'object' || val === null) return false;
  const obj = val as Record<string, unknown>;
  return typeof obj['domain'] === 'string' && obj['domain'].trim().length > 0;
}

/**
 * Normalize a free-form domain/URL to a value suitable for the Komercia
 * `criteria` query — strip scheme, `www.`, trailing slash, path/search/hash.
 *
 * Examples:
 *   "altatekmarket"                            -> "altatekmarket"
 *   "altatekmarket.com"                        -> "altatekmarket.com"
 *   "https://altatekmarket.komercia.co/path"   -> "altatekmarket.komercia.co"
 *   "www.altatekmarket.com/"                   -> "altatekmarket.com"
 */
export function normalizeDomain(input: string): string {
  let value = input.trim();
  // Strip scheme
  value = value.replace(/^[a-zA-Z]+:\/\//, '');
  // Strip leading www.
  value = value.replace(/^www\./i, '');
  // Strip path/query/hash — keep host only
  const slashIdx = value.indexOf('/');
  if (slashIdx !== -1) value = value.slice(0, slashIdx);
  const qIdx = value.indexOf('?');
  if (qIdx !== -1) value = value.slice(0, qIdx);
  const hIdx = value.indexOf('#');
  if (hIdx !== -1) value = value.slice(0, hIdx);
  return value.toLowerCase();
}

@Injectable()
export class LookupKomerciaStoreTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'lookup_komercia_store',
    description:
      'Resolve a Komercia subdomain or custom storefront domain to its underlying store record. ' +
      'Accepts inputs like "altatekmarket", "altatekmarket.com", or "https://altatekmarket.komercia.co". ' +
      'Returns the storeId, subdomain, custom domain, template number, and active/main flags. ' +
      'Use this tool when you only know the public URL of a store and need to discover its identifiers, ' +
      'or to confirm a domain belongs to a Komercia merchant. ' +
      'Example prompts: "Look up the store at altatekmarket.com", ' +
      '"Which Komercia store owns mystore.co?", ' +
      '"Resolve the subdomain altatekmarket".',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          description:
            'A subdomain, custom domain, or full storefront URL. ' +
            'The tool strips scheme/www/paths automatically.',
        },
      },
      required: ['domain'],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedClient: StorefrontPublicLookupClient | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    args: unknown,
    _merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    // The lookup endpoint is public; merchantContext is unused but kept on the
    // ITool signature.
    void _merchantContext;

    if (!isLookupArgs(args)) {
      return {
        content: [
          {
            type: 'text',
            text: 'Invalid arguments: "domain" is required and must be a non-empty string.',
          },
        ],
      };
    }

    const criteria = normalizeDomain(args.domain);

    try {
      const client = this.injectedClient ?? (await this.buildPublicClient());
      // Komercia's templates lookup returns HTTP 500 (not null) when the
      // criteria doesn't match any store, so we treat ANY throw from it as
      // "not found" instead of leaking the upstream HTTP code.
      let raw;
      try {
        raw = await client.storefrontPublic.lookupTemplate(criteria);
      } catch {
        raw = null;
      }

      if (raw === null) {
        return {
          content: [
            {
              type: 'text',
              text:
                `No Komercia store matches "${criteria}". ` +
                'Double-check the spelling, or pass the full storefront URL.',
            },
          ],
        };
      }

      const lookup = toStoreTemplateLookup(raw);
      const lines = [
        '# Komercia Store Lookup',
        '',
        `**Query:** \`${criteria}\``,
        '',
        `**Store ID:** ${lookup.store_id}`,
        `**Subdomain:** ${lookup.subdomain !== '' ? lookup.subdomain : '—'}`,
        `**Custom Domain:** ${lookup.custom_domain ?? '—'}`,
        `**Template Number:** ${lookup.template_number !== null ? String(lookup.template_number) : '—'}`,
        `**Active:** ${lookup.active ? 'Yes' : 'No'}`,
        `**Primary Storefront:** ${lookup.is_main ? 'Yes' : 'No'}`,
      ];
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred';
      return {
        content: [
          {
            type: 'text',
            text: `Failed to look up Komercia store: ${message}`,
          },
        ],
      };
    }
  }

  private async buildPublicClient(): Promise<StorefrontPublicLookupClient> {
    // The public endpoint only needs the publicRoutes key; merchant tokens
    // are not used by the storefront-public resource.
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
