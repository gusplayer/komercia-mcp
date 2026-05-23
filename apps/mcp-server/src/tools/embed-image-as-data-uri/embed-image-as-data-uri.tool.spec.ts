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

import { EmbedImageAsDataUriTool } from './embed-image-as-data-uri.tool.js';
import type { FetchImageFn } from './embed-image-as-data-uri.tool.js';
import type { ToolRegistry } from '../../mcp/tool.registry.js';
import type { MerchantContext } from '../../auth/merchant-context.js';

const mockCtx: MerchantContext = {
  merchantId: 'm1',
  storeId: 's1',
  jti: 'j1',
};

function makeRegistry(): ToolRegistry {
  return {
    register: vi.fn(),
    getAll: vi.fn(),
    find: vi.fn(),
  } as unknown as ToolRegistry;
}

describe('EmbedImageAsDataUriTool', () => {
  it('rejects missing url', async () => {
    const tool = new EmbedImageAsDataUriTool(makeRegistry(), vi.fn());
    const r = await tool.execute({}, mockCtx);
    expect(r.content[0]?.text).toContain('Invalid arguments');
  });

  it('rejects empty url', async () => {
    const tool = new EmbedImageAsDataUriTool(makeRegistry(), vi.fn());
    const r = await tool.execute({ url: '   ' }, mockCtx);
    expect(r.content[0]?.text).toContain('Invalid arguments');
  });

  it('returns the data URI on successful fetch', async () => {
    const fakeUri = `data:image/jpeg;base64,${'A'.repeat(2000)}`;
    const fetcher: FetchImageFn = vi.fn().mockResolvedValue(fakeUri);
    const tool = new EmbedImageAsDataUriTool(makeRegistry(), fetcher);
    const r = await tool.execute({ url: 'https://example.com/logo.jpg' }, mockCtx);
    expect(r.content[0]?.text).toContain('Image embedded');
    expect(r.content[0]?.text).toContain(fakeUri);
  });

  it('surfaces a fallback message when fetch returns null', async () => {
    const fetcher: FetchImageFn = vi.fn().mockResolvedValue(null);
    const tool = new EmbedImageAsDataUriTool(makeRegistry(), fetcher);
    const r = await tool.execute({ url: 'https://example.com/missing.png' }, mockCtx);
    expect(r.content[0]?.text).toContain('Could not fetch');
    expect(r.content[0]?.text).toContain('onerror fallback');
  });

  it('catches thrown errors and reports them gracefully', async () => {
    const fetcher: FetchImageFn = vi.fn().mockRejectedValue(new Error('boom'));
    const tool = new EmbedImageAsDataUriTool(makeRegistry(), fetcher);
    const r = await tool.execute({ url: 'https://example.com/error.png' }, mockCtx);
    expect(r.content[0]?.text).toContain('Unable to embed image');
    expect(r.content[0]?.text).toContain('boom');
  });
});
