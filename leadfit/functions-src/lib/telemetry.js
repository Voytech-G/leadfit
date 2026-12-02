// Errors-only telemetry to Sentry, without the Sentry SDK.
//
// Why no @sentry/node: bundled into one file it weighs about 3 MB (our
// functions are 6-26 KB) and brings OpenTelemetry auto-instrumentation that a
// 15-second function does not need. One error = one HTTPS POST of a Sentry
// "envelope" (https://develop.sentry.dev/sdk/data-model/envelopes/).
//
// Rules:
// - Only unexpected errors and setup problems are sent. Missing data is a
//   rating (no_data), and rejected webhook signatures are not errors.
// - No contact data: error type, message, stack and a few tags only. Secret
//   values are scrubbed from message and stack before sending.
// - Never throws and never takes longer than SEND_TIMEOUT_MS; callers await it
//   before returning, because work left running after a function returns may
//   never finish.

const crypto = require('node:crypto');

const SEND_TIMEOUT_MS = 2000;
const CLIENT = 'leadfit-telemetry/1.0';
const SECRET_ENV_NAMES = ['CENSUS_API_KEY', 'HUBSPOT_CLIENT_SECRET', 'PRIVATE_APP_ACCESS_TOKEN', 'SENTRY_DSN'];

// DSN format: https://<publicKey>@<host>/<projectId>
function parseDsn(dsn) {
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!url.username || !/^\d+$/.test(projectId)) return null;
    return {
      publicKey: url.username,
      envelopeUrl: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

function scrub(text, env) {
  let out = String(text ?? '');
  for (const name of SECRET_ENV_NAMES) {
    const value = env[name];
    if (value && value.length >= 8) out = out.split(value).join('[redacted]');
  }
  return out;
}

// "    at fn (file:line:col)" lines -> Sentry frames, oldest call first.
function toFrames(stack) {
  const frames = [];
  for (const line of String(stack || '').split('\n').slice(1)) {
    const m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
    if (m) frames.push({ function: m[1] || '?', filename: m[2], lineno: Number(m[3]), colno: Number(m[4]) });
  }
  return frames.reverse();
}

function buildEvent(error, { functionName, tags = {}, extra = {} }, env, now) {
  const err = error instanceof Error ? error : new Error(String(error));
  const value = scrub(err.message, env);
  const stack = scrub(err.stack, env);
  return {
    event_id: crypto.randomUUID().replace(/-/g, ''),
    timestamp: now.getTime() / 1000,
    platform: 'node',
    level: 'error',
    logger: 'leadfit',
    environment: env.LEADFIT_ENV || 'unknown',
    tags: { function: functionName, ...tags },
    extra,
    exception: { values: [{ type: err.name || 'Error', value, stacktrace: { frames: toFrames(stack) } }] },
  };
}

function buildEnvelope(event, dsn, now) {
  const header = { event_id: event.event_id, sent_at: now.toISOString(), dsn };
  return `${JSON.stringify(header)}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`;
}

/**
 * Sends one error to Sentry. Resolves to true when Sentry accepted it,
 * false when telemetry is off (no SENTRY_DSN) or sending failed.
 * @param {unknown} error
 * @param {{functionName:string, tags?:object, extra?:object}} meta
 */
async function captureError(error, meta, { env = process.env, fetchImpl = fetch, now = new Date() } = {}) {
  try {
    const target = env.SENTRY_DSN ? parseDsn(env.SENTRY_DSN) : null;
    if (!target) return false;
    const event = buildEvent(error, meta, env, now);
    const res = await fetchImpl(target.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${target.publicKey}, sentry_client=${CLIENT}`,
      },
      body: buildEnvelope(event, env.SENTRY_DSN, now),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`telemetry: Sentry answered ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn(`telemetry: could not reach Sentry (${err && err.name})`);
    return false;
  }
}

module.exports = { parseDsn, scrub, toFrames, buildEvent, buildEnvelope, captureError };
