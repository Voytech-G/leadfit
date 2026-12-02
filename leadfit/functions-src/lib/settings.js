// Company settings come from secrets (functions cannot read config profile
// variables at runtime). Set per account with: hs secret add <NAME> --account <id>

const { normalizeZip } = require('./leadfit-core');

class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SettingsError';
  }
}

function readSettings(env = process.env) {
  const officeZip = normalizeZip(env.OFFICE_ZIP);
  if (!officeZip) throw new SettingsError('OFFICE_ZIP secret is missing or not a 5-digit US ZIP');

  const radiusMiles = Number(env.SERVICE_RADIUS_MILES);
  if (!(Number.isFinite(radiusMiles) && radiusMiles > 0)) {
    throw new SettingsError('SERVICE_RADIUS_MILES secret is missing or not a positive number');
  }

  return {
    officeZip,
    radiusMiles,
    environment: env.LEADFIT_ENV || 'unknown',
    censusApiKey: env.CENSUS_API_KEY || '',
  };
}

module.exports = { SettingsError, readSettings };
