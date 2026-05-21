import { describe, it, expect, vi } from 'vitest';

vi.mock('../../config/env.js', () => ({
  config: {
    nodeUrl: 'https://node.test',
    laravelUrl: 'https://laravel.test',
    editorUrl: 'https://editor.test',
    nodePublicKey: 'test-public-key',
    laravelClientId: '2',
    laravelClientSecret: 'test-secret',
    jwtSecret: 'test-jwt-secret-at-least-32-chars-long',
    komerciaSessionEncryptionKey: 'a'.repeat(64),
    databaseUrl: 'postgresql://test:test@localhost/test',
  },
}));

import { GetStoreMarketingSetupTool } from './get-store-marketing-setup.tool.js';
import type { StorefrontPublicMarketingClient } from './get-store-marketing-setup.tool.js';
import type { ToolRegistry } from '../../mcp/tool.registry.js';
import type { MerchantContext } from '../../auth/merchant-context.js';

const mockMerchantContext: MerchantContext = {
  merchantId: 'merchant-123',
  storeId: '18173',
  jti: 'jti-789',
};

function makeRegistry(): ToolRegistry {
  return {
    register: vi.fn(),
    getAll: vi.fn(),
    find: vi.fn(),
  } as unknown as ToolRegistry;
}

describe('GetStoreMarketingSetupTool', () => {
  describe('definition', () => {
    it('has the expected name and no required args', () => {
      const tool = new GetStoreMarketingSetupTool(makeRegistry(), null);
      expect(tool.definition.name).toBe('get_store_marketing_setup');
      expect(tool.definition.inputSchema.required ?? []).toHaveLength(0);
    });

    it('has a description', () => {
      const tool = new GetStoreMarketingSetupTool(makeRegistry(), null);
      expect((tool.definition.description ?? '').length).toBeGreaterThan(40);
    });
  });

  describe('onModuleInit', () => {
    it('registers itself with the ToolRegistry', () => {
      const registry = makeRegistry();
      const tool = new GetStoreMarketingSetupTool(registry, null);
      tool.onModuleInit();
      expect(registry.register).toHaveBeenCalledWith(tool);
    });
  });

  describe('execute', () => {
    it('renders a markdown table with all configured IDs', async () => {
      const client: StorefrontPublicMarketingClient = {
        storefrontPublic: {
          getMarketingApis: vi.fn().mockResolvedValue({
            analytics: 'G-123',
            tag_manager: 'GTM-456',
            pixel_facebook: 'FBP-789',
          }),
        },
      };
      const tool = new GetStoreMarketingSetupTool(makeRegistry(), client);
      const result = await tool.execute({}, mockMerchantContext);
      const text = result.content[0]?.text ?? '';

      expect(text).toContain('Google Analytics');
      expect(text).toContain('G-123');
      expect(text).toContain('Google Tag Manager');
      expect(text).toContain('GTM-456');
      expect(text).toContain('Facebook Pixel');
      expect(text).toContain('FBP-789');
      // Unconfigured IDs are shown as em-dashes
      expect(text).toContain('Tidio User ID');
      expect(text).toContain('—');
    });

    it('shows all em-dashes when nothing is configured', async () => {
      const client: StorefrontPublicMarketingClient = {
        storefrontPublic: {
          getMarketingApis: vi.fn().mockResolvedValue(null),
        },
      };
      const tool = new GetStoreMarketingSetupTool(makeRegistry(), client);
      const result = await tool.execute({}, mockMerchantContext);
      const text = result.content[0]?.text ?? '';
      // 8 fields = 8 em-dashes (each within its own row)
      const dashCount = (text.match(/—/g) ?? []).length;
      expect(dashCount).toBeGreaterThanOrEqual(8);
    });

    it('returns error text when the upstream throws', async () => {
      const client: StorefrontPublicMarketingClient = {
        storefrontPublic: {
          getMarketingApis: vi.fn().mockRejectedValue(new Error('upstream')),
        },
      };
      const tool = new GetStoreMarketingSetupTool(makeRegistry(), client);
      const result = await tool.execute({}, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Failed to retrieve marketing setup');
    });
  });
});
