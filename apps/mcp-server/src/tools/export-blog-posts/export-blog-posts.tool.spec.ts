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

import { ExportBlogPostsTool } from './export-blog-posts.tool.js';
import type { StorefrontPublicBlogClient } from './export-blog-posts.tool.js';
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

function makeClient(posts: unknown[] = []): StorefrontPublicBlogClient {
  return {
    storefrontPublic: {
      listBlogs: vi.fn().mockResolvedValue({
        posts: posts as never,
        count: posts.length,
      }),
    },
  };
}

describe('ExportBlogPostsTool', () => {
  describe('definition', () => {
    it('has the expected name and optional format', () => {
      const tool = new ExportBlogPostsTool(makeRegistry(), null);
      expect(tool.definition.name).toBe('export_blog_posts');
      expect(tool.definition.inputSchema.required ?? []).toHaveLength(0);
    });
  });

  describe('onModuleInit', () => {
    it('registers itself with the ToolRegistry', () => {
      const registry = makeRegistry();
      const tool = new ExportBlogPostsTool(registry, null);
      tool.onModuleInit();
      expect(registry.register).toHaveBeenCalledWith(tool);
    });
  });

  describe('execute — argument validation', () => {
    it('rejects an invalid format', async () => {
      const tool = new ExportBlogPostsTool(makeRegistry(), makeClient());
      const result = await tool.execute({ format: 'xml' }, mockMerchantContext);
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });

    it('rejects a non-positive limit', async () => {
      const tool = new ExportBlogPostsTool(makeRegistry(), makeClient());
      const result = await tool.execute(
        { format: 'json', limit: 0 },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('Invalid arguments');
    });

    it('clamps a too-large limit', async () => {
      const client = makeClient([{ id: 1, titulo: 'A' }]);
      const tool = new ExportBlogPostsTool(makeRegistry(), client);
      await tool.execute({ format: 'json', limit: 999 }, mockMerchantContext);
      expect(client.storefrontPublic.listBlogs).toHaveBeenCalledWith('18173', {
        page: 1,
        limit: 200,
      });
    });
  });

  describe('execute — happy path', () => {
    const posts = [
      {
        id: 1,
        titulo: 'Hello world',
        slug: 'hello-world',
        resumen: 'A summary',
        estado: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 2,
        titulo: 'Second',
        slug: 'second',
      },
    ];

    it('emits markdown with one section per post', async () => {
      const tool = new ExportBlogPostsTool(makeRegistry(), makeClient(posts));
      const result = await tool.execute(
        { format: 'markdown' },
        mockMerchantContext,
      );
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('# Blog Posts');
      expect(text).toContain('## Hello world');
      expect(text).toContain('A summary');
      expect(text).toContain('## Second');
    });

    it('emits JSON array when format=json', async () => {
      const tool = new ExportBlogPostsTool(makeRegistry(), makeClient(posts));
      const result = await tool.execute(
        { format: 'json' },
        mockMerchantContext,
      );
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('```json');
      expect(text).toContain('"slug": "hello-world"');
    });

    it('passes the title filter through', async () => {
      const client = makeClient(posts);
      const tool = new ExportBlogPostsTool(makeRegistry(), client);
      await tool.execute(
        { format: 'json', title: 'hello' },
        mockMerchantContext,
      );
      expect(client.storefrontPublic.listBlogs).toHaveBeenCalledWith('18173', {
        page: 1,
        limit: 50,
        title: 'hello',
      });
    });

    it('returns a friendly message when there are no posts', async () => {
      const tool = new ExportBlogPostsTool(makeRegistry(), makeClient([]));
      const result = await tool.execute(
        { format: 'markdown' },
        mockMerchantContext,
      );
      expect(result.content[0]?.text).toContain('No blog posts');
    });
  });
});
