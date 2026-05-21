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

// Raw rows the tool will dump into the markdown response. 1000 covers the
// vast majority of merchant histories without blowing past reasonable
// response sizes. Bigger stores should use date filters or summary mode.
const DISPLAY_LIMIT = 1000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_RE = /^\d{4}$/;

interface ExportOrdersArgsParsed {
  currency: string;
  summary: boolean;
  start_date?: string;
  end_date?: string;
  year?: string;
}

interface MonthlyBucket {
  month: string; // YYYY-MM
  count: number;
  revenue: number;
}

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
      escapeCsv(typeof raw.tienda === 'number' || typeof raw.tienda === 'string'
        ? String(raw.tienda) : ''),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

function parseExportOrdersArgs(val: unknown): ExportOrdersArgsParsed | string {
  if (val === null || val === undefined) {
    return { currency: 'COP', summary: false };
  }
  if (typeof val !== 'object') return 'Invalid arguments: expected an object.';
  const obj = val as Record<string, unknown>;

  let currency = 'COP';
  if (obj['currency'] !== undefined) {
    if (typeof obj['currency'] !== 'string') return 'Invalid arguments: currency must be a string.';
    currency = obj['currency'];
  }
  let summary = false;
  if (obj['summary'] !== undefined) {
    if (typeof obj['summary'] !== 'boolean') return 'Invalid arguments: summary must be a boolean.';
    summary = obj['summary'];
  }
  const parsed: ExportOrdersArgsParsed = { currency, summary };
  if (obj['start_date'] !== undefined) {
    if (typeof obj['start_date'] !== 'string' || !DATE_RE.test(obj['start_date'])) {
      return 'Invalid arguments: start_date must be a date string in YYYY-MM-DD format.';
    }
    parsed.start_date = obj['start_date'];
  }
  if (obj['end_date'] !== undefined) {
    if (typeof obj['end_date'] !== 'string' || !DATE_RE.test(obj['end_date'])) {
      return 'Invalid arguments: end_date must be a date string in YYYY-MM-DD format.';
    }
    parsed.end_date = obj['end_date'];
  }
  if (obj['year'] !== undefined) {
    const y = typeof obj['year'] === 'number' ? String(obj['year']) : obj['year'];
    if (typeof y !== 'string' || !YEAR_RE.test(y)) {
      return 'Invalid arguments: year must be a 4-digit string or number.';
    }
    parsed.year = y;
  }
  return parsed;
}

function orderDate(o: KomerciaOrder): string {
  const fecha = o['fecha'];
  if (typeof fecha === 'string' && DATE_RE.test(fecha.slice(0, 10))) return fecha.slice(0, 10);
  const createdAt = o['created_at'];
  if (typeof createdAt === 'string' && createdAt.length >= 10) return createdAt.slice(0, 10);
  return '';
}

function applyDateFilters(
  orders: KomerciaOrder[],
  args: ExportOrdersArgsParsed,
): KomerciaOrder[] {
  const yearPrefix = args.year !== undefined ? `${args.year}-` : null;
  const start = args.start_date;
  const end = args.end_date;
  if (yearPrefix === null && start === undefined && end === undefined) return orders;

  return orders.filter((o) => {
    const d = orderDate(o);
    if (d === '') return false;
    if (yearPrefix !== null && !d.startsWith(yearPrefix)) return false;
    if (start !== undefined && d < start) return false;
    if (end !== undefined && d > end) return false;
    return true;
  });
}

function buildMonthlySummary(orders: KomerciaOrder[]): MonthlyBucket[] {
  const buckets = new Map<string, MonthlyBucket>();
  for (const o of orders) {
    const d = orderDate(o);
    if (d === '') continue;
    const month = d.slice(0, 7); // YYYY-MM
    const bucket = buckets.get(month) ?? { month, count: 0, revenue: 0 };
    bucket.count += 1;
    bucket.revenue += typeof o.total === 'number' ? o.total : 0;
    buckets.set(month, bucket);
  }
  return Array.from(buckets.values()).sort((a, b) => a.month.localeCompare(b.month));
}

function formatNumber(n: number): string {
  return n.toLocaleString('es-CO');
}

@Injectable()
export class ExportOrdersTool implements ITool, OnModuleInit {
  readonly definition: Tool = {
    name: 'export_orders',
    description:
      'Exports the order history from the merchant\'s Komercia store. ' +
      'Two output modes: (a) detailed CSV with one row per order (default), ' +
      'or (b) monthly summary aggregates (count + revenue per month) when ' +
      'summary=true — ideal for building charts without loading all rows. ' +
      'Supports date filtering via start_date / end_date (YYYY-MM-DD) or year ' +
      '(4-digit). Useful for accounting, CRM imports, migrating to another ' +
      'platform, or building monthly/yearly sales analytics. ' +
      'Example prompts: "Export all my orders", "Give me a CSV of my sales history", ' +
      '"Build a monthly chart of my 2025 sales" (use summary=true, year=2025), ' +
      '"Orders from January 2026" (use start_date+end_date).',
    inputSchema: {
      type: 'object',
      properties: {
        currency: {
          type: 'string',
          description: 'Optional. Currency code for totals (e.g. COP, USD). Defaults to COP.',
        },
        summary: {
          type: 'boolean',
          description:
            'Optional. When true, returns aggregated monthly stats (count + revenue per month) ' +
            'instead of the raw CSV. Recommended for charts and high-level analytics.',
        },
        start_date: {
          type: 'string',
          description: 'Optional. Start date inclusive, format YYYY-MM-DD.',
        },
        end_date: {
          type: 'string',
          description: 'Optional. End date inclusive, format YYYY-MM-DD.',
        },
        year: {
          type: 'string',
          description: 'Optional. 4-digit year filter (e.g. "2025"). Shorthand for start_date+end_date on a single year.',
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
    const parsedArgs = parseExportOrdersArgs(args);
    if (typeof parsedArgs === 'string') {
      return { content: [{ type: 'text', text: parsedArgs }] };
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

      const { currency } = parsedArgs;

      // PRIMARY: Laravel paginator — returns the user's full order history.
      const { orders: rawOrders, total } = await client.orders.listAll();

      // Filter to the storeId the merchant is connected as. Komercia's
      // paginator is user-scoped (returns all stores the merchant owns).
      const inStoreOrders = rawOrders.filter(
        (o) => String(o.tienda) === merchantContext.storeId,
      );

      // Decide which dataset to expose:
      //   - inStore set when it has rows
      //   - otherwise, fall back to ALL orders the merchant has access to
      //     with a clear disclosure (multi-store / wrong-session scenario)
      const usingFallbackScope = inStoreOrders.length === 0 && rawOrders.length > 0;
      const baseDataset = usingFallbackScope ? rawOrders : inStoreOrders;

      // Date / year filtering operates on whichever dataset we exposed.
      const filtered = applyDateFilters(baseDataset, parsedArgs);

      const filterDescParts: string[] = [];
      if (parsedArgs.year !== undefined) filterDescParts.push(`year=${parsedArgs.year}`);
      if (parsedArgs.start_date !== undefined) filterDescParts.push(`start=${parsedArgs.start_date}`);
      if (parsedArgs.end_date !== undefined) filterDescParts.push(`end=${parsedArgs.end_date}`);
      const filterDesc = filterDescParts.length > 0 ? ` (filtered: ${filterDescParts.join(', ')})` : '';

      const scopeLabel = usingFallbackScope
        ? `your Komercia account`
        : `store ${merchantContext.storeId}`;

      const sectionLines: string[] = [];

      if (filtered.length === 0 && total > 0) {
        sectionLines.push(
          `**Orders Export — 0 orders${filterDesc} (${currency})**`,
          '',
          filterDescParts.length > 0
            ? `No orders match the requested filters in ${scopeLabel}. Try a broader date range or omit filters.`
            : `No orders found for ${scopeLabel}. Komercia reports ${String(total)} total orders for your account — re-authenticate at mcp.komercia.co if needed.`,
        );
      } else if (filtered.length === 0) {
        sectionLines.push(
          `**Orders Export — 0 orders (${currency})**`,
          '',
          'No orders found for your Komercia account. If you have a store with sales, double-check that you logged in with the right account at mcp.komercia.co.',
        );
      } else if (parsedArgs.summary) {
        // Aggregated mode — chart-ready, token-cheap.
        const buckets = buildMonthlySummary(filtered);
        const totalRevenue = filtered.reduce(
          (acc, o) => acc + (typeof o.total === 'number' ? o.total : 0),
          0,
        );
        const avgTicket = filtered.length > 0 ? Math.round(totalRevenue / filtered.length) : 0;

        sectionLines.push(
          `**Orders Summary — ${String(filtered.length)} orders${filterDesc} (${currency})**`,
          '',
          `**Scope:** ${scopeLabel}`,
          `**Total revenue:** $${formatNumber(totalRevenue)} ${currency}`,
          `**Average ticket:** $${formatNumber(avgTicket)} ${currency}`,
          `**Months covered:** ${String(buckets.length)}`,
          '',
          '| Month | Orders | Revenue (' + currency + ') | Avg ticket |',
          '| --- | ---: | ---: | ---: |',
        );
        for (const b of buckets) {
          const avg = b.count > 0 ? Math.round(b.revenue / b.count) : 0;
          sectionLines.push(
            `| ${b.month} | ${String(b.count)} | ${formatNumber(b.revenue)} | ${formatNumber(avg)} |`,
          );
        }

        // Also emit a tiny JSON block so Claude can build charts without
        // having to re-parse the markdown table.
        sectionLines.push(
          '',
          '```json',
          JSON.stringify({
            scope: scopeLabel,
            currency,
            total_orders: filtered.length,
            total_revenue: totalRevenue,
            average_ticket: avgTicket,
            by_month: buckets,
          }, null, 2),
          '```',
        );
      } else {
        // Detailed CSV mode.
        const adapted = filtered.map(toOrder);
        const display = filtered.slice(0, DISPLAY_LIMIT);
        const displayAdapted = adapted.slice(0, DISPLAY_LIMIT);
        const csv = ordersToCsv(display, displayAdapted);
        sectionLines.push(
          `**Orders Export — ${String(filtered.length)} orders${filterDesc} for ${scopeLabel} (${currency})**`,
          '',
          'Columns: id, fecha, created_at, cliente, email, total, currency, metodo_pago, estado, estado_entrega, cupon, canal, tienda',
          '',
          '```csv',
          csv,
          '```',
        );
        if (filtered.length > DISPLAY_LIMIT) {
          sectionLines.push(
            '',
            `_Showing ${String(DISPLAY_LIMIT)} of ${String(filtered.length)} orders. Use summary=true for aggregates, or tighten start_date/end_date to drill in._`,
          );
        }
      }

      // Disclosures — appended once at the bottom regardless of mode.
      if (usingFallbackScope) {
        sectionLines.push(
          '',
          `_Heads up: zero orders are linked to the storeId currently in your MCP session (\`${merchantContext.storeId}\`). The results above span every store you own. If you intended to query a specific store, re-authenticate at mcp.komercia.co from that store's panel._`,
        );
      } else if (total > inStoreOrders.length && filtered.length > 0) {
        sectionLines.push(
          '',
          `_Note: your Komercia account has ${String(total)} orders across all your stores; ${String(inStoreOrders.length)} belong to store ${merchantContext.storeId}._`,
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
        const { currency } = parsedArgs;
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
