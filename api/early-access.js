import { MAX_REQUEST_BYTES, parseSubmission, readCustomerId, readReleaseDate } from '../lib/early-access.js';
import { findCustomer, readSubmissionStatus, saveSubmission } from '../lib/early-access-store.js';
import { envStatus, readCustomerMetafield, readMetaobjectType, readStorefrontOrigins } from '../lib/env.js';
import { fail, json, methodGate, withStorefrontCors } from '../lib/http.js';

const SIGN_IN_MESSAGE = 'Sign in to join Early Access';

function readConfig() {
  const problems = envStatus().filter(({ status }) => status !== 'set');
  if (problems.length) {
    throw new Error(problems.map(({ name, status }) => `${name} ${status}`).join(', '));
  }

  return {
    storefrontOrigins: readStorefrontOrigins(),
    target: { metaobjectType: readMetaobjectType(), customerMetafield: readCustomerMetafield() },
  };
}

function wantsJpeg(request) {
  return (request.headers.get('accept') ?? '').toLowerCase().includes('image/jpeg');
}

async function fetchTicketJpeg(url) {
  try {
    const upstream = await fetch(url);
    if (!upstream.ok) throw new Error(`ticket image fetch answered ${upstream.status}`);
    return new Response(await upstream.arrayBuffer(), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[ticket] stored ticket image not read', error);
    return null;
  }
}

async function submit(request, target) {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > MAX_REQUEST_BYTES) return fail(413, 'Upload is too large', null, { code: 'too_large' });

  let formData;
  try {
    formData = await request.formData();
  } catch (error) {
    return fail(400, 'Send the answers as form data', error.message);
  }

  const customerId = readCustomerId(formData);
  if (!customerId) return fail(401, SIGN_IN_MESSAGE, null, { code: 'not_logged_in' });

  let submission;
  try {
    submission = await parseSubmission(formData);
  } catch (error) {
    return fail(400, 'Could not read the answers', error);
  }

  const { answers, screenshot, errors } = submission;
  if (errors) return fail(400, 'Some answers need attention', null, { code: 'invalid_answers', fields: errors });

  try {
    const customer = await findCustomer(customerId);
    if (!customer) {
      return fail(401, SIGN_IN_MESSAGE, `unknown customer ${customerId}`, { code: 'not_logged_in' });
    }
    const result = await saveSubmission({
      customerId,
      customer,
      answers,
      screenshot,
      releaseDate: readReleaseDate(formData),
      target,
    });
    const { ticketJpeg, ...summary } = result;
    if (ticketJpeg && wantsJpeg(request)) {
      return new Response(ticketJpeg, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Content-Disposition': `inline; filename="early-access-ticket-${customerId}.jpg"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return json(200, { ok: true, ...summary });
  } catch (error) {
    return fail(502, 'Could not save your answers', error.userErrors ?? error);
  }
}

async function status(request, target) {
  const customerId = readCustomerId(new URL(request.url).searchParams);
  if (!customerId) return fail(400, 'Send the customerId of a signed-in customer');

  try {
    const result = await readSubmissionStatus(customerId, target.customerMetafield);
    if (!result) return fail(404, 'Customer not found', `unknown customer ${customerId}`);
    const { submitted, ticketNumber, ticketImageUrl } = result;
    if (submitted && ticketImageUrl && wantsJpeg(request)) {
      const jpeg = await fetchTicketJpeg(ticketImageUrl);
      if (jpeg) return jpeg;
    }
    return json(200, { ok: true, submitted, ticketNumber, ticketImage: ticketImageUrl });
  } catch (error) {
    return fail(502, 'Could not read the Early Access status', error.userErrors ?? error);
  }
}

async function respond(request, target) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (request.method === 'GET') return status(request, target);
  return submit(request, target);
}

async function handle(request) {
  const blocked = methodGate(request, ['GET', 'POST', 'OPTIONS']);
  if (blocked) return blocked;

  let config;
  try {
    config = readConfig();
  } catch (error) {
    return fail(503, 'Service not configured', error.message);
  }

  const origin = request.headers.get('origin');
  if (!origin || !config.storefrontOrigins.has(origin)) {
    return fail(403, 'Request must come from the store', `unexpected origin ${origin ?? '(none)'}`);
  }

  return withStorefrontCors(await respond(request, config.target), origin);
}

export default { fetch: handle };
