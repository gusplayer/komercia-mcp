import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';

import { HttpClient } from '../http.js';
import { StorefrontPublicResource } from '../resources/storefront-public.resource.js';
import {
  toBlogPost,
  toStoreCategoryTree,
  toStoreLogos,
  toStoreMarketingApis,
  toStorePolicies,
  toStoreTemplateLookup,
  toStoreWhatsappConfig,
} from '../adapters.js';

const NODE_URL = 'http://node.test';
const PUBLIC_KEY = 'test-public-routes-key';
const STORE_ID = '18173';

// Track every header set sent to the mock backend so we can assert that the
// public-routes key header is attached on every call. MSW gives us request
// access via the handler context; we capture the value here.
const seenKeyHeaders: string[] = [];

function captureKeyHeader(req: Request): void {
  const value = req.headers.get('KOMERCIA_PUBLIC_ROUTES_KEY');
  if (value !== null) seenKeyHeaders.push(value);
}

const server = setupServer(
  http.get(`${NODE_URL}/api/v1/templates/websites/template`, ({ request }) => {
    captureKeyHeader(request);
    const url = new URL(request.url);
    const criteria = url.searchParams.get('criteria');
    return HttpResponse.json({
      success: true,
      message: 'Template found by criteria',
      data: {
        _id: 'mongo-id',
        storeId: 18173,
        subdomain: criteria,
        templateNumber: 15,
        templateId: 'tpl-id',
        domain: 'https://www.altatekmarket.com',
        isMain: false,
        active: true,
      },
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/logos/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'Logo found',
      data: {
        identifier: '18173-HEU2413.png',
        logo: 'https://api2.komercia.co/logos/18173-HEU2413.png',
        logoMigrated: false,
      },
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/products-categories/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: [
        { id: 20258, nombreCategoriaProducto: 'Tecnologia', orden: 10, imagenCloudinary: null },
        { id: 20757, nombreCategoriaProducto: 'Iphone', orden: 0, imagenCloudinary: null },
      ],
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/products-subcategories/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: [
        { id: 23924, nombreSubcategoria: 'Macbook', categoria: 20258, imagenCloudinary: null },
        { id: 24609, nombreSubcategoria: 'SEMINUEVOS', categoria: 20757, imagenCloudinary: null },
        // Orphan subcategory — adapter should drop it.
        { id: 99999, nombreSubcategoria: 'Orphan', categoria: 88888, imagenCloudinary: null },
      ],
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/geolocations/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: [
        {
          id: 4049,
          nombreSede: 'Sede Cali',
          tienda: 18173,
          direccion: 'Cl. 16 #100A-65',
          latitud: 3.3662544,
          longitud: -76.5301865,
          ciudad: 987,
          horario: '9:00 Am - 6:00 pm',
          telefono: null,
        },
      ],
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/policies/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'Policies fetched successfully',
      data: null,
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/entities/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: [],
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/whatsapp-checkout/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: {
        id: '4',
        configuration: JSON.stringify([
          { id: 0, textInput: 'Nombres', value: '', requerid: true, type: 'text' },
          { id: 2, textInput: 'Email', value: '', requerid: false, type: 'email' },
        ]),
      },
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/discounts/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: [
        {
          id: '1129',
          tiendas_id: 1559,
          nombre: 'TEST MIGRACION',
          porcentaje_descuento: 12,
          valor_descuento: null,
          cantidad_productos: null,
          rangos_precios: '[{"inicial":20000,"final":49000,"precio":5000,"options":1}]',
          opcion: 0,
          estado: 1,
          tipo: 1,
        },
      ],
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/apis/:storeId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: {
        tienda_id: 1559,
        facebook: null,
        analytics: 'G-ETJ6G7549G',
        facebook_chat: null,
        pixel_facebook: '3342252602691166',
        tag_manager: 'GTM-KGB4QPR',
      },
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/blogs/:storeId`, ({ request, params }) => {
    captureKeyHeader(request);
    // The single-blog endpoint shares the prefix; differentiate by url segments.
    const segments = new URL(request.url).pathname.split('/');
    const tail = segments[segments.length - 1];
    if (tail !== params['storeId']) {
      return HttpResponse.json({
        success: true,
        message: 'Single blog',
        data: {
          id: '206',
          titulo: 'Hello',
          slug: 'hello',
          resumen: 'short',
          contenido: '<p>body</p>',
          autor: 'Author',
          imagen_principal_url: 'https://img/x.webp',
          estado: 1,
          created_at: '2021-08-10T16:30:57.000Z',
          updated_at: '2023-10-04T09:40:05.000Z',
        },
      });
    }
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: {
        data: [
          {
            id: '206',
            titulo: 'Hello',
            slug: 'hello',
            resumen: 'short',
            estado: 1,
            created_at: '2021-08-10T16:30:57.000Z',
            updated_at: '2023-10-04T09:40:05.000Z',
          },
        ],
        count: 1,
      },
    });
  }),

  http.get(`${NODE_URL}/api/v1/stores/blogs/:storeId/:blogId`, ({ request }) => {
    captureKeyHeader(request);
    return HttpResponse.json({
      success: true,
      message: 'ok',
      data: {
        id: '206',
        titulo: 'Hello',
        slug: 'hello',
        resumen: 'short',
        contenido: '<p>body</p>',
        autor: 'Author',
        imagen_principal_url: 'https://img/x.webp',
        estado: 1,
        created_at: '2021-08-10T16:30:57.000Z',
        updated_at: '2023-10-04T09:40:05.000Z',
      },
    });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  seenKeyHeaders.length = 0;
});
afterAll(() => server.close());

function makeResource(): StorefrontPublicResource {
  const http = new HttpClient(NODE_URL, { timeoutMs: 5_000, maxRetries: 1 });
  return new StorefrontPublicResource(http, PUBLIC_KEY);
}

describe('StorefrontPublicResource', () => {
  it('sends KOMERCIA_PUBLIC_ROUTES_KEY on every call', async () => {
    const resource = makeResource();
    await Promise.all([
      resource.lookupTemplate('altatekmarket'),
      resource.getLogos(STORE_ID),
      resource.getProductsCategories(STORE_ID),
      resource.getProductsSubcategories(STORE_ID),
      resource.getGeolocations(STORE_ID),
      resource.getPolicies(STORE_ID),
      resource.getEntities(STORE_ID),
      resource.getWhatsappCheckout(STORE_ID),
      resource.getDiscounts(STORE_ID),
      resource.getMarketingApis(STORE_ID),
      resource.listBlogs(STORE_ID, { page: 1, limit: 5 }),
      resource.getBlog(STORE_ID, '206'),
    ]);

    expect(seenKeyHeaders.length).toBe(12);
    for (const header of seenKeyHeaders) {
      expect(header).toBe(PUBLIC_KEY);
    }
  });

  it('lookupTemplate returns the template payload and adapts it to canonical shape', async () => {
    const resource = makeResource();
    const raw = await resource.lookupTemplate('altatekmarket');
    expect(raw).not.toBeNull();
    if (raw === null) return;
    expect(raw.storeId).toBe(18173);

    const canonical = toStoreTemplateLookup(raw);
    expect(canonical.store_id).toBe('18173');
    expect(canonical.template_number).toBe(15);
    expect(canonical.custom_domain).toBe('https://www.altatekmarket.com');
    expect(canonical.active).toBe(true);
  });

  it('getLogos adapts logo url to canonical StoreLogos.square', async () => {
    const resource = makeResource();
    const raw = await resource.getLogos(STORE_ID);
    const canonical = toStoreLogos(raw);
    expect(canonical.square).toBe('https://api2.komercia.co/logos/18173-HEU2413.png');
  });

  it('toStoreCategoryTree assembles categories with subcategories and drops orphans', async () => {
    const resource = makeResource();
    const [cats, subs] = await Promise.all([
      resource.getProductsCategories(STORE_ID),
      resource.getProductsSubcategories(STORE_ID),
    ]);

    const tree = toStoreCategoryTree(cats, subs);
    expect(tree).toHaveLength(2);
    const tech = tree.find((c) => c.id === '20258');
    expect(tech?.subcategories).toHaveLength(1);
    expect(tech?.subcategories[0]?.name).toBe('Macbook');

    // The orphan subcategory whose `categoria` doesn't match any parent
    // must NOT bubble up as its own root.
    expect(tree.find((c) => c.id === '99999')).toBeUndefined();
  });

  it('getPolicies returns null when the merchant has no policies and the adapter normalises to all-null fields', async () => {
    const resource = makeResource();
    const raw = await resource.getPolicies(STORE_ID);
    expect(raw).toBeNull();

    const canonical = toStorePolicies(raw);
    expect(canonical).toEqual({
      shipping: null,
      payments: null,
      returns: null,
      warranty: null,
      privacy: null,
    });
  });

  it('getEntities returns [] when the API reports no entities', async () => {
    const resource = makeResource();
    const entities = await resource.getEntities(STORE_ID);
    expect(entities).toEqual([]);
  });

  it('toStoreWhatsappConfig parses the JSON-encoded configuration field', async () => {
    const resource = makeResource();
    const raw = await resource.getWhatsappCheckout(STORE_ID);
    expect(raw).not.toBeNull();
    if (raw === null) return;

    const canonical = toStoreWhatsappConfig(raw);
    expect(canonical.id).toBe('4');
    expect(canonical.fields).toHaveLength(2);
    expect(canonical.fields?.[0]).toMatchObject({
      id: 0,
      label: 'Nombres',
      required: true,
      type: 'text',
    });
  });

  it('toStoreMarketingApis maps Komercia IDs to canonical fields and ignores nulls', async () => {
    const resource = makeResource();
    const raw = await resource.getMarketingApis(STORE_ID);
    const canonical = toStoreMarketingApis(raw);

    expect(canonical.google_analytics_id).toBe('G-ETJ6G7549G');
    expect(canonical.gtm_id).toBe('GTM-KGB4QPR');
    expect(canonical.facebook_pixel_id).toBe('3342252602691166');
    // `facebook_chat` was null in the mock — must be absent (not undefined-as-key).
    expect(Object.prototype.hasOwnProperty.call(canonical, 'facebook_chat_id')).toBe(false);
  });

  it('listBlogs returns posts + count, and the BlogPost adapter normalises the post', async () => {
    const resource = makeResource();
    const result = await resource.listBlogs(STORE_ID, { page: 1, limit: 5 });
    expect(result.count).toBe(1);
    expect(result.posts).toHaveLength(1);

    const firstRaw = result.posts[0];
    if (firstRaw === undefined) throw new Error('no post');
    const canonical = toBlogPost(firstRaw);
    expect(canonical).toMatchObject({
      id: '206',
      title: 'Hello',
      slug: 'hello',
      excerpt: 'short',
      published: true,
    });
    expect(canonical.published_at).toBe('2021-08-10T16:30:57.000Z');
  });
});
