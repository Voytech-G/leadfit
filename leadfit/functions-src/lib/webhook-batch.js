// Rates every contact named in one webhook delivery (up to 100 events).
// No direct I/O: the HubSpot, geocoding and Census calls are passed in, so the
// whole flow can be unit tested with fakes.
//
// Idempotent by design: it reads each contact's CURRENT values and overwrites
// the result properties, so a duplicate or retried delivery writes the same
// result again. No event store is needed.

const { evaluateLeadFit, normalizeZip, isSupportedCountry } = require('./leadfit-core');
const { toContactProperties } = require('./properties');

const CONTACT_TYPE_ID = '0-1';

// Changing one of these can change the rating. Our own writes only touch the
// leadfit_* RESULT properties, which are not subscribed, so there is no loop.
const INPUT_PROPERTIES = ['zip', 'country', 'leadfit_project_type'];

function contactIdsToRate(events) {
  const ids = new Set();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || String(e.objectTypeId) !== CONTACT_TYPE_ID) continue;
    const relevant =
      e.subscriptionType === 'object.creation' ||
      (e.subscriptionType === 'object.propertyChange' && INPUT_PROPERTIES.includes(e.propertyName));
    const id = String(e.objectId ?? '');
    if (relevant && /^\d+$/.test(id)) ids.add(id);
  }
  return [...ids];
}

/**
 * @param {object[]} events webhook payload
 * @param {object} deps
 * @param {{officeZip:string, radiusMiles:number}} deps.settings
 * @param {(ids:string[], properties:string[]) => Promise<{id:string, properties:object}[]>} deps.readContacts
 * @param {(zip:string) => Promise<object|null>} deps.geocodeZip
 * @param {(zips:string[]) => Promise<Map<string, object>>} deps.fetchAreaData
 * @param {(inputs:{id:string, properties:object}[]) => Promise<void>} deps.updateContacts
 * @param {() => Date} [deps.now]
 */
async function rateWebhookBatch(events, deps) {
  const { settings, readContacts, geocodeZip, fetchAreaData, updateContacts, now = () => new Date() } = deps;

  const ids = contactIdsToRate(events);
  if (ids.length === 0) return { events: events.length, contacts: 0, updated: 0, ratings: {} };

  // Deleted or merged-away contacts are simply missing from the answer.
  const contacts = await readContacts(ids, INPUT_PROPERTIES);
  const leads = contacts.map((c) => {
    const props = c.properties || {};
    const zip = normalizeZip(props.zip);
    return { id: c.id, props, zip, canLookUp: Boolean(zip) && isSupportedCountry(props.country) };
  });

  // Every ZIP once: office and leads geocoded in parallel, all areas in ONE Census request.
  const leadZips = [...new Set(leads.filter((l) => l.canLookUp).map((l) => l.zip))];
  const [office, places, areaData] = await Promise.all([
    geocodeZip(settings.officeZip),
    Promise.all(leadZips.map(async (zip) => [zip, await geocodeZip(zip)])),
    leadZips.length ? fetchAreaData(leadZips) : new Map(),
  ]);
  const placeByZip = new Map(places);

  const checkedAt = now().toISOString();
  const ratings = {};
  const inputs = leads.map((l) => {
    const result = evaluateLeadFit({
      country: l.props.country,
      zip: l.props.zip,
      projectType: l.props.leadfit_project_type || '',
      office,
      lead: l.canLookUp ? placeByZip.get(l.zip) || null : null,
      radiusMiles: settings.radiusMiles,
      census: (l.canLookUp && areaData.get(l.zip)) || null,
    });
    ratings[result.rating] = (ratings[result.rating] || 0) + 1;
    return { id: l.id, properties: toContactProperties(result, checkedAt) };
  });

  if (inputs.length) await updateContacts(inputs);
  return { events: events.length, contacts: ids.length, updated: inputs.length, ratings };
}

module.exports = { CONTACT_TYPE_ID, INPUT_PROPERTIES, contactIdsToRate, rateWebhookBatch };
