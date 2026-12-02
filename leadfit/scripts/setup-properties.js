// Creates the LeadFit property group and the eight contact properties (spec
// section 7) in one test account. Idempotent: missing properties are created,
// existing ones are updated to the current definition, so it is safe to run again.
//
// Usage (from leadfit/, token set in this terminal only):
//   node scripts/setup-properties.js --portal 149903044

const { PROPERTY_GROUP, PROPERTY_DEFINITIONS } = require('../functions-src/lib/properties');
const { connect, run } = require('./lib/script-env');

const exists = async (call, path) => {
  try {
    await call('GET', path);
    return true;
  } catch (err) {
    if (err.status === 404) return false;
    throw err;
  }
};

run(async () => {
  const call = await connect('setup-properties.js');

  if (await exists(call, `/crm/v3/properties/contacts/groups/${PROPERTY_GROUP.name}`)) {
    console.log(`group    ${PROPERTY_GROUP.name}: exists`);
  } else {
    await call('POST', '/crm/v3/properties/contacts/groups', PROPERTY_GROUP);
    console.log(`group    ${PROPERTY_GROUP.name}: created`);
  }

  for (const definition of PROPERTY_DEFINITIONS) {
    if (await exists(call, `/crm/v3/properties/contacts/${definition.name}`)) {
      const { name, ...changes } = definition;
      await call('PATCH', `/crm/v3/properties/contacts/${name}`, changes);
      console.log(`property ${name}: updated`);
    } else {
      await call('POST', '/crm/v3/properties/contacts', definition);
      console.log(`property ${definition.name}: created`);
    }
  }
});
