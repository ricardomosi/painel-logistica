function extractCoordinatesFromUrl(url) {
  if (!url) return null;
  const match = String(url).match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (match) return { lat: parseFloat(match[1]), lng: parseFloat(match[2]) };

  const qMatch = String(url).match(/(?:q|ll|query|destination)=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (qMatch) return { lat: parseFloat(qMatch[1]), lng: parseFloat(qMatch[2]) };

  return null;
}

const GEOCODE_CACHE_KEY = 'jpatricio_geocode_cache_v2';
const SHORT_MAPS_CACHE_KEY = 'jpatricio_short_maps_cache_v1';

// Operational corridor covering RN, CE, PB and PE (prevents corrupted GPS like US/South-Brazil misfires)
export const OPERATIONAL_REGION_BOUNDS = {
  minLat: -8.5,
  maxLat: -2.5,
  minLng: -41.5,
  maxLng: -34.0,
};

export function isCoordInOperationalRegion(coords) {
  if (!coords || typeof coords.lat !== 'number' || typeof coords.lng !== 'number') return false;
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return false;
  return (
    coords.lat >= OPERATIONAL_REGION_BOUNDS.minLat &&
    coords.lat <= OPERATIONAL_REGION_BOUNDS.maxLat &&
    coords.lng >= OPERATIONAL_REGION_BOUNDS.minLng &&
    coords.lng <= OPERATIONAL_REGION_BOUNDS.maxLng
  );
}

export function haversineDistanceKm(a, b) {
  if (!a || !b) return Infinity;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// Verified Mossoro/RN & regional industrial clients, neighborhoods, districts & cities.
// Specific recurrent industrial clients come first so they don't collapse into generic districts.
export const KNOWN_LOCATIONS = [
  // Verified recurrent clients & industrial poles (Google Places API New verified)
  {
    key: 'clc',
    label: 'CLC Construtora — Alto do Sumaré',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.240674,
    lng: -37.332147,
    patterns: ['clc', 'clc construtora'],
  },
  {
    key: 'ebs',
    label: 'EBS Perfurações — Distrito Industrial',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.13272,
    lng: -37.343965,
    patterns: ['ebs', 'ebs perfuracoes', 'ebs perfuracao'],
  },
  {
    key: 'engepetrol',
    label: 'Engepetrol — Distrito Industrial',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.132495,
    lng: -37.345173,
    patterns: ['engepetrol'],
  },
  {
    key: 'sal-garca',
    label: 'Refinaria Sal Garça — Distrito Industrial',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.126211,
    lng: -37.342405,
    patterns: ['sal garca', 'refinaria de sal garca'],
  },
  {
    key: 'ciocaju',
    label: 'Ciocaju — Distrito Industrial Santa Júlia',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.118696,
    lng: -37.342018,
    patterns: ['ciocaju'],
  },
  {
    key: 'ultra-minerios',
    label: 'Ultra Minérios — RN-015 km 12',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.140605,
    lng: -37.467199,
    patterns: ['ultra minerios', 'fabrica ultra minerios'],
  },
  {
    key: 'batista-torneiro',
    label: 'Batista Torneiro — Alto da Conceição',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.200848,
    lng: -37.347738,
    patterns: ['batista torneiro'],
  },
  {
    key: 'agricola-famosa',
    label: 'Agrícola Famosa — Tibau/RN',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -4.870011,
    lng: -37.333265,
    patterns: ['agricola famosa', 'fazenda famosa'],
  },
  {
    key: 'lm-serralheria',
    label: 'LM Serralheria — Mossoró/RN',
    category: 'Cliente / Polo',
    isSpecificEntity: true,
    verified: false,
    lat: -5.1905,
    lng: -37.3522,
    patterns: ['lm serralheria'],
  },
  {
    key: 'piquiri',
    label: 'Salina Piquiri — Mossoró/RN',
    category: 'Salina / Polo',
    isSpecificEntity: true,
    verified: true,
    lat: -5.086774,
    lng: -37.186489,
    patterns: ['salina piquiri', 'piquiri'],
  },

  // Mossoro/RN neighborhoods & industrial districts (verified coordinates)
  {
    key: 'santa-julia',
    label: 'Santa Júlia — Distrito Industrial',
    category: 'Distrito Industrial',
    verified: true,
    lat: -5.13272,
    lng: -37.3445,
    patterns: ['santa julia', 'dehuel vieira diniz', 'deuel vieira', 'industrial dehuel'],
  },
  {
    key: 'nova-betania',
    label: 'Nova Betânia — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.178574,
    lng: -37.366126,
    patterns: ['nova betania', 'rj9g+68f'],
  },
  {
    key: 'alto-da-conceicao',
    label: 'Alto da Conceição — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.201144,
    lng: -37.350356,
    patterns: ['alto da conceicao', 'alberto maranhao'],
  },
  {
    key: 'bom-jesus',
    label: 'Bom Jesus — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.229623,
    lng: -37.353115,
    patterns: ['bom jesus', 'josefa xavier'],
  },
  {
    key: 'abolicao',
    label: 'Abolição — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.158089,
    lng: -37.364025,
    patterns: ['abolicao', 'abel coelho'],
  },
  {
    key: 'centro-mossoro',
    label: 'Centro — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.191664,
    lng: -37.342314,
    patterns: ['centro, mossoro', 'centro - mossoro'],
  },
  {
    key: 'passagem-de-pedras',
    label: 'Passagem de Pedras — Mossoró/RN',
    category: 'Zona Rural',
    verified: true,
    lat: -5.155749,
    lng: -37.285845,
    patterns: ['passagem de pedra', 'passagem de pedras'],
  },
  {
    key: 'santo-antonio',
    label: 'Santo Antônio — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.184292,
    lng: -37.346676,
    patterns: ['santo antonio'],
  },
  {
    key: 'dom-jaime',
    label: 'Dom Jaime Câmara — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.229529,
    lng: -37.318161,
    patterns: ['dom jaime', 'vinte e quatro', 'costa e silva'],
  },
  {
    key: 'sumare',
    label: 'Alto do Sumaré — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.231982,
    lng: -37.326608,
    patterns: ['sumare'],
  },
  {
    key: 'paredoes',
    label: 'Paredões — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.183683,
    lng: -37.334532,
    patterns: ['paredoes'],
  },
  {
    key: 'aeroporto',
    label: 'Aeroporto — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.192574,
    lng: -37.362968,
    patterns: ['aeroporto'],
  },
  {
    key: 'santa-delmira',
    label: 'Santa Delmira — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.147924,
    lng: -37.362247,
    patterns: ['santa delmira'],
  },
  {
    key: 'alto-de-sao-manoel',
    label: 'Alto de São Manoel — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.213424,
    lng: -37.333956,
    patterns: ['alto de sao manoel', 'alto sao manoel'],
  },
  {
    key: 'redencao',
    label: 'Redenção — Mossoró/RN',
    category: 'Bairro',
    verified: true,
    lat: -5.140764,
    lng: -37.348762,
    patterns: ['redencao'],
  },

  // Regional cities (RN / CE)
  {
    key: 'barauna',
    label: 'Baraúna — RN',
    category: 'Município',
    verified: true,
    lat: -5.079335,
    lng: -37.617164,
    patterns: ['barauna', 'baraunas'],
  },
  {
    key: 'assu',
    label: 'Assú — RN',
    category: 'Município',
    verified: true,
    lat: -5.575593,
    lng: -36.915023,
    patterns: ['assu', 'acu -', 'frutilandia', 'madre cistina', 'madre cristina'],
  },
  {
    key: 'tibau',
    label: 'Tibau — RN',
    category: 'Município',
    verified: true,
    lat: -4.83766,
    lng: -37.255687,
    patterns: ['tibau'],
  },
  {
    key: 'areia-branca',
    label: 'Areia Branca — RN',
    category: 'Município',
    verified: true,
    lat: -4.95247,
    lng: -37.12792,
    patterns: ['areia branca'],
  },
  {
    key: 'grossos',
    label: 'Grossos — RN',
    category: 'Município',
    verified: true,
    lat: -4.981091,
    lng: -37.162382,
    patterns: ['grossos'],
  },
  {
    key: 'porto-do-mangue',
    label: 'Porto do Mangue — RN',
    category: 'Município',
    verified: true,
    lat: -5.068227,
    lng: -36.779941,
    patterns: ['porto do mangue'],
  },
  {
    key: 'upanema',
    label: 'Upanema — RN',
    category: 'Município',
    verified: true,
    lat: -5.640801,
    lng: -37.258219,
    patterns: ['upanema'],
  },
  {
    key: 'apodi',
    label: 'Apodi — RN',
    category: 'Município',
    verified: true,
    lat: -5.662248,
    lng: -37.798869,
    patterns: ['apodi'],
  },
  {
    key: 'serra-do-mel',
    label: 'Serra do Mel — RN',
    category: 'Município',
    verified: true,
    lat: -5.1704,
    lng: -37.040234,
    patterns: ['serra do mel'],
  },
  {
    key: 'dix-sept',
    label: 'Gov. Dix-Sept Rosado — RN',
    category: 'Município',
    verified: true,
    lat: -5.458565,
    lng: -37.522196,
    patterns: ['dix-sept', 'dix sept'],
  },
  {
    key: 'limoeiro-do-norte',
    label: 'Limoeiro do Norte — CE',
    category: 'Município',
    verified: true,
    lat: -5.146729,
    lng: -38.096477,
    patterns: ['limoeiro'],
  },
  {
    key: 'russas',
    label: 'Russas — CE',
    category: 'Município',
    verified: true,
    lat: -4.941419,
    lng: -37.976262,
    patterns: ['russas'],
  },
  {
    key: 'aracati',
    label: 'Aracati — CE',
    category: 'Município',
    verified: true,
    lat: -4.561215,
    lng: -37.768857,
    patterns: ['aracati'],
  },
  {
    key: 'quixere',
    label: 'Quixeré — CE',
    category: 'Município',
    verified: true,
    lat: -5.072829,
    lng: -37.989486,
    patterns: ['quixere'],
  },
];

export function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function cleanTextForMatch(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[*_`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripUrlsForPatternMatch(str) {
  return String(str || '').replace(/https?:\/\/[^\s<>"')]+/gi, ' ');
}

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PATTERN_REGEX_CACHE = new Map();

function matchesPatternSafely(normalizedText, pattern) {
  if (!normalizedText || !pattern) return false;
  let re = PATTERN_REGEX_CACHE.get(pattern);
  if (!re) {
    // Word/token boundaries prevent random hashes or partial substrings from misfiring
    re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(pattern)}(?:$|[^a-z0-9])`);
    PATTERN_REGEX_CACHE.set(pattern, re);
  }
  return re.test(normalizedText);
}

function findMatchingKnownLocation(rawText) {
  const norm = cleanTextForMatch(stripUrlsForPatternMatch(rawText));
  if (!norm) return null;
  return KNOWN_LOCATIONS.find((loc) => loc.patterns.some((p) => matchesPatternSafely(norm, p))) || null;
}

export function isShortMapsUrl(val) {
  if (!val) return false;
  const s = String(val).trim().toLowerCase();
  return s.includes('maps.app.goo.gl') || s.includes('goo.gl/maps') || s.includes('g.co/maps');
}

export function extractFirstShortMapsUrl(val) {
  if (!val) return null;
  const m = String(val).match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps)\/[^\s<>"')]+/i);
  return m ? m[0].trim() : null;
}

export function isHttpUrl(val) {
  if (!val) return false;
  return /^https?:\/\//i.test(String(val).trim());
}

function parseDmsCoordinate(deg, min, sec, hemi) {
  const decimal = parseFloat(deg) + parseFloat(min) / 60 + parseFloat(sec) / 3600;
  const h = String(hemi || '').toUpperCase();
  return h === 'S' || h === 'W' || h === 'O' ? -decimal : decimal;
}

/**
 * Extracts explicit coordinates from Google Maps URLs, DMS strings, "(GPS: lat, lng)", or raw "lat, lng" strings.
 */
export function extractCoordinates(val) {
  if (!val) return null;
  const str = String(val).trim();

  const fromUrl = extractCoordinatesFromUrl(str);
  if (fromUrl) return fromUrl;

  const dataParam = str.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (dataParam) {
    return { lat: parseFloat(dataParam[1]), lng: parseFloat(dataParam[2]) };
  }

  // DMS format e.g. 5°13'18.5"S 37°17'40.3"W
  const dms = str.match(
    /(\d{1,2})\s*[°º]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*["″]?\s*([NS])\s*[,;\s]+(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*["″]?\s*([WEOLweol])/i
  );
  if (dms) {
    return {
      lat: Number(parseDmsCoordinate(dms[1], dms[2], dms[3], dms[4]).toFixed(6)),
      lng: Number(parseDmsCoordinate(dms[5], dms[6], dms[7], dms[8]).toFixed(6)),
    };
  }

  // Matches raw "lat, lng" or tagged "(GPS: -5.172960, -37.333125)"
  const embedded = str.match(/(?:GPS:\s*)?(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/i);
  if (embedded) {
    const lat = parseFloat(embedded[1]);
    const lng = parseFloat(embedded[2]);
    if (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }

  return null;
}

/**
 * Builds an accurate Google Maps directions URL prioritizing exact extracted coordinates
 * (or cached resolved short links) so drivers/managers never get routed to an ambiguous text match.
 */
export function buildGoogleMapsDirectionsUrl(endereco, resolvedShortLinks = null) {
  const raw = String(endereco || '').trim();
  if (!raw) return 'https://www.google.com/maps';
  const coords = extractCoordinates(raw);
  if (coords && isCoordInOperationalRegion(coords)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}`;
  }
  const shortUrl = extractFirstShortMapsUrl(raw);
  if (shortUrl) {
    const entry = resolvedShortLinks?.[shortUrl];
    if (entry?.ok && typeof entry.lat === 'number' && typeof entry.lng === 'number') {
      return `https://www.google.com/maps/dir/?api=1&destination=${entry.lat},${entry.lng}`;
    }
    return shortUrl;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(raw)}`;
}

/**
 * Formats an address for clean visual presentation on Kanban cards:
 * - Hides noisy inline "(GPS: lat, lng)" technical coordinates while retaining a GPS readiness flag.
 * - Replaces legacy raw `maps.app.goo.gl/...` short URLs when resolved in cache.
 */
export function formatAddressForDisplay(endereco, resolvedShortLinks = null) {
  const raw = String(endereco || '').trim();
  if (!raw) return { text: '', hasExactGps: false, isPendingShortLink: false };

  const directCoords = extractCoordinates(raw);
  const hasDirectCoords = Boolean(directCoords && isCoordInOperationalRegion(directCoords));
  const shortUrl = extractFirstShortMapsUrl(raw);
  const resolvedEntry = shortUrl && resolvedShortLinks ? resolvedShortLinks[shortUrl] : null;

  if (shortUrl && resolvedEntry?.ok && typeof resolvedEntry.lat === 'number' && typeof resolvedEntry.lng === 'number') {
    const merged = formatResolvedAddressForForm(raw, resolvedEntry);
    const cleaned = merged.replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '').trim();
    return {
      text: cleaned || `${resolvedEntry.lat.toFixed(5)}, ${resolvedEntry.lng.toFixed(5)}`,
      hasExactGps: true,
      isPendingShortLink: false,
    };
  }

  const strippedGps = raw.replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '').trim();
  return {
    text: strippedGps || raw,
    hasExactGps: hasDirectCoords,
    isPendingShortLink: Boolean(shortUrl && !resolvedEntry?.ok),
  };
}

/**
 * Merges human-readable resolved address & exact GPS coords with any manual notes
 * the operator originally typed alongside the shortened link.
 */
export function formatResolvedAddressForForm(originalText, resolved) {
  if (!resolved || typeof resolved.lat !== 'number' || typeof resolved.lng !== 'number') {
    return originalText || '';
  }
  const orig = String(originalText || '').trim();
  const strippedNotes = orig
    .replace(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps)\/[^\s<>"')]+/gi, '')
    .replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '')
    .replace(/\n{2,}/g, '\n')
    .trim();

  const coordTag = `(GPS: ${resolved.lat.toFixed(6)}, ${resolved.lng.toFixed(6)})`;
  const mainAddress = String(resolved.formattedAddress || '').trim();

  // If formattedAddress is only coords and user had descriptive notes, keep notes + GPS
  const isAddrOnlyCoords = /^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(mainAddress);
  if (strippedNotes && isAddrOnlyCoords) {
    return `${strippedNotes} ${coordTag}`;
  }
  if (!mainAddress) {
    return strippedNotes ? `${strippedNotes} ${coordTag}` : coordTag;
  }
  if (strippedNotes && !cleanTextForMatch(mainAddress).includes(cleanTextForMatch(strippedNotes.split('\n')[0]))) {
    return `${mainAddress} ${coordTag}\nObs: ${strippedNotes}`;
  }
  return `${mainAddress} ${coordTag}`;
}

/**
 * Title-cases a normalized Portuguese location name cleanly.
 */
function formatLocationDisplay(raw) {
  const cleaned = String(raw || '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Endereço não informado';
  if (cleaned.length <= 4) return cleaned.toUpperCase();

  const lowercaseWords = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no']);
  return cleaned
    .toLowerCase()
    .split(' ')
    .map((word, idx) => {
      if (idx > 0 && lowercaseWords.has(word)) return word;
      if (word === 'rn' || word === 'ce' || word === 'pb' || word === 'pe') return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function buildSmartGeocodeQuery(rawAddress) {
  const cleaned = String(rawAddress || '')
    .replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '')
    .replace(/\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  const norm = cleanTextForMatch(cleaned);
  const alreadyHasStateOrOtherCity =
    /(?:^|[\s,\-/])(rn|ce|pb|pe|brasil|brazil|ceara|paraiba|pernambuco|rio grande do norte)(?:$|[\s,\-/])/.test(norm) ||
    /(?:^|[\s,\-/])(natal|fortaleza|recife|joao pessoa|caico|cruzeta|quixere|limoeiro|russas|aracati|barauna|assu|apodi|areia branca|grossos|tibau|porto do mangue|serra do mel|upanema|pau dos ferros|macau|guamare|mossoro)(?:$|[\s,\-/])/.test(norm);

  if (alreadyHasStateOrOtherCity) {
    return norm.includes('brasil') || norm.includes('brazil') ? cleaned : `${cleaned}, Brasil`;
  }
  return `${cleaned}, Mossoró - RN, Brasil`;
}

function buildExactGpsEntry({ coords, rawAddress, rawClient, resolvedShort = null }) {
  const gridKey = `gps:${coords.lat.toFixed(3)},${coords.lng.toFixed(3)}`;
  const stripped = String(rawAddress || '')
    .replace(/https?:\/\/[^\s<>"')]+/gi, '')
    .replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '')
    .replace(/\n+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  let displayLabel = '';
  if (resolvedShort) {
    const shortRegion = [resolvedShort.road || resolvedShort.neighborhood, resolvedShort.city]
      .filter(Boolean)
      .join(' — ');
    displayLabel = shortRegion || resolvedShort.formattedAddress || '';
  }
  if (!displayLabel && stripped) {
    const parts = stripped.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 3) {
      displayLabel = `${parts[0]} — ${parts.slice(2, 4).join(', ')}`;
    } else {
      displayLabel = stripped;
    }
  }
  if (!displayLabel && rawClient) {
    displayLabel = `${rawClient} (GPS Exato)`;
  }
  if (!displayLabel) {
    displayLabel = `Ponto GPS (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`;
  }

  return {
    key: gridKey,
    label: formatLocationDisplay(displayLabel).slice(0, 72),
    category: resolvedShort ? 'Link GPS Expandido' : 'Coordenada GPS Exata',
    rawAddress,
    isEmpty: false,
    isShortUrl: false,
    explicitCoords: coords,
    presetCoords: null,
    presetVerified: true,
    hasInvalidCoords: false,
    geocodeQuery: null,
  };
}

/**
 * Classifies and normalizes a delivery's address/location for reporting and mapping.
 * Accepts optional `resolvedShortLinks` dictionary mapping short Google Maps URLs -> resolved coords/address.
 * Guarantees:
 * - Out-of-region / corrupted coordinates (e.g. outside RN/CE/PB/PE corridor) are rejected safely.
 * - Valid explicit GPS coordinates are preserved at their real location instead of collapsing into
 *   generic neighborhood/city hubs or hijacking a hub's center.
 * - Short URL hashes never falsely trigger keyword patterns.
 */
export function normalizeDeliveryLocation(delivery, resolvedShortLinks = null) {
  const rawAddress = String(delivery?.endereco || '').trim();
  const rawClient = String(delivery?.cliente || '').trim();

  if (!rawAddress) {
    return {
      key: 'sem-endereco',
      label: 'Endereço não informado',
      category: 'Sem Local',
      rawAddress: '',
      isEmpty: true,
      isShortUrl: false,
      explicitCoords: null,
      presetCoords: null,
      presetVerified: false,
      hasInvalidCoords: false,
      geocodeQuery: null,
    };
  }

  const rawExplicitCoords = extractCoordinates(rawAddress);
  const hasInvalidCoords = Boolean(rawExplicitCoords && !isCoordInOperationalRegion(rawExplicitCoords));
  const explicitCoords = rawExplicitCoords && !hasInvalidCoords ? rawExplicitCoords : null;

  const shortUrl = extractFirstShortMapsUrl(rawAddress);
  const shortUrlFlag = Boolean(shortUrl || isShortMapsUrl(rawAddress));
  const resolvedShort = shortUrl && resolvedShortLinks ? resolvedShortLinks[shortUrl] : null;
  const httpUrl = isHttpUrl(rawAddress);

  // 1. Expanded short Google Maps URL with valid in-region coordinates
  if (resolvedShort && resolvedShort.ok && typeof resolvedShort.lat === 'number' && typeof resolvedShort.lng === 'number') {
    const resolvedCoords = { lat: resolvedShort.lat, lng: resolvedShort.lng };
    if (isCoordInOperationalRegion(resolvedCoords)) {
      const entityMatch = findMatchingKnownLocation(
        `${resolvedShort.formattedAddress || ''} ${rawAddress} ${rawClient}`
      );
      // Group under a specific recurrent industrial client only if the GPS pin actually sits near that entity (<= 2.5 km)
      if (
        entityMatch?.isSpecificEntity &&
        haversineDistanceKm(resolvedCoords, { lat: entityMatch.lat, lng: entityMatch.lng }) <= 2.5
      ) {
        return {
          key: entityMatch.key,
          label: entityMatch.label,
          category: entityMatch.category,
          rawAddress,
          isEmpty: false,
          isShortUrl: false,
          explicitCoords: resolvedCoords,
          presetCoords: { lat: entityMatch.lat, lng: entityMatch.lng },
          presetVerified: Boolean(entityMatch.verified),
          hasInvalidCoords: false,
          geocodeQuery: null,
        };
      }

      // Preserve exact GPS pin instead of collapsing distinct locations onto a generic city/neighborhood center
      return buildExactGpsEntry({ coords: resolvedCoords, rawAddress, rawClient, resolvedShort });
    }
  }

  // 2. Unexpanded short Google Maps URL or raw HTTP link without valid explicit coordinates
  if (shortUrlFlag || (httpUrl && !explicitCoords)) {
    // Only match clean non-URL text (address notes + client) using word boundaries so URL hashes never misfire
    const matchedTextFirst = findMatchingKnownLocation(`${stripUrlsForPatternMatch(rawAddress)} ${rawClient}`);
    if (matchedTextFirst) {
      return {
        key: matchedTextFirst.key,
        label: matchedTextFirst.label,
        category: matchedTextFirst.category,
        rawAddress,
        isEmpty: false,
        isShortUrl: shortUrlFlag,
        explicitCoords: null,
        presetCoords: { lat: matchedTextFirst.lat, lng: matchedTextFirst.lng },
        presetVerified: Boolean(matchedTextFirst.verified),
        hasInvalidCoords,
        geocodeQuery: null,
      };
    }

    return {
      key: 'link-maps-curto',
      label: 'Link Google Maps (URL curta)',
      category: 'Link GPS',
      rawAddress,
      shortUrl: shortUrl || rawAddress,
      isEmpty: false,
      isShortUrl: shortUrlFlag,
      explicitCoords: null,
      presetCoords: null,
      presetVerified: false,
      hasInvalidCoords,
      geocodeQuery: null,
    };
  }

  // 3. Valid in-region explicit GPS coordinates in the address field
  if (explicitCoords) {
    const matchedEntity = findMatchingKnownLocation(`${rawAddress} ${rawClient}`);
    if (
      matchedEntity?.isSpecificEntity &&
      haversineDistanceKm(explicitCoords, { lat: matchedEntity.lat, lng: matchedEntity.lng }) <= 2.5
    ) {
      return {
        key: matchedEntity.key,
        label: matchedEntity.label,
        category: matchedEntity.category,
        rawAddress,
        isEmpty: false,
        isShortUrl: false,
        explicitCoords,
        presetCoords: { lat: matchedEntity.lat, lng: matchedEntity.lng },
        presetVerified: Boolean(matchedEntity.verified),
        hasInvalidCoords: false,
        geocodeQuery: null,
      };
    }

    // Keep exact GPS coordinate independent so it never collapses into or hijacks a generic neighborhood/city hub
    return buildExactGpsEntry({ coords: explicitCoords, rawAddress, rawClient });
  }

  // 4. Textual address matching verified regional hubs / industrial clients / neighborhoods / cities
  const addrNorm = cleanTextForMatch(rawAddress);
  const matched = findMatchingKnownLocation(rawAddress);

  if (matched) {
    return {
      key: matched.key,
      label: matched.label,
      category: matched.category,
      rawAddress,
      isEmpty: false,
      isShortUrl: false,
      explicitCoords: null,
      presetCoords: { lat: matched.lat, lng: matched.lng },
      presetVerified: Boolean(matched.verified),
      hasInvalidCoords,
      geocodeQuery: buildSmartGeocodeQuery(rawAddress),
    };
  }

  // 5. Heuristic for generic operational notes vs real addresses
  if (
    addrNorm.includes('aguardando') ||
    addrNorm.includes('enviado para') ||
    addrNorm.includes('enviado via whats') ||
    addrNorm.includes('terca feira') ||
    addrNorm.includes('segunda') ||
    addrNorm.includes('retirar')
  ) {
    const fallbackClient = findMatchingKnownLocation(`${rawAddress} ${rawClient}`);
    if (fallbackClient) {
      return {
        key: fallbackClient.key,
        label: fallbackClient.label,
        category: fallbackClient.category,
        rawAddress,
        isEmpty: false,
        isShortUrl: false,
        explicitCoords: null,
        presetCoords: { lat: fallbackClient.lat, lng: fallbackClient.lng },
        presetVerified: Boolean(fallbackClient.verified),
        hasInvalidCoords,
        geocodeQuery: null,
      };
    }
    return {
      key: `obs:${addrNorm.slice(0, 32)}`,
      label: formatLocationDisplay(rawAddress),
      category: 'Observação de Rota',
      rawAddress,
      isEmpty: false,
      isShortUrl: false,
      explicitCoords: null,
      presetCoords: null,
      presetVerified: false,
      hasInvalidCoords,
      geocodeQuery: null,
    };
  }

  // 6. Standard street / company / reference address grouping
  const cleanDisplay = rawAddress.replace(/\s*\(GPS:\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\)/gi, '').trim();
  const firstLine = cleanDisplay.split('\n').filter(Boolean)[0] || cleanDisplay;
  const parts = firstLine.split(',').map((p) => p.trim()).filter(Boolean);
  let canonicalText = firstLine;
  if (parts.length >= 3) {
    canonicalText = parts.slice(2).join(', ');
  } else if (parts.length === 2 && /^\d+/.test(parts[1])) {
    canonicalText = parts[0];
  }

  const key = `addr:${cleanTextForMatch(canonicalText).slice(0, 48)}`;
  const hasStreetKeywords = /\b(rua|av|avenida|travessa|rodovia|br-|rn-|estrada|sitio|fazenda|lote|quadra|bairro)\b/.test(addrNorm);

  return {
    key,
    label: formatLocationDisplay(canonicalText),
    category: hasStreetKeywords ? 'Endereço Urbano/Rodovia' : 'Local / Referência',
    rawAddress,
    isEmpty: false,
    isShortUrl: false,
    explicitCoords: null,
    presetCoords: null,
    presetVerified: false,
    hasInvalidCoords,
    geocodeQuery: buildSmartGeocodeQuery(rawAddress),
  };
}

export function loadGeocodeCache() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(GEOCODE_CACHE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    // Filter out any corrupted or out-of-region cached entries automatically
    const clean = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && isCoordInOperationalRegion(v)) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveGeocodeCache(cache) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore quota errors
  }
}

export function loadShortMapsCache() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(SHORT_MAPS_CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveShortMapsCache(cache) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SHORT_MAPS_CACHE_KEY, JSON.stringify(cache || {}));
  } catch {
    // Ignore storage quota errors
  }
}
