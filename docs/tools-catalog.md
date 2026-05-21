# Tools Catalog

All 16 tools exposed by the MCP server. Tools marked **stub** return a placeholder response — the underlying Komercia API either does not support the operation or is not yet implemented.

---

## `validate_komercia_apis`

**Backend:** Node + Laravel  
**Status:** live

Checks connectivity and authentication against both Komercia backends. Returns a Markdown table with each backend's status and response time.

**No parameters required.**

**Example prompts:**
- "Are the Komercia APIs online?"
- "Check my connection to Komercia"

---

## `get_store_info`

**Backend:** Node  
**Status:** live

Returns basic information about the merchant's store: name, store ID, domain URL, plan expiry date, registration email, and whether the store is currently active.

**No parameters required.**

**Example prompts:**
- "What's the name of my store?"
- "Show me my store details"
- "Is my store active?"
- "What plan am I on?"

---

## `export_products`

**Backend:** Node  
**Status:** live

Exports the full product catalog. Supports four formats:

| Format | Use case |
|--------|----------|
| `csv` | Spreadsheet / generic import |
| `json` | Developers / custom scripts |
| `shopify` | Shopify Products CSV import |
| `woocommerce` | WooCommerce Products CSV import |

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `format` | `"csv" \| "json" \| "shopify" \| "woocommerce"` | yes | Export format |
| `category_id` | string | no | Filter to a specific category by its ID |

**Example prompts:**
- "Export all my products as CSV"
- "Give me my product list in Shopify format"
- "Export products from category 12748 as JSON"

**Note:** Paginated internally with small page size (5) to avoid a known Komercia API bug where `limit > total_products` returns HTTP 500. Stores with many products will fetch multiple pages automatically.

---

## `export_orders`

**Backend:** Node  
**Status:** live

Exports the complete order history as CSV. Returns all orders including columns: customer name, ID type, ID number, email, city, phone, total, purchase date, payment method, coupon, order status, and delivery status.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `currency` | string | no | Currency code for totals (e.g. `COP`, `USD`). Defaults to `COP`. |

**Example prompts:**
- "Export all my orders"
- "Give me my orders history as CSV"
- "Download all orders in USD"

---

## `export_customers`

**Backend:** Node  
**Status:** live

Exports the full customer list as CSV. Columns: name, ID type, ID number, email, city, phone, purchase count, completed purchases value, last purchase date, coupon usage, preferred payment method.

**No parameters required.**

**Example prompts:**
- "Export my customer list"
- "Give me all my customers as CSV"
- "Who are my top customers?"

---

## `export_categories`

**Backend:** Node  
**Status:** live

Exports the store's category hierarchy as a tree. Returns categories and subcategories. Inactive categories are marked.

**No parameters required.**

**Example prompts:**
- "Show me my product categories"
- "Export my category structure"
- "What categories does my store have?"

---

## `export_theme_config`

**Backend:** Node  
**Status:** live (degraded — endpoint unstable)

Attempts to export storefront theme settings (colors, fonts, layout). The underlying Komercia endpoint (`/api/v1/templates/websites`) consistently returns HTTP 500 as of 2026-05. When that happens the tool returns honest instructions for exporting manually via the browser developer tools.

**No parameters required.**

**Example prompts:**
- "Export my store theme settings"
- "What colors and fonts does my store use?"
- "Back up my theme configuration"

---

## `list_payment_gateways`

**Backend:** Laravel  
**Status:** live

Lists all payment gateways configured for the store (e.g. Wompi, PayU, Mercado Pago, COD).

**No parameters required.**

**Example prompts:**
- "What payment methods does my store accept?"
- "List my payment gateways"
- "Is PayU configured?"

---

## `export_inventory_movements`

**Backend:** —  
**Status:** stub

Returns a placeholder. Komercia does not expose a direct inventory movement history endpoint. A future version may derive movements from order history.

**No parameters required.**

---

## `download_media_archive`

**Backend:** —  
**Status:** stub

Returns a placeholder. A future version will walk all product image URLs and package them into a downloadable archive via a background job.

**No parameters required.**

---

## `suggest_alternative_platforms`

**Backend:** none (local logic)  
**Status:** live

Analyzes the store profile and recommends alternative e-commerce platforms for migration. Covers Shopify, Tiendanube, WooCommerce, Jumpseller, Vtex, and Wix — with estimated migration effort and relevant export formats.

**No parameters required.**

**Example prompts:**
- "What platform should I migrate to?"
- "Compare Shopify vs Tiendanube for my store"
- "Which platform is best for LATAM merchants?"

---

## `lookup_komercia_store`

**Backend:** Node (public storefront discovery)  
**Status:** live

Looks up a Komercia storefront by its domain or subdomain. Works on **any** public Komercia store — the caller does not need to own it. Useful for verification before connecting the MCP, competitor analysis, or migration prep.

Returns store ID, subdomain, custom domain (if any), template number, and active status.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `domain` | string | yes | Komercia subdomain (e.g. `altatekmarket`) or custom domain (e.g. `altatekmarket.com`). |

**Example prompts:**
- "Verify altatekmarket.com is my store"
- "Look up the Komercia store at fosterstudios"
- "What template does altatekmarket use?"

---

## `export_store_snapshot`

**Backend:** Node  
**Status:** live

One-call comprehensive backup of all **public** data about the merchant's store. Designed for the Komercia wind-down: capture everything in a single JSON file before access goes away.

Fires 10 endpoints in parallel via `Promise.allSettled`, so individual endpoint failures don't sink the whole snapshot. Returns nested JSON.

Includes:

- Store info, logos, subdomain and custom domain
- Category hierarchy with subcategories
- Physical locations
- Return, privacy, and shipping policies
- Legal entities
- WhatsApp checkout configuration
- Active discounts
- Analytics IDs (Google Analytics, GTM, Facebook Pixel)
- Blog posts (up to 50)

**No parameters required.**

**Example prompts:**
- "Back up my whole store before Komercia closes"
- "Give me a full snapshot of altatekmarket"
- "Export everything you can about my store"

---

## `export_blog_posts`

**Backend:** Node  
**Status:** live

Exports the store's blog posts. Supports JSON or Markdown output (Markdown includes front-matter, suitable for static site generators and Ghost imports). Optional title filter and pagination for stores with large blogs.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `format` | `"json" \| "markdown"` | yes | Output format. |
| `title` | string | no | Filter posts whose title contains this string (case-insensitive). |
| `page` | number | no | Page number for pagination. Defaults to `1`. |
| `per_page` | number | no | Items per page. Defaults to `25`. |

**Example prompts:**
- "Export all my blog posts as Markdown"
- "Give me my blog as JSON"
- "Export blog posts about 'Black Friday' for migration"

---

## `get_store_marketing_setup`

**Backend:** Node  
**Status:** live

Returns the marketing and analytics IDs configured on the storefront. Useful when re-configuring tracking on a new platform after migration.

Includes:

- Google Analytics ID
- Google Tag Manager ID
- Facebook Pixel ID
- Facebook Chat plugin
- Facebook App ID
- Google Merchant Center ID
- MercadoLibre ID
- Tidio User ID

**No parameters required.**

**Example prompts:**
- "What analytics IDs does my store have?"
- "Give me my Facebook Pixel ID"
- "Export the marketing setup so I can recreate it on Shopify"

---

## `browse_komercia_store_products`

**Backend:** Node (public storefront)
**Status:** live

Lists PUBLIC products of any Komercia storefront — accepts a subdomain (`altatekmarket`), custom domain (`altatekmarket.com`), or numeric storeId. **No merchant authentication required.** Returns only active (published) products; drafts and inactive items are not exposed. Useful for competitor research, price comparisons, or browsing any Komercia storefront. Falls back to this endpoint internally when `export_products` cannot reach Node or Laravel.

**Parameters:**

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | string | yes | Subdomain, custom domain, full URL, or numeric storeId. |
| `page` | integer | no | Page number (default `1`). |
| `limit` | integer | no | Products per page (default `20`, max `50`). |
| `search` | string | no | Filter products by name substring. |
| `category_id` | string | no | Filter by category id. |
| `subcategory_id` | string | no | Filter by subcategory id. |
| `free_shipping_only` | boolean | no | Only free-shipping products. |
| `min_price` | number | no | Minimum price (inclusive). |
| `max_price` | number | no | Maximum price (inclusive). |
| `sort` | enum | no | `price_asc`, `price_desc`, `alphabetic`, `top_sales`, `favorite`. |

**Example prompts:**
- "List published products from altatekmarket.com"
- "What does store 18173 sell under $1.000.000?"
- "Browse Macbooks from altatekmarket sorted by price"
