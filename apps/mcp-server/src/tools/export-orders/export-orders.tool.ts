import { KomerciaClient, toOrder } from '@komercia-mcp/komercia-client';
import { Injectable, OnModuleInit } from '@nestjs/common';


import { KomerciaSessionService } from '../../auth/komercia-session.service.js';
import { NodeTokenRefresher } from '../../auth/node-token-refresher.service.js';
import { config } from '../../config/env.js';
import { ToolRegistry } from '../../mcp/tool.registry.js';

import type { MerchantContext } from '../../auth/merchant-context.js';
import type { ITool, CallToolResult } from '../../mcp/tool.interface.js';
import type { KomerciaOrder } from '@komercia-mcp/komercia-client';
import type { Order } from '@komercia-mcp/shared';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const DISPLAY_LIMIT = 100;

function escapeCsv(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function pickCustomerEmail(k: KomerciaOrder): string {
  const usuario = k['usuario'];
  if (usuario !== null && typeof usuario === 'object') {
    const email = (usuario as Record<string, unknown>)['email'];
    if (typeof email === 'string') return email;
  }
  return '';
}

function pickCustomerName(k: KomerciaOrder): string {
  const usuario = k['usuario'];
  if (usuario !== null && typeof usuario === 'object') {
    const u = usuario as Record<string, unknown>;
    const nombre = typeof u['nombre'] === 'string' ? u['nombre'] : '';
    const apellido = typeof u['apellido'] === 'string' ? ` ${u['apellido']}` : '';
    return `${nombre}${apellido}`.trim();
  }
  return '';
}

function pickStr(k: KomerciaOrder, key: string): string {
  const v = k[key];
  return typeof v === 'string' ? v : '';
}

function ordersToCsv(rawOrders: KomerciaOrder[], adapted: Order[]): string {
  const header = [
    'id', 'fecha', 'created_at', 'cliente', 'email', 'total', 'currency',
    'metodo_pago', 'estado', 'estado_entrega', 'cupon', 'canal', 'tienda',
  ].join(',');
  const rows = adapted.map((o, i) => {
    const raw = rawOrders[i] ?? {} as KomerciaOrder;
    return [
      escapeCsv(o.id),
      escapeCsv(pickStr(raw, 'fecha')),
      escapeCsv(o.created_at),
      escapeCsv(pickCustomerName(raw)),
      escapeCsv(pickCustomerEmail(raw)),
      escapeCsv(o.total),
      escapeCsv(o.currency),
      escapeCsv(pickStr(raw, 'metodo_pago')),
      escapeCsv(o.status),
      escapeCsv(typeof raw['estado_entrega'] === 'number' || typeof raw['estado_entrega'] === 'string'
        ? String(raw['estado_entrega']) : ''),
      escapeCsv(pickStr(raw, 'cupon')),
      escapeCsv(typeof raw['canal'] === 'number' || typeof raw['canal'] === 'string'
        ? String(raw['canal']) : ''),
      escapeCsv(typeof raw['tienda'] === 'number' || typeof raw['tienda'] === 'string'
        ? String(raw['tienda']) : ''),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

interface ExportOrdersArgs {
  currency?: string;
}

function isExportOrdersArgs(val: unknown): val is ExportOrdersArgs {
  if (val === null || val === undefined) return true;
  if (typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  if (obj['currency'] !== undefined && typeof obj['currency'] !== 'string') return false;
  return true;
}

@Injectable()
export class ExportOrdersTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'export_orders',
    description:
      'Exports the complete order history from the merchant\'s Komercia store as CSV. ' +
      'Returns all orders with customer info, totals, payment method, coupon, and delivery status. ' +
      'Useful for accounting, CRM imports, or migrating to another platform. ' +
      'Example prompts: "Export all my orders", ' +
      '"Give me a CSV of my sales history", ' +
      '"Download my order data".',
    inputSchema: {
      type: 'object',
      properties: {
        currency: {
          type: 'string',
          description: 'Optional. Currency code for totals (e.g. COP, USD). Defaults to COP.',
        },
      },
      required: [],
    },
  };

  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly sessionService: KomerciaSessionService,
    private readonly nodeTokenRefresher: NodeTokenRefresher,
  ) {}

  onModuleInit(): void {
    this.toolRegistry.register(this);
  }

  async execute(
    args: unknown,
    merchantContext: MerchantContext,
  ): Promise<CallToolResult> {
    if (!isExportOrdersArgs(args)) {
      return {
        content: [{ type: 'text', text: 'Invalid arguments.' }],
      };
    }

    const session = await this.sessionService.getSession(merchantContext.jti);

    if (session === null) {
      return {
        content: [
          {
            type: 'text',
            text: 'Authentication required: your Komercia session has expired or was not found. Please log in again at mcp.komercia.co.',
          },
        ],
      };
    }

    try {
      await this.nodeTokenRefresher.ensureFresh(session);
      const client = new KomerciaClient({
        nodeUrl: config.nodeUrl,
        laravelUrl: config.laravelUrl,
        editorUrl: config.editorUrl,
        nodePublicKey: config.nodePublicKey,
        nodeToken: session.nodeToken,
        laravelToken: session.laravelToken,
        storeId: merchantContext.storeId,
      });

      const currency = (args).currency ?? 'COP';

      // PRIMARY: Laravel paginator — returns the user's full order history.
      // Komercia's Node export-sales endpoint is broken (silently returns
      // only Wompi-paid orders), so we no longer rely on it as the primary.
      const { orders: rawOrders, total } = await client.orders.listAll();

      // Filter to the storeId the merchant is connected as. Komercia's
      // paginator is user-scoped (returns all stores the merchant owns).
      const inStore = rawOrders.filter(
        (o) => String(o['tienda']) === merchantContext.storeId,
      );

      const sectionLines: string[] = [];

      if (inStore.length > 0) {
        const adapted = inStore.map(toOrder);
        const display = inStore.slice(0, DISPLAY_LIMIT);
        const displayAdapted = adapted.slice(0, DISPLAY_LIMIT);
        const csv = ordersToCsv(display, displayAdapted);
        sectionLines.push(
          `**Orders Export — ${String(inStore.length)} orders for store ${merchantContext.storeId} (${currency})**`,
          '',
          'Columns: id, fecha, created_at, cliente, email, total, currency, metodo_pago, estado, estado_entrega, cupon, canal, tienda',
          '',
          '```csv',
          csv,
          '```',
        );
        if (inStore.length > DISPLAY_LIMIT) {
          sectionLines.push(
            '',
            `_Showing ${String(DISPLAY_LIMIT)} of ${String(inStore.length)} orders. Ask for date-range filters to narrow down further._`,
          );
        }
        if (total > inStore.length) {
          sectionLines.push(
            '',
            `_Note: your Komercia account has ${String(total)} orders total across all your stores. ${String(inStore.length)} belong to store ${merchantContext.storeId}._`,
          );
        }
      } else if (total > 0) {
        // No orders matched the connected storeId, but the user does have
        // orders in their Komercia account. Show all of them with a
        // disclosure so the merchant understands the scope.
        const adapted = rawOrders.map(toOrder);
        const display = rawOrders.slice(0, DISPLAY_LIMIT);
        const displayAdapted = adapted.slice(0, DISPLAY_LIMIT);
        const csv = ordersToCsv(display, displayAdapted);
        sectionLines.push(
          `**Orders Export — ${String(rawOrders.length)} orders across your Komercia account (${currency})**`,
          '',
          `_Heads up: zero orders are linked to the storeId currently in your MCP session (\`${merchantContext.storeId}\`). The orders below belong to other stores you own. If you intended to query a specific store, re-authenticate at mcp.komercia.co from that store's panel._`,
          '',
          'Columns: id, fecha, created_at, cliente, email, total, currency, metodo_pago, estado, estado_entrega, cupon, canal, tienda',
          '',
          '```csv',
          csv,
          '```',
        );
        if (rawOrders.length > DISPLAY_LIMIT) {
          sectionLines.push(
            '',
            `_Showing ${String(DISPLAY_LIMIT)} of ${String(rawOrders.length)} orders._`,
          );
        }
      } else {
        sectionLines.push(
          `**Orders Export — 0 orders (${currency})**`,
          '',
          'No orders found for your Komercia account. If you have a store with sales, double-check that you logged in with the right account at mcp.komercia.co.',
        );
      }

      return { content: [{ type: 'text', text: sectionLines.join('\n') }] };
    } catch (err) {
      // Last-ditch fallback: try the legacy Node CSV export. It often
      // under-reports but is better than nothing if Laravel is down.
      try {
        const fallbackClient = new KomerciaClient({
          nodeUrl: config.nodeUrl,
          laravelUrl: config.laravelUrl,
          editorUrl: config.editorUrl,
          nodePublicKey: config.nodePublicKey,
          nodeToken: session.nodeToken,
          laravelToken: session.laravelToken,
          storeId: merchantContext.storeId,
        });
        const currency = (args).currency ?? 'COP';
        const csv = await fallbackClient.orders.exportCsv(currency);
        const rowCount = Math.max(csv.split('\n').length - 1, 0);
        return {
          content: [
            {
              type: 'text',
              text: [
                `**Orders Export — ${String(rowCount)} orders (${currency})**`,
                '',
                '_Note: served from the legacy Node CSV endpoint after the primary Laravel path failed. This endpoint is known to under-report (e.g. only Wompi-paid orders). Try again later for the full history._',
                '',
                '```csv',
                csv.trim(),
                '```',
              ].join('\n'),
            },
          ],
        };
      } catch {
        const detail = err instanceof Error ? err.message : String(err);
        return {
          content: [
            {
              type: 'text',
              text: `Unable to export orders at this time. Error: ${detail}`,
            },
          ],
        };
      }
    }
  }
}
