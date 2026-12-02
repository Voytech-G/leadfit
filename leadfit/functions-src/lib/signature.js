// HubSpot request signature v3: base64(HMAC-SHA256(clientSecret,
// method + uri + body + timestamp)). The timestamp comes from the
// X-HubSpot-Request-Timestamp header (epoch milliseconds) and must be no older
// than five minutes. No I/O here, so it can be unit tested.

const crypto = require('node:crypto');

const MAX_AGE_MS = 5 * 60 * 1000;

// Characters HubSpot decodes in the query string before signing.
const QUERY_DECODE = {
  '%3A': ':', '%2F': '/', '%3F': '?', '%40': '@', '%21': '!', '%24': '$',
  '%27': "'", '%28': '(', '%29': ')', '%2A': '*', '%2C': ',', '%3B': ';',
};

function normalizeUri(uri) {
  const withoutFragment = uri.split('#')[0];
  const q = withoutFragment.indexOf('?');
  if (q === -1) return withoutFragment;
  const query = withoutFragment.slice(q + 1).replace(/%(3A|2F|3F|40|21|24|27|28|29|2A|2C|3B)/gi, (m) => QUERY_DECODE[m.toUpperCase()]);
  return withoutFragment.slice(0, q + 1) + query;
}

function computeSignatureV3({ clientSecret, method, uri, body, timestamp }) {
  const source = `${method}${normalizeUri(uri)}${body}${timestamp}`;
  return crypto.createHmac('sha256', clientSecret).update(source, 'utf8').digest('base64');
}

// Older versions HubSpot still sends next to v3 (header X-HubSpot-Signature,
// version in X-HubSpot-Signature-Version): hex SHA-256 of secret + ... .
// v1 has no URI in it, which makes it useful to tell a wrong secret or body
// apart from a wrong URI.
const sha256Hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function computeSignatureV1({ clientSecret, body }) {
  return sha256Hex(`${clientSecret}${body}`);
}

function computeSignatureV2({ clientSecret, method, uri, body }) {
  return sha256Hex(`${clientSecret}${method}${uri}${body}`);
}

// Constant-time compare; different lengths are simply "not equal".
function signaturesMatch(expected, received) {
  if (typeof expected !== 'string' || typeof received !== 'string') return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function timestampAgeMs(timestamp, now = Date.now()) {
  const ts = Number(timestamp);
  return Number.isFinite(ts) && ts > 0 ? now - ts : null;
}

function isFresh(timestamp, now = Date.now()) {
  const age = timestampAgeMs(timestamp, now);
  return age !== null && age <= MAX_AGE_MS;
}

const headerValue = (headers, name) => {
  const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name);
  if (key === undefined) return undefined;
  const value = headers[key];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Checks a request against the v3 signature. `uri` must be the exact URL
 * HubSpot called (the webhook targetUrl): inside a HubSpot function the Host
 * header is an internal gateway host, so it cannot be rebuilt from headers.
 * `body` is the request body as text; JSON.stringify(context.body) reproduces
 * HubSpot's bytes (verified in the Stage 5 spike).
 * @returns {{ok:true} | {ok:false, reason:'missing_headers'|'stale_timestamp'|'bad_signature'}}
 */
function verifyRequestV3({ clientSecret, method, uri, body, headers, now = Date.now() }) {
  const received = headerValue(headers, 'x-hubspot-signature-v3');
  const timestamp = headerValue(headers, 'x-hubspot-request-timestamp');
  if (!received || !timestamp) return { ok: false, reason: 'missing_headers' };
  if (!isFresh(timestamp, now)) return { ok: false, reason: 'stale_timestamp' };
  const expected = computeSignatureV3({ clientSecret, method, uri, body, timestamp });
  return signaturesMatch(expected, received) ? { ok: true } : { ok: false, reason: 'bad_signature' };
}

module.exports = {
  MAX_AGE_MS,
  verifyRequestV3,
  normalizeUri,
  computeSignatureV1,
  computeSignatureV2,
  computeSignatureV3,
  signaturesMatch,
  timestampAgeMs,
  isFresh,
};
