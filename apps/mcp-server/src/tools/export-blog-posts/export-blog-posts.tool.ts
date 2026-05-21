import { KomerciaClient, toBlogPost } from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type { BlogListParams, BlogListResult } from '@komercia-mcp/komercia-client';
import type { BlogPost } from '@komercia-mcp/shared';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export interface StorefrontPublicBlogClient {
  storefrontPublic: {
    listBlogs(storeId: string, params?: BlogListParams): Promise<BlogListResult>;
  };
}

interface ExportBlogArgs {
  format: 'json' | 'markdown';
  limit?: number;
  title?: string;
}

function parseArgs(val: unknown):
  | { ok: true; args: ExportBlogArgs }
  | { ok: false; error: string } {
  if (typeof val !== 'object' || val === null) {
    return { ok: false, error: 'Arguments must be an object.' };
  }
  const obj = val as Record<string, unknown>;
  const rawFormat = obj['format'] ?? 'markdown';
  if (rawFormat !== 'json' && rawFormat !== 'markdown') {
    return { ok: false, error: '"format" must be "json" or "markdown".' };
  }
  const out: ExportBlogArgs = { format: rawFormat };

  if (obj['limit'] !== undefined) {
    const n = obj['limit'];
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) {
      return { ok: false, error: '"limit" must be a positive number.' };
    }
    out.limit = Math.min(Math.floor(n), MAX_LIMIT);
  }

  if (obj['title'] !== undefined) {
    if (typeof obj['title'] !== 'string') {
      return { ok: false, error: '"title" must be a string.' };
    }
    if (obj['title'].length > 0) out.title = obj['title'];
  }

  return { ok: true, args: out };
}

function postsToMarkdown(posts: BlogPost[]): string {
  return posts
    .map((p) => {
      const published =
        p.published_at !== null ? `\n_${p.published_at}_` : '';
      const excerpt = p.excerpt !== null && p.excerpt.length > 0 ? `\n\n${p.excerpt}` : '';
      const link = `\n\n[Read more](/blog/${p.slug})`;
      return `## ${p.title || p.slug || p.id}${published}${excerpt}${link}`;
    })
    .join('\n\n---\n\n');
}

@Injectable()
export class ExportBlogPostsTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'export_blog_posts',
    description:
      "Exports blog posts from the merchant's Komercia storefront. " +
      'Returns them as Markdown for human reading or JSON for migration into another CMS. ' +
      'Supports an optional title substring filter and a limit (default 50, max 200). ' +
      'Useful when migrating blog content to WordPress, Ghost, or another platform. ' +
      'Example prompts: "Export my blog posts as Markdown", ' +
      '"Give me the 20 most recent posts in JSON", ' +
      '"Export posts whose title contains \\"launch\\"".',
    inputSchema: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          enum: ['json', 'markdown'],
          description: 'Output format. Defaults to "markdown".',
        },
        limit: {
          type: 'number',
          description: 'Max number of posts to return (default 50, max 200).',
        },
        title: {
          type: 'string',
          description: 'Optional substring filter applied to post titles.',
        },
      },
      required: [],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedClient: StorefrontPublicBlogClient | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    args: unknown,
    merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    const parsed = parseArgs(args);
    if (!parsed.ok) {
      return { content: [{ type: 'text', text: `Invalid arguments: ${parsed.error}` }] };
    }

    const { format } = parsed.args;
    const limit = parsed.args.limit ?? DEFAULT_LIMIT;
    const params: BlogListParams = { page: 1, limit };
    if (parsed.args.title !== undefined) params.title = parsed.args.title;

    try {
      const client = this.injectedClient ?? (await this.buildPublicClient());
      const result = await client.storefrontPublic.listBlogs(
        merchantContext.storeId,
        params,
      );
      const posts: BlogPost[] = result.posts.map(toBlogPost);

      if (posts.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'No blog posts found for this store.',
            },
          ],
        };
      }

      if (format === 'json') {
        return {
          content: [
            {
              type: 'text',
              text:
                `**Blog Posts (JSON) — ${String(posts.length)} of ${String(result.count)}**\n\n` +
                '```json\n' +
                JSON.stringify(posts, null, 2) +
                '\n```',
            },
          ],
        };
      }

      // markdown
      return {
        content: [
          {
            type: 'text',
            text:
              `# Blog Posts — ${String(posts.length)} of ${String(result.count)}\n\n` +
              postsToMarkdown(posts),
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      return {
        content: [
          { type: 'text', text: `Failed to export blog posts: ${message}` },
        ],
      };
    }
  }

  private async buildPublicClient(): Promise<StorefrontPublicBlogClient> {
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
