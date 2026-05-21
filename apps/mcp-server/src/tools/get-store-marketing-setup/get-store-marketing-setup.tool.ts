import {
  KomerciaClient,
  toStoreMarketingApis,
} from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type { KomerciaMarketingApis } from '@komercia-mcp/komercia-client';
import type { StoreMarketingApis } from '@komercia-mcp/shared';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export interface StorefrontPublicMarketingClient {
  storefrontPublic: {
    getMarketingApis(storeId: string): Promise<KomerciaMarketingApis | null>;
  };
}

const FIELDS: { key: keyof StoreMarketingApis; label: string }[] = [
  { key: 'google_analytics_id', label: 'Google Analytics' },
  { key: 'gtm_id', label: 'Google Tag Manager' },
  { key: 'facebook_pixel_id', label: 'Facebook Pixel' },
  { key: 'facebook_chat_id', label: 'Facebook Chat' },
  { key: 'facebook_app_id', label: 'Facebook App ID' },
  { key: 'google_merchant_id', label: 'Google Merchant ID' },
  { key: 'mercadolibre_id', label: 'MercadoLibre ID' },
  { key: 'tidio_user_id', label: 'Tidio User ID' },
];

@Injectable()
export class GetStoreMarketingSetupTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'get_store_marketing_setup',
    description:
      'Returns the merchant\'s configured marketing and analytics integration IDs ' +
      '(Google Analytics, GTM, Facebook Pixel, Facebook Chat, Facebook App ID, ' +
      'Google Merchant Center, MercadoLibre, Tidio). ' +
      'Use this before migrating to a new platform so the same tracking pixels and tags ' +
      'can be copied over without losing analytics continuity. ' +
      'Example prompts: "What marketing IDs do I have configured?", ' +
      '"Show me my analytics setup before I migrate", ' +
      '"Do I have a Facebook Pixel?".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedClient: StorefrontPublicMarketingClient | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    _args: unknown,
    merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    try {
      const client = this.injectedClient ?? (await this.buildPublicClient());
      const raw = await client.storefrontPublic.getMarketingApis(
        merchantContext.storeId,
      );
      const apis = toStoreMarketingApis(raw);

      const rows = FIELDS.map(({ key, label }) => {
        const value = apis[key];
        const display = typeof value === 'string' && value.length > 0 ? value : '—';
        return `| ${label} | \`${display}\` |`;
      }).join('\n');

      const lines = [
        '# Marketing & Analytics Setup',
        '',
        '| Integration | ID |',
        '| --- | --- |',
        rows,
        '',
        '_Copy these into your new platform\'s analytics setup so tracking continues post-migration._',
      ];

      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      return {
        content: [
          {
            type: 'text',
            text: `Failed to retrieve marketing setup: ${message}`,
          },
        ],
      };
    }
  }

  private async buildPublicClient(): Promise<StorefrontPublicMarketingClient> {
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
