// Private function called by the Lead Fit card: rates the current contact and
// writes the result to its leadfit_* properties.
//
// Parameters: contactId (required), projectType (optional; when the rep picks
// a project type in the card, it is saved to leadfit_project_type too).

const { evaluateLeadFit, normalizeZip, isSupportedCountry } = require('./lib/leadfit-core');
const { geocodeZip } = require('./lib/geo');
const { fetchAreaData, CensusConfigError } = require('./lib/census');
const { readSettings, SettingsError } = require('./lib/settings');
const { updateContact, describeHubSpotError, HubSpotApiError } = require('./lib/hubspot');
const { PROJECT_TYPES, toContactProperties } = require('./lib/properties');
const { captureError } = require('./lib/telemetry');

exports.main = async (context) => {
  const parameters = context.parameters || {};
  const props = context.propertiesToSend || {};
  const contactId = String(parameters.contactId || '');

  if (!/^\d+$/.test(contactId)) {
    return { statusCode: 400, body: { ok: false, error: 'Missing contact ID.' } };
  }
  const pickedType = PROJECT_TYPES.includes(parameters.projectType) ? parameters.projectType : null;

  try {
    const settings = readSettings();
    const zip = normalizeZip(props.zip);
    const projectType = pickedType || props.leadfit_project_type || '';
    const canLookUpLead = Boolean(zip) && isSupportedCountry(props.country);

    // Independent lookups run in parallel to stay well inside the 15 s limit.
    const [office, lead, areaData] = await Promise.all([
      geocodeZip(settings.officeZip),
      canLookUpLead ? geocodeZip(zip) : null,
      canLookUpLead ? fetchAreaData([zip], settings.censusApiKey) : new Map(),
    ]);

    const census = (zip && areaData.get(zip)) || null;
    const result = evaluateLeadFit({
      country: props.country,
      zip: props.zip,
      projectType,
      office,
      lead,
      radiusMiles: settings.radiusMiles,
      census,
    });
    const checkedAt = new Date().toISOString();

    const properties = toContactProperties(result, checkedAt);
    if (pickedType) properties.leadfit_project_type = pickedType;

    // The rating is still useful to the rep when saving fails, so the card gets
    // both: the result and a warning that it was not stored on the record.
    let saveError = null;
    try {
      await updateContact(contactId, properties);
    } catch (err) {
      const status = err instanceof HubSpotApiError ? err.status : 500;
      console.error(`get_lead_fit could not save contact ${contactId}: ${err.name} ${status}: ${err.detail || err.message}`);
      saveError = describeHubSpotError(status);
      await captureError(err, { functionName: 'get_lead_fit', tags: { step: 'save', status: String(status) } });
    }

    return {
      statusCode: 200,
      body: {
        ok: true,
        saved: saveError === null,
        saveError,
        result: {
          ...result,
          projectType: projectType || null,
          radiusMiles: settings.radiusMiles,
          homeValueTopCoded: census ? census.homeValueTopCoded : false,
          yearBuiltFloor: census ? census.yearBuiltFloor : false,
          checkedAt,
        },
      },
    };
  } catch (err) {
    console.error(`get_lead_fit failed: ${err.name}: ${err.message}`);
    const isSetup = err instanceof SettingsError || err instanceof CensusConfigError;
    await captureError(err, { functionName: 'get_lead_fit', tags: { step: isSetup ? 'setup' : 'check' } });
    return {
      statusCode: 500,
      body: {
        ok: false,
        error: isSetup
          ? `LeadFit is not fully set up: ${err.message}.`
          : 'Lead Fit could not be checked right now. Try again in a moment.',
      },
    };
  }
};
