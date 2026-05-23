import { fetchImageAsDataUri } from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';

import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

interface EmbedArgs {
  url: string;
}

function isEmbedArgs(val: unknown): val is EmbedArgs {
  if (typeof val !== 'object' || val === null) return false;
  const obj = val as Record<string, unknown>;
  return typeof obj['url'] === 'string' && obj['url'].trim().length > 0;
}

// Roughly how many base64 chars equal how many KB. Used only for the size
// note in the response so the model knows what it just received.
function approxKb(dataUri: string): number {
  return Math.round((dataUri.length * 0.75) / 1024);
}

export type FetchImageFn = (
  url: string,
  opts?: { timeoutMs?: number },
) => Promise<string | null>;

@Injectable()
export class EmbedImageAsDataUriTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'embed_image_as_data_uri',
    description:
      'Fetches ONE image URL server-side and returns it as a base64 data URI ' +
      '(data:image/...;base64,...). Use this when you need to embed a specific ' +
      'image (logo, banner, hero) into an HTML artifact whose Content Security ' +
      'Policy blocks external image hosts (Claude.ai artifacts, ChatGPT canvas, ' +
      'embeddable previews). Bulk product image embedding is already covered by ' +
      'export_products({embed_images:true}) and browse_komercia_store_products' +
      '({embed_images:true}) — use this tool for one-off URLs they do not cover ' +
      '(e.g. logos from /stores/logos, banners from /stores/info). ' +
      'Example prompts: "Embed this logo: https://api2.komercia.co/logos/8489.jpg", ' +
      '"Convert this Cloudinary URL to a data URI for the hero".',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description:
            'The image URL to fetch and encode. Must be publicly reachable. ' +
            'Returns null on any fetch / encoding error so the caller can fall ' +
            'back to a placeholder.',
        },
      },
      required: ['url'],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    @Optional()
    private readonly injectedFetch: FetchImageFn | null = null,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    args: unknown,
    _merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    void _merchantContext;

    if (!isEmbedArgs(args)) {
      return {
        content: [
          {
            type: 'text',
            text: 'Invalid arguments: "url" is required and must be a non-empty string.',
          },
        ],
      };
    }

    const fetcher = this.injectedFetch ?? fetchImageAsDataUri;

    try {
      const dataUri = await fetcher(args.url, { timeoutMs: 8000 });
      if (dataUri === null) {
        return {
          content: [
            {
              type: 'text',
              text:
                `Could not fetch the image at \`${args.url}\` ` +
                `(timeout, 4xx/5xx response, or non-image content). Use the original URL ` +
                `as-is and add a graceful onerror fallback in your HTML.`,
            },
          ],
        };
      }

      const kb = approxKb(dataUri);
      // Preview the URI shape but don't dump the whole base64 blob into the
      // human-readable section — the model still gets the full string below.
      const preview = `${dataUri.slice(0, 64)}...`;

      return {
        content: [
          {
            type: 'text',
            text: [
              `**Image embedded — ${String(kb)} KB**`,
              '',
              `Source: \`${args.url}\``,
              `Encoded size: ${String(kb)} KB (~${String(dataUri.length)} chars)`,
              `Preview: \`${preview}\``,
              '',
              'Use the data URI below directly in `<img src="...">` — works inside CSP-restricted',
              'artifact iframes that block external image hosts.',
              '',
              '```',
              dataUri,
              '```',
            ].join('\n'),
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred';
      return {
        content: [
          {
            type: 'text',
            text: `Unable to embed image: ${message}`,
          },
        ],
      };
    }
  }
}
