// Manual check of ZIP geocoding. Usage (from leadfit/): node scripts/try-geo.js 80206 80201 00000
const { geocodeZip } = require('../functions-src/lib/geo');

(async () => {
  const zips = process.argv.slice(2);
  if (zips.length === 0) {
    console.log('Usage: node scripts/try-geo.js <zip> [zip...]');
    process.exit(1);
  }
  for (const zip of zips) {
    const started = Date.now();
    const result = await geocodeZip(zip);
    console.log(zip, JSON.stringify(result), `${Date.now() - started} ms`);
  }
})();
