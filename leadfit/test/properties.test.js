// Unit tests for the property definitions and the result -> property mapping.
const test = require('node:test');
const assert = require('node:assert/strict');

const { PROPERTY_DEFINITIONS, PROJECT_TYPES, toContactProperties } = require('../functions-src/lib/properties');
const { BUDGET_THRESHOLDS } = require('../functions-src/lib/leadfit-core');

test('eight properties, all in the leadfit group, with unique leadfit_ names', () => {
  assert.equal(PROPERTY_DEFINITIONS.length, 8);
  const names = PROPERTY_DEFINITIONS.map((p) => p.name);
  assert.equal(new Set(names).size, 8);
  for (const p of PROPERTY_DEFINITIONS) {
    assert.equal(p.groupName, 'leadfit');
    assert.match(p.name, /^leadfit_[a-z_]+$/);
  }
});

test('project type options match the budget thresholds', () => {
  assert.deepEqual([...PROJECT_TYPES].sort(), Object.keys(BUDGET_THRESHOLDS).sort());
});

test('toContactProperties writes the seven result properties', () => {
  const props = toContactProperties(
    { rating: 'strong_fit', reason: 'fits', distanceMiles: 2.1, medianHomeValue: 739600, medianYearBuilt: 1954, rrpFlag: true },
    '2026-12-01T17:08:22.951Z',
  );
  assert.deepEqual(props, {
    leadfit_rating: 'strong_fit',
    leadfit_reason: 'fits',
    leadfit_distance_miles: '2.1',
    leadfit_area_median_home_value: '739600',
    leadfit_area_median_year_built: '1954',
    leadfit_rrp_flag: 'true',
    leadfit_checked_at: '2026-12-01T17:08:22.951Z',
  });
  assert.equal('leadfit_project_type' in props, false);
});

test('toContactProperties clears evidence the new result does not have', () => {
  const props = toContactProperties(
    { rating: 'no_data', reason: 'missing_zip', distanceMiles: null, medianHomeValue: null, medianYearBuilt: undefined, rrpFlag: false },
    '2026-12-01T00:00:00.000Z',
  );
  assert.equal(props.leadfit_distance_miles, '');
  assert.equal(props.leadfit_area_median_home_value, '');
  assert.equal(props.leadfit_area_median_year_built, '');
  assert.equal(props.leadfit_rrp_flag, 'false');
});
