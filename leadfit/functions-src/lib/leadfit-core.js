// Pure Lead Fit rating logic. No network, no HubSpot, no environment access:
// every input comes in as an argument so this file can be unit tested and shared
// by every function (card path and webhook path).

// Minimum ACS median home value in the lead's ZCTA, per project type (USD).
// ASSUMPTIONS, not market data: to be validated with real remodelers.
const BUDGET_THRESHOLDS = Object.freeze({
  bathroom: 250000,
  kitchen: 300000,
  basement: 300000,
  addition: 400000,
  whole_home: 450000,
});

// Homes built before 1978 may fall under the EPA Renovation, Repair and Painting
// (lead-safe) rule. The area median only hints at it; the house's own year decides.
const RRP_CUTOFF_YEAR = 1978;

// ACS reports median home value 2,000,001 for "$2,000,000 or more".
// Median year built bottoms out at the "1939 or earlier" bucket; ACS 2023
// returned 1938 for two older ZCTAs (80903, 60623), so anything at or below
// 1939 is treated as that bucket.
const ACS_HOME_VALUE_TOP_CODE = 2000001;
const ACS_YEAR_BUILT_FLOOR = 1939;

const US_COUNTRY_NAMES = new Set(['us', 'usa', 'united states', 'united states of america']);

const EARTH_RADIUS_MILES = 3958.8;

function normalizeZip(raw) {
  if (raw === undefined || raw === null) return null;
  const digits = String(raw).trim().replace(/-/g, '');
  if (!/^\d{5}(\d{4})?$/.test(digits)) return null;
  return digits.slice(0, 5);
}

function isSupportedCountry(raw) {
  if (raw === undefined || raw === null) return true;
  const value = String(raw).trim().toLowerCase();
  return value === '' || US_COUNTRY_NAMES.has(value);
}

function haversineMiles(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h));
}

// ACS uses large negative numbers (e.g. -666666666) as annotation codes for
// "not available"; anything that is not a non-negative integer becomes null.
function toAcsNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function normalizeCensusValues(raw) {
  const homeValue = toAcsNumber(raw && raw.medianHomeValue);
  const yearBuilt = toAcsNumber(raw && raw.medianYearBuilt);
  const homeValueTopCoded = homeValue === ACS_HOME_VALUE_TOP_CODE;
  return {
    medianHomeValue: homeValueTopCoded ? ACS_HOME_VALUE_TOP_CODE - 1 : homeValue,
    homeValueTopCoded,
    medianYearBuilt: yearBuilt,
    yearBuiltFloor: yearBuilt !== null && yearBuilt <= ACS_YEAR_BUILT_FLOOR,
  };
}

function roundOneDecimal(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Rates one lead. Evaluation order follows spec section 8; first match wins.
 *
 * @param {object} input
 * @param {string} [input.country]      contact "country" property
 * @param {string} [input.zip]          contact "zip" property (raw)
 * @param {string} [input.projectType]  leadfit_project_type value
 * @param {{lat:number, lon:number}|null} input.office
 * @param {{lat:number, lon:number, precision:string}|null} input.lead
 * @param {number} input.radiusMiles
 * @param {{medianHomeValue:number|null, medianYearBuilt:number|null}|null} input.census
 *        already normalized with normalizeCensusValues
 */
function evaluateLeadFit(input) {
  const { country, zip, projectType, office, lead, radiusMiles, census } = input;

  if (!(Number.isFinite(radiusMiles) && radiusMiles > 0)) {
    throw new Error('Invalid SERVICE_RADIUS_MILES setting: expected a positive number');
  }

  const medianHomeValue = census ? census.medianHomeValue ?? null : null;
  const medianYearBuilt = census ? census.medianYearBuilt ?? null : null;
  const rrpFlag = medianYearBuilt !== null && medianYearBuilt < RRP_CUTOFF_YEAR;

  const result = (rating, reason, distanceMiles = null) => ({
    rating,
    reason,
    distanceMiles,
    precision: lead ? lead.precision : null,
    medianHomeValue,
    medianYearBuilt,
    rrpFlag,
  });

  if (!isSupportedCountry(country)) return result('no_data', 'unsupported_country');
  if (!normalizeZip(zip)) return result('no_data', 'missing_zip');
  if (!office || !lead) return result('no_data', 'geocode_failed');

  const distanceMiles = roundOneDecimal(haversineMiles(office, lead));
  if (distanceMiles > radiusMiles) return result('out_of_area', 'outside_service_area', distanceMiles);

  const threshold = projectType ? BUDGET_THRESHOLDS[projectType] : undefined;
  if (threshold === undefined) return result('no_data', 'missing_project_type', distanceMiles);

  if (medianHomeValue === null) return result('no_data', 'area_data_unavailable', distanceMiles);
  if (medianHomeValue < threshold) return result('check_budget', 'area_value_below_threshold', distanceMiles);

  return result('strong_fit', 'fits', distanceMiles);
}

module.exports = {
  BUDGET_THRESHOLDS,
  RRP_CUTOFF_YEAR,
  normalizeZip,
  isSupportedCountry,
  haversineMiles,
  normalizeCensusValues,
  evaluateLeadFit,
};
