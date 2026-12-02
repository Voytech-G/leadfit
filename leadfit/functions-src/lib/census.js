// US Census ACS 5-year lookup by ZCTA (ZIP Code Tabulation Area).
// B25077_001E = median home value, B25035_001E = median year structure built.

const { normalizeCensusValues } = require('./leadfit-core');

// Latest vintage confirmed to answer with our key (2026-12-01). Check for a newer
// one with scripts/try-census.js before bumping.
const ACS_YEAR = 2023;
const DEFAULT_TIMEOUT_MS = 4000;
const ZCTA_COLUMN = 'zip code tabulation area';

class CensusConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CensusConfigError';
  }
}

function buildUrl(zips, apiKey) {
  const params = new URLSearchParams({
    get: 'B25077_001E,B25035_001E',
    for: `${ZCTA_COLUMN}:${zips.join(',')}`,
    key: apiKey,
  });
  return `https://api.census.gov/data/${ACS_YEAR}/acs/acs5?${params.toString()}`;
}

async function query(zips, apiKey, fetchImpl, timeoutMs) {
  const res = await fetchImpl(buildUrl(zips, apiKey), {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });

  // A missing or invalid key is answered with a redirect to an HTML page,
  // not an error status. That is a setup problem, so it must surface loudly.
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location') || '';
    throw new CensusConfigError(
      location.includes('invalid_key') ? 'Census API key is invalid' : 'Census API key is missing',
    );
  }
  // 204 / 400: no data for the requested geography (e.g. a PO-box ZIP has no ZCTA).
  if (res.status === 204 || res.status === 400) return { ok: false, rows: [] };
  if (!res.ok) throw new Error(`Census API answered ${res.status}`);

  const table = await res.json();
  if (!Array.isArray(table) || table.length < 2) return { ok: true, rows: [] };
  const [header, ...rows] = table;
  const idx = {
    value: header.indexOf('B25077_001E'),
    year: header.indexOf('B25035_001E'),
    zcta: header.indexOf(ZCTA_COLUMN),
  };
  return {
    ok: true,
    rows: rows.map((r) => ({ zcta: r[idx.zcta], medianHomeValue: r[idx.value], medianYearBuilt: r[idx.year] })),
  };
}

/**
 * @param {string[]} zips normalized 5-digit ZIPs
 * @returns {Promise<Map<string, {medianHomeValue:number|null, homeValueTopCoded:boolean,
 *          medianYearBuilt:number|null, yearBuiltFloor:boolean}>>}
 *          ZIPs without a ZCTA are simply absent from the map.
 */
async function fetchAreaData(zips, apiKey, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const unique = [...new Set(zips.filter(Boolean))];
  const out = new Map();
  if (unique.length === 0) return out;
  if (!apiKey) throw new CensusConfigError('Census API key is missing');

  let { ok, rows } = await query(unique, apiKey, fetchImpl, timeoutMs);

  // One unknown ZCTA can fail a whole batch; retry the ZIPs one by one.
  if (!ok && unique.length > 1) {
    const singles = await Promise.all(unique.map((z) => query([z], apiKey, fetchImpl, timeoutMs)));
    rows = singles.flatMap((s) => s.rows);
  }

  for (const row of rows) out.set(row.zcta, normalizeCensusValues(row));
  return out;
}

module.exports = { ACS_YEAR, CensusConfigError, fetchAreaData };
