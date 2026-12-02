// US ZIP -> coordinates. Primary source Zippopotam (ZIP centroid, free, no SLA);
// fallback Open-Meteo geocoding (city centroid, so lower precision).

const DEFAULT_TIMEOUT_MS = 4000;

async function fromZippopotam(zip, fetchImpl, timeoutMs) {
  const res = await fetchImpl(`https://api.zippopotam.us/us/${zip}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null; // 404 = unknown ZIP
  const data = await res.json();
  const place = data && Array.isArray(data.places) ? data.places[0] : null;
  if (!place) return null;
  const lat = Number(place.latitude);
  const lon = Number(place.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon, precision: 'zip', source: 'zippopotam' };
}

async function fromOpenMeteo(zip, fetchImpl, timeoutMs) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${zip}&count=1&country=US`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return null;
  const data = await res.json();
  const hit = data && Array.isArray(data.results) ? data.results[0] : null;
  // A name search can match something unrelated; accept it only if the place
  // actually lists this postcode.
  if (!hit || !Array.isArray(hit.postcodes) || !hit.postcodes.includes(zip)) return null;
  return { lat: hit.latitude, lon: hit.longitude, precision: 'city', source: 'open-meteo' };
}

/**
 * @param {string} zip normalized 5-digit ZIP
 * @returns {Promise<{lat:number, lon:number, precision:'zip'|'city', source:string}|null>}
 *          null when neither source knows the ZIP or both are unreachable.
 */
async function geocodeZip(zip, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (!zip) return null;
  try {
    const primary = await fromZippopotam(zip, fetchImpl, timeoutMs);
    if (primary) return primary;
  } catch (err) {
    console.warn(`Zippopotam failed for ${zip}: ${err.name}`);
  }
  try {
    return await fromOpenMeteo(zip, fetchImpl, timeoutMs);
  } catch (err) {
    console.warn(`Open-Meteo failed for ${zip}: ${err.name}`);
    return null;
  }
}

module.exports = { geocodeZip };
