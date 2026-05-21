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

import {
  LookupKomerciaStoreTool,
  normalizeDomain,
} from './lookup-komercia-store.tool.js';
import type { StorefrontPublicLookupClient } from './lookup-komercia-store.tool.js';
import type { ToolRegistry } from '../../mcp/tool.registry.js';
import type { MerchantContext } from '../../auth/merchant-context.js';
import type { KomerciaTemplateLookup } from '@komercia-mcp/komercia-client';

const mockMerchantContext: MerchantContext = {
  merchantId: 'merchant-123',
  storeId: 'store-456',
  jti: 'jti-789',
};

const mockLookup: KomerciaTemplateLookup = {
  storeId: 18173,
  subdomain: 'altatekmarket',
  templateNumber: 7,
  domain: 'altatekmarket.com',
  isMain: true,
  active: true,
};

function makeRegistry(): ToolRegistry {
  return {
    register: vi.fn(),
    getAll: vi.fn(),
    find: vi.fn(),
  } as unknown as ToolRegistry;
}

function makeClient(
  impl?: Partial<StorefrontPublicLookupClient['storefrontPublic']>,
): StorefrontPublicLookupClient {
  return {
    storefrontPublic: {
      lookupTemplate: vi.fn().mockResolvedValue(mockLookup),
      ...impl,
    },
  };
}

describe('normalizeDomain', () => {
  it('strips scheme', () => {
    expect(normalizeDomain('https://altatekmarket.komercia.co')).toBe(
      'altatekmarket.komercia.co',
    );
  });

  it('strips www.', () => {
    expect(normalizeDomain('www.altatekmarket.com')).toBe('altatekmarket.com');
  });

  it('strips trailing slash and paths', () => {
    expect(normalizeDomain('https://altatekmarket.com/products')).toBe(
      'altatekmarket.com',
    );
  });

  it('keeps bare subdomain', () => {
    expect(normalizeDomain('altatekmarket')).toBe('altatekmarket');
  });

  it('lowercases the host', () => {
    expect(normalizeDomain('HTTPS://AltaTekMarket.COM')).toBe('altatekmarket.com');
  });
});

describe('LookupKomerciaStoreTool', () => {
  describe('definition', () => {
    it('has the expected name and required arg', () => {
      const tool = new LookupKomerciaStoreTool(makeRegistry(), null);
      expect(tool.definition.name).toBe('lookup_komercia_store');
      expect(tool.definition.inputSchema.required).toContain('domain');
    });

    it('has a meaningful description', () => {
      const tool = new LookupKomerciaStoreTool(makeRegistry(), null);
      expect((tool.definition.description ?? '').length).toBeGreaterThan(40);
    });
  });

  describe('onModuleInit', () => {
    it('registers itself with the ToolRegistry', () => {
      const registry = makeRegistry();
      const tool = new LookupKomerciaStoreTool(registry, null);
      tool.onModuleInit();
      expect(registry.register).toHaveBeenCalledWith(tool);
    });
  });

  describe('execute — argument validation', () => {
    it('rejects missing domain', async () => {
      const tool = new LookupKomerciaStoreTool(makeRegistry(), makeClient());
      const result = await tool.execute({}, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });

    it('rejects non-string domain', async () => {
      const tool = new LookupKomerciaStoreTool(makeRegistry(), makeClient());
      const result = await tool.execute({ domain: 42 }, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });

    it('rejects empty-string domain', async () => {
      const tool = new LookupKomerciaStoreTool(makeRegistry(), makeClient());
      const result = await tool.execute({ domain: '   ' }, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });
  });

  describe('execute — happy path', () => {
    it('returns formatted lookup info and passes normalized criteria', async () => {
      const client = makeClient();
      const tool = new LookupKomerciaStoreTool(makeRegistry(), client);

      const result = await tool.execute(
        { domain: 'https://AltaTekMarket.com/path' },
        mockMerchantContext,
      );

      expect(client.storefrontPublic.lookupTemplate).toHaveBeenCalledWith(
        'altatekmarket.com',
      );
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('18173');
      expect(text).toContain('altatekmarket');
      expect(text).toContain('altatekmarket.com');
    });

    it('returns a friendly message when no store matches', async () => {
      const client = makeClient({
        lookupTemplate: vi.fn().mockResolvedValue(null),
      });
      const tool = new LookupKomerciaStoreTool(makeRegistry(), client);

      const result = await tool.execute(
        { domain: 'does-not-exist' },
        mockMerchantContext,
      );

      expect(result.content[0]?.text).toContain('No Komercia store matches');
    });

    it('treats a thrown lookup as "no match" — Komercia returns HTTP 500 for unknown criteria', async () => {
      const client = makeClient({
        lookupTemplate: vi.fn().mockRejectedValue(new Error('HTTP 500 from /api/v1/templates/...')),
      });
      const tool = new LookupKomerciaStoreTool(makeRegistry(), client);

      const result = await tool.execute(
        { domain: 'altatekmarket' },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('No Komercia store matches');
      expect(result.content[0]?.text).not.toContain('HTTP 500');
    });
  });
});
