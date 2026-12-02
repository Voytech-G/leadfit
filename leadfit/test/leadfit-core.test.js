// Unit tests for the pure Lead Fit rating logic. Run from leadfit/: node --test
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeZip,
  isSupportedCountry,
  haversineMiles,
  normalizeCensusValues,
  evaluateLeadFit,
  BUDGET_THRESHOLDS,
} = require('../functions-src/lib/leadfit-core');

const DENVER_OFFICE = { lat: 39.7331, lon: -104.9524 }; // ZIP 80206
const NEAR_LEAD = { lat: 39.7312, lon: -104.9126, precision: 'zip' }; // ~2 mi east
const FAR_LEAD = { lat: 39.1911, lon: -106.8175, precision: 'zip' }; // Aspen, ~110 mi

const baseInput = () => ({
  country: 'United States',
  zip: '80220',
  projectType: 'kitchen',
  office: DENVER_OFFICE,
  lead: NEAR_LEAD,
  radiusMiles: 30,
  census: { medianHomeValue: 650000, medianYearBuilt: 1985 },
});

test('normalizeZip keeps 5 digits, trims ZIP+4, rejects the rest', () => {
  assert.equal(normalizeZip('80206'), '80206');
  assert.equal(normalizeZip(' 80206-1234 '), '80206');
  assert.equal(normalizeZip('802061234'), '80206');
  assert.equal(normalizeZip('8020'), null);
  assert.equal(normalizeZip('ABCDE'), null);
  assert.equal(normalizeZip(''), null);
  assert.equal(normalizeZip(undefined), null);
});

test('isSupportedCountry accepts empty and US spellings only', () => {
  for (const ok of [undefined, null, '', '  ', 'US', 'usa', 'United States', 'united states of america']) {
    assert.equal(isSupportedCountry(ok), true, `expected supported: ${ok}`);
  }
  for (const bad of ['Canada', 'CA', 'Poland', 'UK']) {
    assert.equal(isSupportedCountry(bad), false, `expected unsupported: ${bad}`);
  }
});

test('haversineMiles matches a known distance', () => {
  // Denver (80206) to Aspen (81611) is about 105-115 miles in a straight line.
  const d = haversineMiles(DENVER_OFFICE, FAR_LEAD);
  assert.ok(d > 100 && d < 120, `got ${d}`);
  assert.equal(haversineMiles(DENVER_OFFICE, DENVER_OFFICE), 0);
});

test('normalizeCensusValues handles annotation codes, top-code and floor', () => {
  assert.deepEqual(normalizeCensusValues({ medianHomeValue: '892200', medianYearBuilt: '1965' }), {
    medianHomeValue: 892200,
    homeValueTopCoded: false,
    medianYearBuilt: 1965,
    yearBuiltFloor: false,
  });
  assert.deepEqual(normalizeCensusValues({ medianHomeValue: '-666666666', medianYearBuilt: '-999999999' }), {
    medianHomeValue: null,
    homeValueTopCoded: false,
    medianYearBuilt: null,
    yearBuiltFloor: false,
  });
  assert.deepEqual(normalizeCensusValues({ medianHomeValue: '2000001', medianYearBuilt: '1939' }), {
    medianHomeValue: 2000000,
    homeValueTopCoded: true,
    medianYearBuilt: 1939,
    yearBuiltFloor: true,
  });
  // ACS 2023 returned 1938 for 80903 and 60623: still the "1939 or earlier" bucket.
  assert.equal(normalizeCensusValues({ medianHomeValue: '420000', medianYearBuilt: '1938' }).yearBuiltFloor, true);
  assert.equal(normalizeCensusValues({ medianHomeValue: '420000', medianYearBuilt: '1940' }).yearBuiltFloor, false);
  assert.deepEqual(normalizeCensusValues({ medianHomeValue: null, medianYearBuilt: 'abc' }), {
    medianHomeValue: null,
    homeValueTopCoded: false,
    medianYearBuilt: null,
    yearBuiltFloor: false,
  });
});

test('step 1: non-US country -> no_data / unsupported_country', () => {
  const r = evaluateLeadFit({ ...baseInput(), country: 'Canada' });
  assert.equal(r.rating, 'no_data');
  assert.equal(r.reason, 'unsupported_country');
});

test('step 2: missing or invalid ZIP -> no_data / missing_zip', () => {
  for (const zip of [undefined, '', '123']) {
    const r = evaluateLeadFit({ ...baseInput(), zip });
    assert.equal(r.rating, 'no_data');
    assert.equal(r.reason, 'missing_zip');
  }
});

test('step 3: lead or office not geocoded -> no_data / geocode_failed', () => {
  assert.equal(evaluateLeadFit({ ...baseInput(), lead: null }).reason, 'geocode_failed');
  assert.equal(evaluateLeadFit({ ...baseInput(), office: null }).reason, 'geocode_failed');
});

test('step 4: beyond radius -> out_of_area, even with missing project type', () => {
  const r = evaluateLeadFit({ ...baseInput(), lead: FAR_LEAD, projectType: undefined });
  assert.equal(r.rating, 'out_of_area');
  assert.equal(r.reason, 'outside_service_area');
  assert.ok(r.distanceMiles > 100);
});

test('step 5: missing or unknown project type -> no_data, distance still shown', () => {
  for (const projectType of [undefined, '', 'garage']) {
    const r = evaluateLeadFit({ ...baseInput(), projectType });
    assert.equal(r.rating, 'no_data');
    assert.equal(r.reason, 'missing_project_type');
    assert.equal(typeof r.distanceMiles, 'number');
  }
});

test('step 6: no Census values -> no_data / area_data_unavailable, distance still shown', () => {
  for (const census of [null, { medianHomeValue: null, medianYearBuilt: 1970 }]) {
    const r = evaluateLeadFit({ ...baseInput(), census });
    assert.equal(r.rating, 'no_data');
    assert.equal(r.reason, 'area_data_unavailable');
    assert.equal(typeof r.distanceMiles, 'number');
  }
});

test('step 7: area median below the project threshold -> check_budget', () => {
  const r = evaluateLeadFit({
    ...baseInput(),
    projectType: 'addition',
    census: { medianHomeValue: BUDGET_THRESHOLDS.addition - 1, medianYearBuilt: 1990 },
  });
  assert.equal(r.rating, 'check_budget');
  assert.equal(r.reason, 'area_value_below_threshold');
});

test('step 8: in area with enough area value -> strong_fit', () => {
  const r = evaluateLeadFit({
    ...baseInput(),
    census: { medianHomeValue: BUDGET_THRESHOLDS.kitchen, medianYearBuilt: 1990 },
  });
  assert.equal(r.rating, 'strong_fit');
  assert.equal(r.reason, 'fits');
  assert.equal(r.precision, 'zip');
});

test('RRP flag: before 1978 only, independent of the rating', () => {
  const at = (year) => evaluateLeadFit({ ...baseInput(), census: { medianHomeValue: 650000, medianYearBuilt: year } });
  assert.equal(at(1977).rrpFlag, true);
  assert.equal(at(1978).rrpFlag, false);
  assert.equal(at(null).rrpFlag, false);
  const outOfArea = evaluateLeadFit({ ...baseInput(), lead: FAR_LEAD, census: { medianHomeValue: 650000, medianYearBuilt: 1950 } });
  assert.equal(outOfArea.rating, 'out_of_area');
  assert.equal(outOfArea.rrpFlag, true);
});

test('invalid radius is a configuration error, not a rating', () => {
  assert.throws(() => evaluateLeadFit({ ...baseInput(), radiusMiles: Number.NaN }), /SERVICE_RADIUS_MILES/);
  assert.throws(() => evaluateLeadFit({ ...baseInput(), radiusMiles: 0 }), /SERVICE_RADIUS_MILES/);
});
