const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeUri,
  computeSignatureV1,
  computeSignatureV2,
  computeSignatureV3,
  signaturesMatch,
  verifyRequestV3,
  isFresh,
  MAX_AGE_MS,
} = require('../functions-src/lib/signature');

// Published example from HubSpot's "Validating requests" page (v3, Java tab).
const DOCS_EXAMPLE = {
  clientSecret: 'cfc68c0b-4b4e-4ef8-b764-95350e4ea479',
  method: 'POST',
  uri: 'https://webhook.site/335453f5-94b3-49d9-b684-a55354d4b8df',
  body: '[{"eventId":531833541,"subscriptionId":3923621,"portalId":48807704,"appId":16111050,"occurredAt":1752613920733,"subscriptionType":"contact.creation","attemptNumber":0,"objectId":138017612137,"changeFlag":"CREATED","changeSource":"CRM_UI","sourceId":"userId:76023669"}]',
  timestamp: '1752613922216',
};
const DOCS_SIGNATURE = 'gbj1XPRvUt0noT7i7fXfTzOD4sLzQmf0VT28ZYq0EYg=';

test('reproduces the signature from the HubSpot docs example', () => {
  assert.equal(computeSignatureV3(DOCS_EXAMPLE), DOCS_SIGNATURE);
});

test('re-serializing the parsed body gives the same signature', () => {
  const body = JSON.stringify(JSON.parse(DOCS_EXAMPLE.body));
  assert.equal(computeSignatureV3({ ...DOCS_EXAMPLE, body }), DOCS_SIGNATURE);
});

test('a changed body, URI or timestamp no longer matches', () => {
  const tampered = [
    { body: DOCS_EXAMPLE.body.replace('138017612137', '138017612138') },
    { uri: 'https://webhook.site/other' },
    { timestamp: '1752613922217' },
  ];
  for (const change of tampered) {
    assert.equal(signaturesMatch(computeSignatureV3({ ...DOCS_EXAMPLE, ...change }), DOCS_SIGNATURE), false);
  }
});

test('reproduces the v2 examples from the HubSpot docs', () => {
  const clientSecret = 'yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy';
  const uri = 'https://www.example.com/webhook_uri';
  assert.equal(
    computeSignatureV2({ clientSecret, method: 'GET', uri, body: '' }),
    'eee2dddcc73c94d699f5e395f4b9d454a069a6855fbfa152e91e88823087200e',
  );
  assert.equal(
    computeSignatureV2({ clientSecret, method: 'POST', uri, body: '{"example_field":"example_value"}' }),
    '9569219f8ba981ffa6f6f16aa0f48637d35d728c7e4d93d0d52efaa512af7900',
  );
});

test('v1 is SHA-256 of secret plus body, without the URI', () => {
  const expected = require('node:crypto').createHash('sha256').update('secret[1]').digest('hex');
  assert.equal(computeSignatureV1({ clientSecret: 'secret', body: '[1]' }), expected);
});

test('signaturesMatch handles missing and different-length values', () => {
  assert.equal(signaturesMatch(DOCS_SIGNATURE, DOCS_SIGNATURE), true);
  assert.equal(signaturesMatch(DOCS_SIGNATURE, undefined), false);
  assert.equal(signaturesMatch(DOCS_SIGNATURE, 'short'), false);
});

test('decodes only the query string and drops the fragment', () => {
  assert.equal(normalizeUri('https://x.test/a%2Fb?u=a%3Ab%2Fc#frag'), 'https://x.test/a%2Fb?u=a:b/c');
  assert.equal(normalizeUri('https://x.test/hs/serverless/leadfit/webhook'), 'https://x.test/hs/serverless/leadfit/webhook');
});

test('verifyRequestV3 accepts the docs example and rejects stale, tampered or unsigned requests', () => {
  const headers = {
    'X-HubSpot-Signature-v3': DOCS_SIGNATURE,
    'x-hubspot-request-timestamp': DOCS_EXAMPLE.timestamp,
  };
  const base = { ...DOCS_EXAMPLE, headers, now: Number(DOCS_EXAMPLE.timestamp) + 2000 };
  assert.deepEqual(verifyRequestV3(base), { ok: true });
  assert.deepEqual(verifyRequestV3({ ...base, now: Number(DOCS_EXAMPLE.timestamp) + MAX_AGE_MS + 1 }), {
    ok: false,
    reason: 'stale_timestamp',
  });
  assert.deepEqual(verifyRequestV3({ ...base, body: base.body.replace('CRM_UI', 'API') }), {
    ok: false,
    reason: 'bad_signature',
  });
  assert.deepEqual(verifyRequestV3({ ...base, clientSecret: 'wrong' }), { ok: false, reason: 'bad_signature' });
  assert.deepEqual(verifyRequestV3({ ...base, headers: {} }), { ok: false, reason: 'missing_headers' });
});

test('timestamps older than five minutes are stale', () => {
  const now = 1_800_000_000_000;
  assert.equal(isFresh(String(now - 1000), now), true);
  assert.equal(isFresh(String(now - MAX_AGE_MS - 1), now), false);
  assert.equal(isFresh(undefined, now), false);
  assert.equal(isFresh('not-a-number', now), false);
});
