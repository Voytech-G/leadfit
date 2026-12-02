// Public endpoint POST /hs/serverless/leadfit/webhook (spec section 10).
// HubSpot calls it when a contact is created or its ZIP, country or project
// type changes. It rates every contact in the delivery and writes the result
// to the leadfit_* properties, so the rating exists before anyone opens the card.
//
// Anyone on the internet can POST here, so nothing is processed unless the
// v3 signature (client secret) checks out and the request is under 5 minutes old.
//
// Status codes: 200 processed (or nothing to do), 401 not from HubSpot,
// 500 setup problem or unexpected error (HubSpot then retries; writes are
// idempotent, so a retry is harmless).

const { verifyRequestV3 } = require('./lib/signature');
const { rateWebhookBatch } = require('./lib/webhook-batch');
const { readSettings } = require('./lib/settings');
const { geocodeZip } = require('./lib/geo');
const { fetchAreaData } = require('./lib/census');
const { batchReadContacts, batchUpdateContacts, HubSpotApiError } = require('./lib/hubspot');
const { captureError } = require('./lib/telemetry');

const FUNCTION_NAME = 'webhook_receiver';

const reply = (statusCode, body) => ({ statusCode, body });

exports.main = async (context) => {
  const startedAt = Date.now();

  const clientSecret = process.env.HUBSPOT_CLIENT_SECRET;
  const targetUrl = process.env.WEBHOOK_TARGET_URL;
  if (!clientSecret || !targetUrl) {
    console.error('webhook_receiver: HUBSPOT_CLIENT_SECRET or WEBHOOK_TARGET_URL secret is missing');
    await captureError(new Error('HUBSPOT_CLIENT_SECRET or WEBHOOK_TARGET_URL secret is missing'), {
      functionName: FUNCTION_NAME,
      tags: { step: 'setup' },
    });
    return reply(500, { ok: false });
  }

  const check = verifyRequestV3({
    clientSecret,
    method: context.method || 'POST',
    uri: targetUrl,
    body: JSON.stringify(context.body),
    headers: context.headers,
    now: startedAt,
  });
  if (!check.ok) {
    console.warn(`webhook_receiver: rejected request (${check.reason})`);
    return reply(401, { ok: false });
  }

  try {
    const settings = readSettings();
    const summary = await rateWebhookBatch(Array.isArray(context.body) ? context.body : [], {
      settings,
      readContacts: (ids, properties) => batchReadContacts(ids, properties),
      geocodeZip: (zip) => geocodeZip(zip),
      fetchAreaData: (zips) => fetchAreaData(zips, settings.censusApiKey),
      updateContacts: (inputs) => batchUpdateContacts(inputs),
    });
    const ms = Date.now() - startedAt;
    console.log(`webhook_receiver: ${JSON.stringify(summary)} in ${ms} ms`);
    return reply(200, { ok: true, ...summary, ms });
  } catch (err) {
    const detail = err instanceof HubSpotApiError ? ` ${err.status}: ${err.detail}` : '';
    console.error(`webhook_receiver failed: ${err.name}: ${err.message}${detail}`);
    await captureError(err, { functionName: FUNCTION_NAME, tags: { step: 'batch' } });
    return reply(500, { ok: false });
  }
};
