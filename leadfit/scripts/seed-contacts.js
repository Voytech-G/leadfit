// Creates (or resets) fictional test contacts in one test account, one per
// Lead Fit rating, with the stored result cleared so each card starts in the
// "Not checked yet" state. Two sets, matching each account's office secrets:
//   qa   – office 80206 (Denver), 30-mile radius
//   prod – office 60614 (Chicago), 25-mile radius
// The prod set also contains Avery Collins (Denver 80220), a strong fit in QA,
// to show that the same lead rates differently when the office differs.
//
// Usage (from leadfit/, that account's token set in this terminal only):
//   node scripts/seed-contacts.js --portal 149903044 --set qa
//   node scripts/seed-contacts.js --portal 149912616 --set prod

const { connect, run } = require('./lib/script-env');

// example.com addresses never reach a real inbox.
const SEED_SETS = {
  qa: [
    // 80220 (Denver, ~2 mi): area median $739,600, above the kitchen line.
    { email: 'avery.collins@example.com', firstname: 'Avery', lastname: 'Collins', zip: '80220', leadfit_project_type: 'kitchen', expected: 'strong_fit' },
    // 80216 (Denver, ~3.5 mi): area median $392,500, below the $450,000 whole-home line; built 2005, so no RRP note.
    { email: 'jordan.reyes@example.com', firstname: 'Jordan', lastname: 'Reyes', zip: '80216', leadfit_project_type: 'whole_home', expected: 'check_budget' },
    // 80903 (Colorado Springs, ~62 mi): beyond the 30-mile radius.
    { email: 'morgan.blake@example.com', firstname: 'Morgan', lastname: 'Blake', zip: '80903', leadfit_project_type: 'bathroom', expected: 'out_of_area' },
    // 80201 (Denver PO boxes): geocodes, but the Census has no ZCTA for it.
    { email: 'riley.chen@example.com', firstname: 'Riley', lastname: 'Chen', zip: '80201', leadfit_project_type: 'basement', expected: 'no_data' },
  ],
  prod: [
    // 60657 (Lakeview, ~1 mi from 60614): area median $534,500, above the kitchen line.
    { email: 'taylor.brooks@example.com', firstname: 'Taylor', lastname: 'Brooks', zip: '60657', leadfit_project_type: 'kitchen', expected: 'strong_fit' },
    // 60629 (Chicago Lawn, ~11 mi): area median $236,300, below the $300,000 kitchen line.
    { email: 'casey.nowak@example.com', firstname: 'Casey', lastname: 'Nowak', zip: '60629', leadfit_project_type: 'kitchen', expected: 'check_budget' },
    // 61101 (Rockford, ~80 mi): beyond the 25-mile radius (area median $89,800, not used).
    { email: 'drew.patel@example.com', firstname: 'Drew', lastname: 'Patel', zip: '61101', leadfit_project_type: 'bathroom', expected: 'out_of_area' },
    // 60690 (Chicago PO boxes, ~8 mi): geocodes, but the Census has no ZCTA for it.
    { email: 'jamie.ortiz@example.com', firstname: 'Jamie', lastname: 'Ortiz', zip: '60690', leadfit_project_type: 'basement', expected: 'no_data' },
    // Same lead as in QA: ~900 mi from the Chicago office.
    { email: 'avery.collins@example.com', firstname: 'Avery', lastname: 'Collins', zip: '80220', leadfit_project_type: 'kitchen', expected: 'out_of_area' },
  ],
};

const CLEARED_RESULT = {
  leadfit_rating: '',
  leadfit_reason: '',
  leadfit_distance_miles: '',
  leadfit_area_median_home_value: '',
  leadfit_area_median_year_built: '',
  leadfit_rrp_flag: '',
  leadfit_checked_at: '',
};

function setFromArgs(argv) {
  const i = argv.indexOf('--set');
  const name = i >= 0 ? argv[i + 1] : undefined;
  if (!SEED_SETS[name]) throw new Error(`Pick a seed set: --set ${Object.keys(SEED_SETS).join(' or --set ')}`);
  return SEED_SETS[name];
}

run(async () => {
  const contacts = setFromArgs(process.argv);
  const call = await connect('seed-contacts.js');

  for (const { expected, ...fields } of contacts) {
    const properties = { ...fields, country: 'United States', ...CLEARED_RESULT };

    let existing = null;
    try {
      existing = await call('GET', `/crm/v3/objects/contacts/${encodeURIComponent(fields.email)}?idProperty=email`);
    } catch (err) {
      if (err.status !== 404) throw err;
    }

    if (existing) {
      await call('PATCH', `/crm/v3/objects/contacts/${existing.id}`, { properties });
      console.log(`reset   ${existing.id} ${fields.firstname} ${fields.lastname} (${fields.zip}) -> expect ${expected}`);
    } else {
      const created = await call('POST', '/crm/v3/objects/contacts', { properties });
      console.log(`created ${created.id} ${fields.firstname} ${fields.lastname} (${fields.zip}) -> expect ${expected}`);
    }
  }
});
