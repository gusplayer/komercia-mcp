// Cloudinary URL helpers — mirror the transformations the public Komercia
// storefront applies (see utils/cloudinary.js + mixins/cloudinary.js in the
// stores-templates-nuxt repo).
//
// We expose THREE variants of every image because each shines in a different
// consumer context:
//
//   1. canonical (buildKomerciaImageUrl): `res.cloudinary.com` + simplified
//      transformations (f_auto, q_auto, c_fill). Universally whitelisted in
//      sandboxed iframes (Claude.ai artifacts, ChatGPT canvas, ...). Default
//      for inline rendering.
//   2. storefront (buildStorefrontImageUrl): `img.komercia.store` proxy +
//      same transformations. Matches what the live Komercia storefront uses,
//      leverages Komercia's edge cache, but the host is unknown to some
//      sandbox allowlists. Best when the consumer is a regular browser and
//      you want CDN warm cache.
//   3. raw (buildRawImageUrl): the original URL straight from the Komercia
//      API, no transformations. Best for download archives, migration to
//      another platform, or any case where you want the full-resolution
//      source.
//
// All three normalize `sin_foto.jpeg` to `null` and the legacy
// `komercia-stores.res.cloudinary.com` subdomain to the canonical host.

const PLACEHOLDER_SENTINEL = 'sin_foto.jpeg';
const CLOUDINARY_HOST = 'res.cloudinary.com';
const SUBDOMAIN_VARIANT = 'komercia-stores.res.cloudinary.com';
const STOREFRONT_PROXY_HOST = 'img.komercia.store';

const UPLOAD_MARKER = '/image/upload/';

function normalizeRawUrl(rawUrl: string | null | undefined): string | null {
  if (rawUrl === null || rawUrl === undefined) return null;
  const trimmed = rawUrl.trim();
  if (trimmed === '' || trimmed === PLACEHOLDER_SENTINEL) return null;
  const variantHostPrefix = `https://${SUBDOMAIN_VARIANT}/`;
  if (trimmed.startsWith(variantHostPrefix)) {
    return `https://${CLOUDINARY_HOST}/komercia-stores/${trimmed.slice(variantHostPrefix.length)}`;
  }
  return trimmed;
}

export interface ImageTransform {
  /** Pixel width target. Default 400 (card). */
  w?: number;
  /** Pixel height target. Default 400 (card). */
  h?: number;
  /**
   * Preset shape:
   *   - 'card' (default)      → dpr_auto,f_auto,fl_lossy,q_auto,c_crop,g_custom/h,w,b_auto,c_pad
   *   - 'hires'               → same but q_auto:best, no fl_lossy
   *   - 'variant'             → c_scale (no padding, scales freely)
   *   - 'thumbnail'           → 80x80 card preset
   *   - 'raw'                 → no transformation, just the proxy swap
   */
  preset?: 'card' | 'hires' | 'variant' | 'thumbnail' | 'raw';
}

/**
 * Build a transformed image URL from a raw Cloudinary URL exactly the way
 * Komercia's storefront does. Returns `null` for missing/sentinel inputs.
 *
 * Examples:
 *   buildKomerciaImageUrl('https://res.cloudinary.com/komercia-stores/image/upload/v123/8489/products/foo.jpg')
 *     → 'https://img.komercia.store/komercia-stores/image/upload/dpr_auto,f_auto,fl_lossy,q_auto,c_crop,g_custom/h_400,w_400,b_auto,c_pad/v123/8489/products/foo.jpg'
 *
 *   buildKomerciaImageUrl('sin_foto.jpeg') → null
 *   buildKomerciaImageUrl('')              → null
 *   buildKomerciaImageUrl('https://other.example/foo.png') → 'https://other.example/foo.png' (passthrough)
 */
export function buildKomerciaImageUrl(
  rawUrl: string | null | undefined,
  transform?: ImageTransform,
): string | null {
  const normalized = normalizeRawUrl(rawUrl);
  if (normalized === null) return null;

  // Only canonical Cloudinary URLs get the transformation treatment.
  if (!normalized.startsWith(`https://${CLOUDINARY_HOST}/`)) return normalized;

  const w = transform?.w ?? 400;
  const h = transform?.h ?? 400;
  const preset = transform?.preset ?? 'card';

  if (preset === 'raw') return normalized;

  // Simpler transformation grammar than the storefront's full c_crop+g_custom
  // chain — `g_custom` requires a per-image focal point that not every product
  // has set, and the two-group `c_crop/c_pad` pipeline sometimes fails to
  // render inside sandboxed iframes (Claude.ai artifacts, embeddable previews).
  // `c_fill` is universal: it crops smart-center to fill the box. We keep
  // f_auto (WebP/AVIF), q_auto (smart compression), and dpr_auto (retina).
  let transformation: string;
  switch (preset) {
    case 'thumbnail':
      transformation = `f_auto,q_auto,c_fill,w_80,h_80`;
      break;
    case 'hires':
      transformation = `f_auto,q_auto:best,c_fill,w_${String(w)},h_${String(h)}`;
      break;
    case 'variant':
      transformation = `f_auto,q_auto,c_scale,w_${String(w)},h_${String(h)}`;
      break;
    case 'card':
    default:
      transformation = `f_auto,q_auto,c_fill,w_${String(w)},h_${String(h)}`;
      break;
  }

  const idx = normalized.indexOf(UPLOAD_MARKER);
  if (idx === -1) return normalized;
  return (
    normalized.slice(0, idx + UPLOAD_MARKER.length) +
    transformation +
    '/' +
    normalized.slice(idx + UPLOAD_MARKER.length)
  );
}

/** Convenience: cards (400x400, default storefront size). */
export function buildCardImageUrl(rawUrl: string | null | undefined): string | null {
  return buildKomerciaImageUrl(rawUrl, { preset: 'card', w: 400, h: 400 });
}

/** Convenience: thumbnails (80x80). */
export function buildThumbnailImageUrl(rawUrl: string | null | undefined): string | null {
  return buildKomerciaImageUrl(rawUrl, { preset: 'thumbnail' });
}

/** Convenience: hi-res (1200x1200, lossless-ish for product detail / zoom). */
export function buildHiresImageUrl(rawUrl: string | null | undefined): string | null {
  return buildKomerciaImageUrl(rawUrl, { preset: 'hires', w: 1200, h: 1200 });
}

/**
 * The original URL exactly as Komercia returned it, with only the legacy
 * subdomain variant normalized and the sin_foto.jpeg sentinel dropped to
 * null. Use this when you need the source resolution (e.g. download archive,
 * Shopify migration where the import handles its own resizing).
 */
export function buildRawImageUrl(rawUrl: string | null | undefined): string | null {
  return normalizeRawUrl(rawUrl);
}

/**
 * Same transformations as buildKomerciaImageUrl, but served via Komercia's
 * own `img.komercia.store` CDN proxy. Matches what the live storefront uses,
 * benefits from Komercia's edge cache, but the host is not in every sandbox
 * allowlist — pass it to regular-browser consumers (PWA, native apps, server
 * rendering) and prefer the canonical helper for embeddable contexts.
 */
export function buildStorefrontImageUrl(
  rawUrl: string | null | undefined,
  transform?: ImageTransform,
): string | null {
  const canonical = buildKomerciaImageUrl(rawUrl, transform);
  if (canonical === null) return null;
  if (!canonical.startsWith(`https://${CLOUDINARY_HOST}/`)) return canonical;
  return canonical.replace(
    `https://${CLOUDINARY_HOST}/`,
    `https://${STOREFRONT_PROXY_HOST}/`,
  );
}

/**
 * Fetch an image URL and return a `data:<mime>;base64,<data>` URI string.
 * Required for contexts that block external image hosts via Content Security
 * Policy (e.g. Claude.ai artifacts: `img-src 'self' data: blob:
 * claudeusercontent.com`). Returns null on any fetch / encoding error so the
 * caller can fall back to an https URL.
 */
export async function fetchImageAsDataUri(
  url: string,
  options?: { timeoutMs?: number },
): Promise<string | null> {
  const timeoutMs = options?.timeoutMs ?? 5000;
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const contentType = response.headers.get('content-type') ?? 'image/jpeg';
    const buffer = Buffer.from(await response.arrayBuffer());
    return `data:${contentType};base64,${buffer.toString('base64')}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
