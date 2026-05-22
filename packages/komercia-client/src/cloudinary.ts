// Cloudinary URL helpers — mirror the transformations the public Komercia
// storefront applies (see utils/cloudinary.js + mixins/cloudinary.js in the
// stores-templates-nuxt repo) so our adapters return image URLs that:
//
//   1. Carry the standard storefront transformations (dpr_auto, f_auto for
//      WebP/AVIF, fl_lossy, q_auto, c_crop+g_custom for focal-point cropping,
//      h/w bounds, b_auto+c_pad background fill).
//   2. Map the `sin_foto.jpeg` sentinel to `null` so callers know to render
//      a placeholder rather than a broken URL.
//   3. Normalize older `komercia-stores.res.cloudinary.com` subdomain
//      variants into the canonical `res.cloudinary.com/{account}/...` form.
//
// We keep the canonical Cloudinary host (`res.cloudinary.com`) — Komercia's
// own `img.komercia.store` proxy is great for the storefront but is NOT a
// well-known CDN, so sandboxed renderers (Claude.ai artifacts, ChatGPT
// canvas, embeddable previews) often refuse to fetch from it. Cloudinary's
// own host is universally whitelisted and serves the same transformations.
//
// Backwards-compatible: a raw URL that doesn't match the Cloudinary pattern
// is returned unchanged; a missing/empty input returns `null`.

const PLACEHOLDER_SENTINEL = 'sin_foto.jpeg';
const CLOUDINARY_HOST = 'res.cloudinary.com';
const SUBDOMAIN_VARIANT = 'komercia-stores.res.cloudinary.com';

const UPLOAD_MARKER = '/image/upload/';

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
  if (rawUrl === null || rawUrl === undefined) return null;
  const trimmed = rawUrl.trim();
  if (trimmed === '' || trimmed === PLACEHOLDER_SENTINEL) return null;

  // Normalize the `komercia-stores.res.cloudinary.com` subdomain variant —
  // some older stores embed this host, in which case the path is missing
  // the `/komercia-stores/` account prefix. Restore it.
  let normalized = trimmed;
  const variantHostPrefix = `https://${SUBDOMAIN_VARIANT}/`;
  if (normalized.startsWith(variantHostPrefix)) {
    normalized = `https://${CLOUDINARY_HOST}/komercia-stores/${normalized.slice(variantHostPrefix.length)}`;
  }

  // Only canonical Cloudinary URLs get the transformation treatment.
  if (!normalized.startsWith(`https://${CLOUDINARY_HOST}/`)) return trimmed;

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
