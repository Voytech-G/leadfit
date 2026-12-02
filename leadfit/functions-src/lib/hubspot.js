// Minimal HubSpot CRM client for the functions. Uses the app's built-in static
// token (PRIVATE_APP_ACCESS_TOKEN), so every call has the app's requiredScopes.

const API_BASE = 'https://api.hubapi.com';
const DEFAULT_TIMEOUT_MS = 5000;

// HUBSPOT_DEFINED association type "deal to contact".
const DEAL_TO_CONTACT_ASSOCIATION_TYPE_ID = 3;

class HubSpotApiError extends Error {
  constructor(status, detail) {
    super(`HubSpot API answered ${status}`);
    this.name = 'HubSpotApiError';
    this.status = status;
    this.detail = detail;
  }
}

// Message the card can show to a sales rep. Details stay in the logs.
function describeHubSpotError(status) {
  if (status === 401 || status === 403) return 'LeadFit is missing a permission (scope) or is not installed in this account.';
  if (status === 400) return 'HubSpot rejected the data. Check that the LeadFit contact properties exist (scripts/setup-properties.js).';
  if (status === 404) return 'The CRM record was not found.';
  if (status === 429) return 'HubSpot is rate limiting LeadFit. Try again in a minute.';
  return 'HubSpot returned an unexpected error.';
}

// `token` defaults to the function's built-in PRIVATE_APP_ACCESS_TOKEN; local scripts pass their own.
async function request(
  method,
  path,
  body,
  { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, token = process.env.PRIVATE_APP_ACCESS_TOKEN } = {},
) {
  if (!token) throw new HubSpotApiError(401, 'No access token available (app not installed?)');

  const res = await fetchImpl(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  // Some error answers (for example a 404 on an unknown path) are HTML, not JSON.
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new HubSpotApiError(res.status, 'HubSpot answered with a body that is not JSON');
  }
  if (!res.ok) {
    // HubSpot error bodies carry a message and a correlationId, never the token.
    throw new HubSpotApiError(res.status, data ? data.message || data.category : 'non-JSON error body');
  }
  return data;
}

async function updateContact(contactId, properties, options) {
  return request('PATCH', `/crm/v3/objects/contacts/${encodeURIComponent(contactId)}`, { properties }, options);
}

// Batch endpoints take at most 100 inputs per call.
const BATCH_LIMIT = 100;
const chunks = (items) => Array.from({ length: Math.ceil(items.length / BATCH_LIMIT) }, (_, i) => items.slice(i * BATCH_LIMIT, (i + 1) * BATCH_LIMIT));

// Missing (deleted or merged) contacts are reported under `errors` and left out of `results`.
async function batchReadContacts(ids, properties, options) {
  const results = [];
  for (const part of chunks(ids)) {
    const data = await request(
      'POST',
      '/crm/v3/objects/contacts/batch/read',
      { properties, inputs: part.map((id) => ({ id: String(id) })) },
      options,
    );
    results.push(...((data && data.results) || []));
  }
  return results;
}

async function batchUpdateContacts(inputs, options) {
  for (const part of chunks(inputs)) {
    await request('POST', '/crm/v3/objects/contacts/batch/update', { inputs: part }, options);
  }
}

async function createDealForContact({ contactId, dealname, amount }, options) {
  const deal = await request(
    'POST',
    '/crm/v3/objects/deals',
    {
      properties: {
        dealname,
        amount: String(amount),
        pipeline: 'default',
        dealstage: 'appointmentscheduled',
      },
      associations: [
        {
          to: { id: String(contactId) },
          types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: DEAL_TO_CONTACT_ASSOCIATION_TYPE_ID }],
        },
      ],
    },
    options,
  );
  return deal.id;
}

module.exports = {
  HubSpotApiError,
  describeHubSpotError,
  request,
  updateContact,
  batchReadContacts,
  batchUpdateContacts,
  createDealForContact,
};
