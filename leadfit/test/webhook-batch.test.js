const test = require('node:test');
const assert = require('node:assert/strict');
const { contactIdsToRate, rateWebhookBatch } = require('../functions-src/lib/webhook-batch');

const created = (objectId, extra = {}) => ({ subscriptionType: 'object.creation', objectTypeId: '0-1', objectId, ...extra });
const changed = (objectId, propertyName) => ({
  subscriptionType: 'object.propertyChange',
  objectTypeId: '0-1',
  objectId,
  propertyName,
  propertyValue: 'x',
});

test('picks contact creations and input property changes, deduped', () => {
  const events = [
    created(1),
    created(1, { attemptNumber: 1 }), // duplicate delivery
    changed(2, 'zip'),
    changed(2, 'leadfit_project_type'),
    changed(3, 'country'),
    changed(4, 'leadfit_rating'), // our own result write: must not trigger a loop
    changed(5, 'lastname'),
    { subscriptionType: 'object.creation', objectTypeId: '0-3', objectId: 6 }, // a deal
    { subscriptionType: 'object.creation', objectTypeId: '0-1' }, // no ID
    null,
  ];
  assert.deepEqual(contactIdsToRate(events), ['1', '2', '3']);
  assert.deepEqual(contactIdsToRate(undefined), []);
});

// Fake world: Denver office 80206, two leads nearby, one far away, one without ZIP.
const PLACES = {
  80206: { lat: 39.7331, lon: -104.9524, precision: 'zip' },
  80220: { lat: 39.7312, lon: -104.9126, precision: 'zip' },
  80903: { lat: 38.8339, lon: -104.8214, precision: 'zip' },
};
const AREAS = new Map([
  ['80220', { medianHomeValue: 739600, medianYearBuilt: 1954, homeValueTopCoded: false, yearBuiltFloor: false }],
  ['80903', { medianHomeValue: 300000, medianYearBuilt: 1970, homeValueTopCoded: false, yearBuiltFloor: false }],
]);

function fakeDeps(contacts) {
  const calls = { read: [], geocode: [], census: [], update: [] };
  return {
    calls,
    deps: {
      settings: { officeZip: '80206', radiusMiles: 30 },
      readContacts: async (ids, properties) => {
        calls.read.push({ ids, properties });
        return contacts.filter((c) => ids.includes(c.id));
      },
      geocodeZip: async (zip) => {
        calls.geocode.push(zip);
        return PLACES[zip] || null;
      },
      fetchAreaData: async (zips) => {
        calls.census.push(zips);
        return new Map(zips.filter((z) => AREAS.has(z)).map((z) => [z, AREAS.get(z)]));
      },
      updateContacts: async (inputs) => {
        calls.update.push(inputs);
      },
      now: () => new Date('2026-12-02T20:00:00Z'),
    },
  };
}

test('rates a batch with one read, one Census request and one update', async () => {
  const contacts = [
    { id: '1', properties: { zip: '80220', country: 'United States', leadfit_project_type: 'kitchen' } },
    { id: '2', properties: { zip: '80220-1234', country: '', leadfit_project_type: 'bathroom' } },
    { id: '3', properties: { zip: '80903', country: 'US', leadfit_project_type: 'kitchen' } },
    { id: '4', properties: { zip: null, country: null, leadfit_project_type: null } },
  ];
  const { deps, calls } = fakeDeps(contacts);
  const events = [created(1), created(2), changed(3, 'zip'), created(4), created(4), created(99)];

  const summary = await rateWebhookBatch(events, deps);

  assert.equal(calls.read.length, 1);
  assert.deepEqual(calls.read[0].ids, ['1', '2', '3', '4', '99']);
  assert.deepEqual(calls.census, [['80220', '80903']]); // each ZIP once, one request
  assert.deepEqual(calls.geocode.sort(), ['80206', '80220', '80903']);
  assert.equal(calls.update.length, 1);

  const byId = Object.fromEntries(calls.update[0].map((i) => [i.id, i.properties]));
  assert.equal(byId['1'].leadfit_rating, 'strong_fit');
  assert.equal(byId['2'].leadfit_rating, 'strong_fit');
  assert.equal(byId['3'].leadfit_rating, 'out_of_area');
  assert.equal(byId['4'].leadfit_rating, 'no_data');
  assert.equal(byId['1'].leadfit_checked_at, '2026-12-02T20:00:00.000Z');
  assert.equal('99' in byId, false); // deleted contact: nothing to write

  assert.deepEqual(summary, {
    events: 6,
    contacts: 5,
    updated: 4,
    ratings: { strong_fit: 2, out_of_area: 1, no_data: 1 },
  });
});

test('a replayed batch writes the same result again (idempotent)', async () => {
  const contacts = [{ id: '1', properties: { zip: '80220', country: 'US', leadfit_project_type: 'kitchen' } }];
  const { deps, calls } = fakeDeps(contacts);
  await rateWebhookBatch([created(1)], deps);
  await rateWebhookBatch([created(1, { attemptNumber: 1 })], deps);
  assert.deepEqual(calls.update[0], calls.update[1]);
});

test('a batch without relevant events touches nothing', async () => {
  const { deps, calls } = fakeDeps([]);
  const summary = await rateWebhookBatch([changed(1, 'lastname')], deps);
  assert.deepEqual(summary, { events: 1, contacts: 0, updated: 0, ratings: {} });
  assert.deepEqual(calls, { read: [], geocode: [], census: [], update: [] });
});

test('non-US leads are not geocoded or sent to the Census', async () => {
  const contacts = [{ id: '1', properties: { zip: '80220', country: 'Canada', leadfit_project_type: 'kitchen' } }];
  const { deps, calls } = fakeDeps(contacts);
  await rateWebhookBatch([created(1)], deps);
  assert.deepEqual(calls.geocode, ['80206']);
  assert.deepEqual(calls.census, []);
  assert.equal(calls.update[0][0].properties.leadfit_rating, 'no_data');
});
