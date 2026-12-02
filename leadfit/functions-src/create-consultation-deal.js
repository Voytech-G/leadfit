// Private function called by the Lead Fit card: books a design consultation
// as a deal in the default pipeline, associated to the contact.

const { createDealForContact, describeHubSpotError, HubSpotApiError } = require('./lib/hubspot');
const { captureError } = require('./lib/telemetry');

const PROJECT_LABELS = {
  bathroom: 'Bathroom',
  kitchen: 'Kitchen',
  basement: 'Basement',
  addition: 'Addition',
  whole_home: 'Whole-home',
};

function badRequest(error) {
  return { statusCode: 400, body: { ok: false, error } };
}

exports.main = async (context) => {
  const { contactId, amount, projectType, contactName } = context.parameters || {};

  if (!contactId || !/^\d+$/.test(String(contactId))) return badRequest('Missing contact ID.');
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return badRequest('Enter an estimated budget greater than 0.');

  const who = (contactName && String(contactName).trim()) || `Contact ${contactId}`;
  const what = PROJECT_LABELS[projectType] || 'Remodel';
  const dealname = `Design consultation: ${who} (${what})`;

  try {
    const dealId = await createDealForContact({ contactId, dealname, amount: Math.round(value) });
    return { statusCode: 200, body: { ok: true, dealId, dealname } };
  } catch (err) {
    const status = err instanceof HubSpotApiError ? err.status : 500;
    console.error(`create_consultation_deal failed: ${err.name} ${status}: ${err.detail || err.message}`);
    await captureError(err, { functionName: 'create_consultation_deal', tags: { status: String(status) } });
    return { statusCode: status, body: { ok: false, error: describeHubSpotError(status) } };
  }
};
