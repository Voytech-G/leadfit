// The LeadFit contact properties (spec section 7): their definitions for
// scripts/setup-properties.js and the mapping from a Lead Fit result to the
// values get_lead_fit writes back to the contact.

const PROPERTY_GROUP = { name: 'leadfit', label: 'LeadFit', displayOrder: -1 };

const PROJECT_TYPE_OPTIONS = [
  { value: 'kitchen', label: 'Kitchen' },
  { value: 'bathroom', label: 'Bathroom' },
  { value: 'basement', label: 'Basement' },
  { value: 'addition', label: 'Addition' },
  { value: 'whole_home', label: 'Whole-home' },
];

const RATING_OPTIONS = [
  { value: 'strong_fit', label: 'Strong fit' },
  { value: 'check_budget', label: 'Check budget' },
  { value: 'out_of_area', label: 'Out of area' },
  { value: 'no_data', label: 'No data' },
];

const withOrder = (options) => options.map((o, i) => ({ ...o, displayOrder: i }));

const PROPERTY_DEFINITIONS = [
  {
    name: 'leadfit_project_type',
    label: 'LeadFit project type',
    description: 'What the lead wants to remodel. Set by a form or the sales rep; drives the budget threshold.',
    type: 'enumeration',
    fieldType: 'select',
    formField: true,
    options: withOrder(PROJECT_TYPE_OPTIONS),
  },
  {
    name: 'leadfit_rating',
    label: 'LeadFit rating',
    description: 'Written by the LeadFit app.',
    type: 'enumeration',
    fieldType: 'select',
    options: withOrder(RATING_OPTIONS),
  },
  {
    name: 'leadfit_reason',
    label: 'LeadFit reason code',
    description: 'Written by the LeadFit app: machine reason code behind the rating.',
    type: 'string',
    fieldType: 'text',
  },
  {
    name: 'leadfit_distance_miles',
    label: 'LeadFit distance (miles)',
    description: 'Written by the LeadFit app: straight-line miles from the office ZIP to the lead ZIP.',
    type: 'number',
    fieldType: 'number',
  },
  {
    name: 'leadfit_area_median_home_value',
    label: 'LeadFit area median home value',
    description: 'Written by the LeadFit app: US Census ACS median home value for the lead ZIP area (2,000,000 means $2M or more).',
    type: 'number',
    fieldType: 'number',
    showCurrencySymbol: true,
  },
  {
    name: 'leadfit_area_median_year_built',
    label: 'LeadFit area median year built',
    description: 'Written by the LeadFit app: US Census ACS median year built for the lead ZIP area (1939 means 1939 or earlier).',
    type: 'number',
    fieldType: 'number',
    // A year, so no thousands separator ("1954", not "1,954").
    numberDisplayHint: 'unformatted',
  },
  {
    name: 'leadfit_rrp_flag',
    label: 'LeadFit pre-1978 area (RRP)',
    description: 'Written by the LeadFit app: the area median year built is before 1978, so check the house for EPA RRP lead-safe rules.',
    type: 'bool',
    fieldType: 'booleancheckbox',
    options: [
      { value: 'true', label: 'Yes', displayOrder: 0 },
      { value: 'false', label: 'No', displayOrder: 1 },
    ],
  },
  {
    name: 'leadfit_checked_at',
    label: 'LeadFit checked at',
    description: 'Written by the LeadFit app: when the rating was last calculated.',
    type: 'datetime',
    fieldType: 'date',
  },
].map((p) => ({ groupName: PROPERTY_GROUP.name, ...p }));

const PROJECT_TYPES = PROJECT_TYPE_OPTIONS.map((o) => o.value);

// Empty string clears a value HubSpot already stores, so a recheck never leaves
// stale evidence from an earlier result next to the new rating.
const orEmpty = (value) => (value === null || value === undefined ? '' : String(value));

function toContactProperties(result, checkedAt) {
  return {
    leadfit_rating: result.rating,
    leadfit_reason: result.reason,
    leadfit_distance_miles: orEmpty(result.distanceMiles),
    leadfit_area_median_home_value: orEmpty(result.medianHomeValue),
    leadfit_area_median_year_built: orEmpty(result.medianYearBuilt),
    leadfit_rrp_flag: result.rrpFlag ? 'true' : 'false',
    leadfit_checked_at: checkedAt,
  };
}

module.exports = { PROPERTY_GROUP, PROPERTY_DEFINITIONS, PROJECT_TYPES, toContactProperties };
