// Shared setup for the local CRM scripts: reads the app access token from the
// environment (never from argv, never printed) and refuses to run unless the
// token belongs to the account named with --portal. That check is the guard
// against writing lab data into a real client portal by mistake.

const { request } = require('../../functions-src/lib/hubspot');

const TOKEN_VARIABLE = 'LEADFIT_ACCESS_TOKEN';

function portalFromArgs(argv) {
  const i = argv.indexOf('--portal');
  const value = i >= 0 ? argv[i + 1] : undefined;
  return value && /^\d+$/.test(value) ? Number(value) : null;
}

async function connect(scriptName) {
  const expectedPortal = portalFromArgs(process.argv);
  if (!expectedPortal) {
    throw new Error(`Usage: node scripts/${scriptName} --portal <test account ID>`);
  }
  const token = process.env[TOKEN_VARIABLE];
  if (!token) {
    throw new Error(`Set ${TOKEN_VARIABLE} in this terminal first (the app's access token from the Distribution tab).`);
  }

  const call = (method, path, body) => request(method, path, body, { token, timeoutMs: 10000 });
  const account = await call('GET', '/account-info/v3/details');
  if (account.portalId !== expectedPortal) {
    throw new Error(`The token belongs to account ${account.portalId}, not ${expectedPortal}. Nothing was changed.`);
  }
  console.log(`Account ${account.portalId} confirmed.`);
  return call;
}

// Runs main() and reports errors without printing request headers or the token.
function run(main) {
  main().catch((err) => {
    console.error(`${err.name}: ${err.message}${err.detail ? ` (${err.detail})` : ''}`);
    // exitCode instead of exit(): exiting with sockets still open crashes libuv on Windows.
    process.exitCode = 1;
  });
}

module.exports = { connect, run };
