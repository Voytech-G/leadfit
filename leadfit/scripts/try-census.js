// Manual check of the Census lookup. Reads the key from CENSUS_API_KEY and never prints it.
// Usage (from leadfit/, in a terminal where the variable is set):
//   node scripts/try-census.js 80206 80220 80201 90210
const { ACS_YEAR, fetchAreaData } = require('../functions-src/lib/census');

(async () => {
  const zips = process.argv.slice(2);
  if (zips.length === 0) {
    console.log('Usage: node scripts/try-census.js <zip> [zip...]');
    process.exit(1);
  }
  const started = Date.now();
  try {
    const data = await fetchAreaData(zips, process.env.CENSUS_API_KEY);
    console.log(`ACS ${ACS_YEAR}, ${Date.now() - started} ms`);
    for (const zip of zips) console.log(zip, JSON.stringify(data.get(zip) || 'no ZCTA data'));
  } catch (err) {
    console.error(`${err.name}: ${err.message}`);
    // exitCode instead of exit(): exiting with sockets still open crashes libuv on Windows.
    process.exitCode = 1;
  }
})();
