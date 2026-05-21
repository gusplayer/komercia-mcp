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
  BrowseKomerciaStoreProductsTool,
} from './browse-komercia-store-products.tool.js';
import type { BrowseStorefrontClient } from './browse-komercia-store-products.tool.js';
import type { ToolRegistry } from '../../mcp/tool.registry.js';
import type { MerchantContext } from '../../auth/merchant-context.js';
import type {
  KomerciaPublicProductsResponse,
  KomerciaTemplateLookup,
} from '@komercia-mcp/komercia-client';

const mockMerchantContext: MerchantContext = {
  merchantId: 'merchant-123',
  storeId: 'store-456',
  jti: 'jti-789',
};

const mockLookup: KomerciaTemplateLookup = {
  storeId: 18173,
  subdomain: 'altatekmarket',
  domain: 'https://www.altatekmarket.com',
  templateNumber: 15,
  isMain: false,
  active: true,
};

const mockProducts: KomerciaPublicProductsResponse = {
  publicProductList: [
    {
      id: 1,
      nombre: 'MacBook Pro M1',
      slug: 'macbook-pro-m1',
      precio: 4500000,
      stock: 5,
      foto_cloudinary: 'https://cdn.test/mac1.jpg',
      sku: 'MBP-001',
    },
    {
      id: 2,
      nombre: 'iPhone 13',
      slug: 'iphone-13',
      precio: 3200000,
      stock: 10,
      foto_cloudinary: 'https://cdn.test/iphone.jpg',
    },
  ],
  page: 1,
  limit: 20,
  count: 2,
  priceLimit: 4500000,
  priceMinimum: 3200000,
};

function makeRegistry(): ToolRegistry {
  return {
    register: vi.fn(),
    getAll: vi.fn(),
    find: vi.fn(),
  } as unknown as ToolRegistry;
}

function makeClient(impl?: Partial<BrowseStorefrontClient['storefrontPublic']>): BrowseStorefrontClient {
  return {
    storefrontPublic: {
      lookupTemplate: impl?.lookupTemplate ?? vi.fn().mockResolvedValue(mockLookup),
      listPublicProducts: impl?.listPublicProducts ?? vi.fn().mockResolvedValue(mockProducts),
    },
  };
}

describe('BrowseKomerciaStoreProductsTool', () => {
  describe('argument validation', () => {
    it('rejects missing target', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(makeRegistry(), makeClient());
      const result = await tool.execute({}, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Invalid arguments');
      expect(result.content[0]?.text).toContain('target');
    });

    it('rejects non-string target', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(makeRegistry(), makeClient());
      const result = await tool.execute({ target: 18173 }, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });

    it('rejects invalid sort value', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(makeRegistry(), makeClient());
      const result = await tool.execute(
        { target: 'altatekmarket', sort: 'random' },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });

    it('rejects negative min_price', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(makeRegistry(), makeClient());
      const result = await tool.execute(
        { target: 'altatekmarket', min_price: -10 },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });
  });

  describe('numeric storeId path', () => {
    it('skips domain lookup when target is a numeric storeId', async () => {
      const lookupSpy = vi.fn();
      const listSpy = vi.fn().mockResolvedValue(mockProducts);
      const tool = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({ lookupTemplate: lookupSpy, listPublicProducts: listSpy }),
      );
      const result = await tool.execute({ target: '18173' }, mockMerchantContext);
      expect(lookupSpy).not.toHaveBeenCalled();
      expect(listSpy).toHaveBeenCalledWith('18173', expect.objectContaining({ page: 1, limit: 20 }));
      expect(result.content[0]?.text).toContain('store 18173');
      expect(result.content[0]?.text).toContain('MacBook Pro M1');
    });
  });

  describe('domain resolution path', () => {
    it('resolves subdomain to storeId via lookup', async () => {
      const lookupSpy = vi.fn().mockResolvedValue(mockLookup);
      const listSpy = vi.fn().mockResolvedValue(mockProducts);
      const tool = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({ lookupTemplate: lookupSpy, listPublicProducts: listSpy }),
      );
      const result = await tool.execute({ target: 'altatekmarket.com' }, mockMerchantContext);
      expect(lookupSpy).toHaveBeenCalledWith('altatekmarket.com');
      expect(listSpy).toHaveBeenCalledWith('18173', expect.any(Object));
      expect(result.content[0]?.text).toContain('altatekmarket.com');
      expect(result.content[0]?.text).toContain('store 18173');
    });

    it('strips scheme and www before lookup', async () => {
      const lookupSpy = vi.fn().mockResolvedValue(mockLookup);
      const tool = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({ lookupTemplate: lookupSpy }),
      );
      await tool.execute(
        { target: 'https://www.altatekmarket.com/cualquier-path' },
        mockMerchantContext,
      );
      expect(lookupSpy).toHaveBeenCalledWith('altatekmarket.com');
    });

    it('returns friendly message when domain does not resolve', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({ lookupTemplate: vi.fn().mockResolvedValue(null) }),
      );
      const result = await tool.execute(
        { target: 'no-such-store.com' },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('No Komercia store matches');
    });
  });

  describe('result rendering', () => {
    it('renders 0 products as empty-state message', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({
          listPublicProducts: vi.fn().mockResolvedValue({
            publicProductList: [],
            page: 1,
            limit: 20,
            count: 0,
            priceLimit: null,
            priceMinimum: null,
          }),
        }),
      );
      const result = await tool.execute(
        { target: '18173' },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('No published products');
    });

    it('surfaces pagination metadata + price range', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(makeRegistry(), makeClient());
      const result = await tool.execute({ target: '18173', page: 2, limit: 10 }, mockMerchantContext);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('Page:');
      expect(text).toContain('Total products:');
      expect(text).toContain('price range');
    });

    it('maps sort=price_asc to params.price=asc', async () => {
      const listSpy = vi.fn().mockResolvedValue(mockProducts);
      const tool = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({ listPublicProducts: listSpy }),
      );
      await tool.execute({ target: '18173', sort: 'price_asc' }, mockMerchantContext);
      expect(listSpy).toHaveBeenCalledWith(
        '18173',
        expect.objectContaining({ price: 'asc' }),
      );
    });

    it('caps limit at 50', async () => {
      const tool = new BrowseKomerciaStoreProductsTool(makeRegistry(), makeClient());
      // limit=100 should be capped at 50 internally; arg validation requires limit ≥ 1 but doesn't reject 100
      const listSpy = vi.fn().mockResolvedValue(mockProducts);
      const t2 = new BrowseKomerciaStoreProductsTool(
        makeRegistry(),
        makeClient({ listPublicProducts: listSpy }),
      );
      await t2.execute({ target: '18173', limit: 100 }, mockMerchantContext);
      expect(listSpy).toHaveBeenCalledWith('18173', expect.objectContaining({ limit: 50 }));
      void tool;
    });
  });
});
