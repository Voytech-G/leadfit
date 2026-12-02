const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDsn, scrub, toFrames, captureError } = require('../functions-src/lib/telemetry');

// Made-up DSN in Sentry's format; not a real project.
const DSN = 'https://abc123publickey@o000000.ingest.de.sentry.io/1234567';

test('parseDsn builds the envelope URL and keeps the public key', () => {
  assert.deepEqual(parseDsn(DSN), {
    publicKey: 'abc123publickey',
    envelopeUrl: 'https://o000000.ingest.de.sentry.io/api/1234567/envelope/',
  });
  assert.equal(parseDsn('not a url'), null);
  assert.equal(parseDsn('https://o0.ingest.sentry.io/123'), null); // no key
  assert.equal(parseDsn('https://key@o0.ingest.sentry.io/'), null); // no project
});

test('scrub removes secret values from text', () => {
  const env = { CENSUS_API_KEY: 'census-secret-value', HUBSPOT_CLIENT_SECRET: 'short' };
  assert.equal(scrub('url ?key=census-secret-value&x=1', env), 'url ?key=[redacted]&x=1');
  assert.equal(scrub('short values stay', env), 'short values stay');
});

test('toFrames parses V8 stack lines, oldest call first', () => {
  const stack = 'Error: boom\n    at inner (/var/task/a.js:10:5)\n    at /var/task/b.js:20:7';
  assert.deepEqual(toFrames(stack), [
    { function: '?', filename: '/var/task/b.js', lineno: 20, colno: 7 },
    { function: 'inner', filename: '/var/task/a.js', lineno: 10, colno: 5 },
  ]);
});

test('captureError sends one envelope with env and function tags, no secrets', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, init });
    return { ok: true, status: 200 };
  };
  const env = { SENTRY_DSN: DSN, LEADFIT_ENV: 'qa', CENSUS_API_KEY: 'census-secret-value' };
  const now = new Date('2026-12-02T21:00:00Z');

  const ok = await captureError(new Error('Census failed for key census-secret-value'), { functionName: 'get_lead_fit' }, { env, fetchImpl, now });

  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://o000000.ingest.de.sentry.io/api/1234567/envelope/');
  assert.match(sent[0].init.headers['X-Sentry-Auth'], /sentry_key=abc123publickey/);

  const [header, item, eventLine] = sent[0].init.body.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(header.dsn, DSN);
  assert.deepEqual(item, { type: 'event' });
  assert.equal(eventLine.environment, 'qa');
  assert.equal(eventLine.tags.function, 'get_lead_fit');
  assert.equal(eventLine.exception.values[0].value, 'Census failed for key [redacted]');
  assert.equal(sent[0].init.body.includes('census-secret-value'), false);
});

test('captureError is a no-op without a DSN and never throws', async () => {
  let called = false;
  const fetchImpl = async () => {
    called = true;
    throw new Error('network down');
  };
  assert.equal(await captureError(new Error('x'), { functionName: 'f' }, { env: {}, fetchImpl }), false);
  assert.equal(called, false);
  assert.equal(await captureError(new Error('x'), { functionName: 'f' }, { env: { SENTRY_DSN: DSN }, fetchImpl }), false);
  assert.equal(await captureError('not an Error', { functionName: 'f' }, { env: { SENTRY_DSN: DSN }, fetchImpl }), false);
});
