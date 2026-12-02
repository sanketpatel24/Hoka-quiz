export const STORE_DOMAIN = 'early-access-test.myshopify.com';
export const ADMIN_TOKEN = 'shpat_test-token-never-rendered';
export const CUSTOMER_ID = '7712345678901';
export const ENTRY_ID = 'gid://shopify/Metaobject/777';
export const STOREFRONT_ORIGIN = 'https://www.early-access-test.example';
export const API_URL = 'https://metafields-api.test/api/early-access';
export const RELEASE_DATE = '15 DEC';
export const SCREENSHOT_FILE_ID = 'gid://shopify/MediaImage/555';
export const TICKET_FILE_ID = 'gid://shopify/MediaImage/666';

const TEST_ENV = {
  SHOPIFY_STORE_DOMAIN: STORE_DOMAIN,
  SHOPIFY_STOREFRONT_ORIGIN: `${STOREFRONT_ORIGIN}, early-access-test.example`,
  SHOPIFY_ADMIN_TOKEN: ADMIN_TOKEN,
  EARLY_ACCESS_METAOBJECT_TYPE: 'early_access_submission',
  EARLY_ACCESS_CUSTOMER_METAFIELD: 'early_access.submission',
};

export const STORED_TICKET_URL = 'https://cdn.test/early-access-ticket.jpg';
export const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

export function setEnv() {
  Object.assign(process.env, TEST_ENV);
}

export function clearEnv() {
  for (const name of Object.keys(TEST_ENV)) delete process.env[name];
}

export function validForm({ withScreenshot = true, withTicket = true } = {}) {
  const form = new FormData();
  form.set('customerId', CUSTOMER_ID);
  form.set('yearly_distance_km', '850.5');
  form.append('surfaces', 'road');
  form.append('surfaces', 'trail');
  form.set('goal', 'half-marathon');
  if (withScreenshot) {
    form.set('yearly_distance_screenshot', new File([PNG_BYTES], 'my year.png', { type: 'image/png' }));
  }
  if (withTicket) {
    form.set('release_date', RELEASE_DATE);
  }
  return form;
}

export const CUSTOMER_NAME = { firstName: 'Asha', lastName: 'Rao' };
export const CUSTOMER_EMAIL = 'asha.rao@example.com';
export const CUSTOMER_TICKET = 'AIN-78901';

export function stubShopify({
  knownCustomer = true,
  customerName = CUSTOMER_NAME,
  email = CUSTOMER_EMAIL,
  tags = [],
  submission = null,
  storedTicketUrl = null,
} = {}) {
  const calls = [];
  const original = globalThis.fetch;

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, init });

    if (target === 'https://uploads.test/upload') return new Response(null, { status: 204 });
    if (target === STORED_TICKET_URL) return new Response(JPEG_BYTES, { headers: { 'Content-Type': 'image/jpeg' } });

    if (target.endsWith('/graphql.json')) {
      const { query, variables } = JSON.parse(init.body);
      if (query.includes('EarlyAccessCustomerStatus')) {
        return Response.json({
          data: {
            customer: knownCustomer
              ? {
                  id: variables.id,
                  tags,
                  metafield: submission
                    ? {
                        value: submission,
                        reference: {
                          ticketNumber: { value: CUSTOMER_TICKET },
                          ticketImage: storedTicketUrl ? { reference: { image: { url: storedTicketUrl } } } : null,
                        },
                      }
                    : null,
                }
              : null,
          },
        });
      }
      if (query.includes('customer(id:')) {
        return Response.json({
          data: {
            customer: knownCustomer
              ? { id: variables.id, ...customerName, defaultEmailAddress: email ? { emailAddress: email } : null }
              : null,
          },
        });
      }
      if (query.includes('stagedUploadsCreate')) {
        const [{ filename }] = variables.input;
        return Response.json({
          data: {
            stagedUploadsCreate: {
              stagedTargets: [
                {
                  url: 'https://uploads.test/upload',
                  resourceUrl: `https://uploads.test/resource/${filename}`,
                  parameters: [{ name: 'key', value: `tmp/${filename}` }],
                },
              ],
              userErrors: [],
            },
          },
        });
      }
      if (query.includes('fileCreate')) {
        const [{ originalSource }] = variables.files;
        const id = originalSource.includes('early-access-ticket-') ? TICKET_FILE_ID : SCREENSHOT_FILE_ID;
        return Response.json({ data: { fileCreate: { files: [{ id }], userErrors: [] } } });
      }
      if (query.includes('metaobjectUpsert')) {
        return Response.json({
          data: {
            metaobjectUpsert: {
              metaobject: { id: ENTRY_ID, handle: `customer-${CUSTOMER_ID}` },
              userErrors: [],
            },
          },
        });
      }
      if (query.includes('metafieldsSet')) {
        return Response.json({ data: { metafieldsSet: { metafields: [], userErrors: [] } } });
      }
      if (query.includes('tagsAdd')) {
        return Response.json({ data: { tagsAdd: { node: { id: variables.id }, userErrors: [] } } });
      }
    }

    return new Response('unexpected request', { status: 500 });
  };

  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
    graphqlBodies: () =>
      calls.filter(({ url }) => url.endsWith('/graphql.json')).map(({ init }) => JSON.parse(init.body)),
    uploadedFile: (prefix) =>
      calls
        .filter(({ url }) => url === 'https://uploads.test/upload')
        .map(({ init }) => init.body.get('file'))
        .find((file) => file.name.startsWith(prefix)),
  };
}
