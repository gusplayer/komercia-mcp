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

import { ExportStoreSnapshotTool } from './export-store-snapshot.tool.js';
import type { StorefrontPublicSnapshotClient } from './export-store-snapshot.tool.js';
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

function makeClient(
  overrides: Partial<StorefrontPublicSnapshotClient['storefrontPublic']> = {},
): StorefrontPublicSnapshotClient {
  return {
    storefrontPublic: {
      lookupTemplate: vi.fn().mockResolvedValue({
        storeId: 18173,
        subdomain: 'altatekmarket',
        templateNumber: 7,
        domain: null,
        isMain: true,
        active: true,
      }),
      getLogos: vi.fn().mockResolvedValue({ logo: 'https://cdn.test/logo.png' }),
      getProductsCategories: vi
        .fn()
        .mockResolvedValue([{ id: 1, nombreCategoriaProducto: 'Tech', orden: 1 }]),
      getProductsSubcategories: vi
        .fn()
        .mockResolvedValue([{ id: 11, nombreSubcategoria: 'Phones', categoria: 1 }]),
      getGeolocations: vi
        .fn()
        .mockResolvedValue([{ id: 1, nombreSede: 'Main HQ', direccion: '123 St' }]),
      getPolicies: vi.fn().mockResolvedValue({
        envios: 'Ships in 3 days',
        pagos: null,
        devoluciones: null,
        garantia: null,
        privacidad: null,
      }),
      getEntities: vi.fn().mockResolvedValue([{ id: 1, nombre: 'Acme SAS' }]),
      getWhatsappCheckout: vi
        .fn()
        .mockResolvedValue({ numero: '+57 300 000', habilitado: true }),
      getDiscounts: vi
        .fn()
        .mockResolvedValue([{ id: 1, nombre: '10off', tipo: 1, estado: 1 }]),
      getMarketingApis: vi
        .fn()
        .mockResolvedValue({ analytics: 'G-1', tag_manager: 'GTM-2' }),
      listBlogs: vi
        .fn()
        .mockResolvedValue({ posts: [{ id: 1, titulo: 'Hello' }], count: 1 }),
      ...overrides,
    },
  };
}

describe('ExportStoreSnapshotTool', () => {
  describe('definition', () => {
    it('has the expected name', () => {
      const tool = new ExportStoreSnapshotTool(makeRegistry(), null);
      expect(tool.definition.name).toBe('export_store_snapshot');
    });

    it('takes no required args', () => {
      const tool = new ExportStoreSnapshotTool(makeRegistry(), null);
      expect(tool.definition.inputSchema.required ?? []).toHaveLength(0);
    });
  });

  describe('onModuleInit', () => {
    it('registers itself with the ToolRegistry', () => {
      const registry = makeRegistry();
      const tool = new ExportStoreSnapshotTool(registry, null);
      tool.onModuleInit();
      expect(registry.register).toHaveBeenCalledWith(tool);
    });
  });

  describe('execute — happy path', () => {
    it('returns a JSON snapshot with all sections', async () => {
      const client = makeClient();
      const tool = new ExportStoreSnapshotTool(makeRegistry(), client);

      const result = await tool.execute({}, mockMerchantContext);
      const text = result.content[0]?.text ?? '';

      // The JSON body is inside a code block
      expect(text).toContain('# Storefront Snapshot');
      expect(text).toContain('"store_id": "18173"');
      expect(text).toContain('"captured_at"');
      expect(text).toContain('"branding"');
      expect(text).toContain('"catalog"');
      expect(text).toContain('"locations"');
      expect(text).toContain('"policies"');
      expect(text).toContain('"legal_entities"');
      expect(text).toContain('"checkout"');
      expect(text).toContain('"marketing"');
      expect(text).toContain('"content"');
    });

    it('calls every storefront-public method exactly once', async () => {
      const client = makeClient();
      const tool = new ExportStoreSnapshotTool(makeRegistry(), client);
      await tool.execute({}, mockMerchantContext);

      const sp = client.storefrontPublic;
      expect(sp.lookupTemplate).toHaveBeenCalledTimes(1);
      expect(sp.getLogos).toHaveBeenCalledWith('18173');
      expect(sp.getProductsCategories).toHaveBeenCalledTimes(1);
      expect(sp.getProductsSubcategories).toHaveBeenCalledTimes(1);
      expect(sp.getGeolocations).toHaveBeenCalledTimes(1);
      expect(sp.getPolicies).toHaveBeenCalledTimes(1);
      expect(sp.getEntities).toHaveBeenCalledTimes(1);
      expect(sp.getWhatsappCheckout).toHaveBeenCalledTimes(1);
      expect(sp.getDiscounts).toHaveBeenCalledTimes(1);
      expect(sp.getMarketingApis).toHaveBeenCalledTimes(1);
      expect(sp.listBlogs).toHaveBeenCalledWith('18173', { limit: 100 });
    });

    it('records errors instead of failing when a section rejects', async () => {
      const client = makeClient({
        getPolicies: vi.fn().mockRejectedValue(new Error('boom-policies')),
      });
      const tool = new ExportStoreSnapshotTool(makeRegistry(), client);

      const result = await tool.execute({}, mockMerchantContext);
      const text = result.content[0]?.text ?? '';

      expect(text).toContain('"policies": null');
      expect(text).toContain('"errors"');
      expect(text).toContain('boom-policies');
    });

    it('truncates blog posts and flags it', async () => {
      const manyPosts = Array.from({ length: 75 }, (_, i) => ({
        id: i + 1,
        titulo: `Post ${String(i + 1)}`,
      }));
      const client = makeClient({
        listBlogs: vi.fn().mockResolvedValue({ posts: manyPosts, count: 75 }),
      });
      const tool = new ExportStoreSnapshotTool(makeRegistry(), client);

      const result = await tool.execute({}, mockMerchantContext);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('"_truncated": true');
    });
  });
});
