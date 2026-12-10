import { supabase } from '../lib/supabaseClient';
import {
  cleanTextForMatch,
  isCoordInOperationalRegion,
} from '../lib/locationUtils';

const LOCKED_PINS_STORAGE_KEY = 'jpatricio_locked_map_pins_v1';
const LOCKED_PINS_TABLE = 'locais_mapa_travados';
const CACHE_TTL_MS = 60_000;

// Operational rectangle for strict Google Places API (New) text searches (RN + East CE)
const STRICT_RN_CE_RECT = {
  low: { latitude: -6.5, longitude: -39.0 },
  high: { latitude: -4.2, longitude: -36.0 },
};

let cloudTableStatus = 'unknown'; // 'unknown' | 'available' | 'missing'
let lastFetchAt = 0;
let memoryPinsCache = null;

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

function getGoogleMapsApiKey() {
  const fromEnv =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_MAPS_API_KEY
      ? String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY).trim()
      : '';
  if (fromEnv) return fromEnv;

  if (typeof document !== 'undefined') {
    const scripts = document.querySelectorAll('script[src*="maps.googleapis.com/maps/api/js"]');
    for (const s of scripts) {
      const m = String(s.src || '').match(/[?&]key=([^&]+)/i);
      if (m?.[1]) return decodeURIComponent(m[1]);
    }
  }
  return '';
}

export function loadLockedMapPinsLocal() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(LOCKED_PINS_STORAGE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const valid = {};
    for (const [key, item] of Object.entries(parsed)) {
      if (item && typeof item.lat === 'number' && typeof item.lng === 'number' && Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
        valid[key] = item;
      }
    }
    return valid;
  } catch {
    return {};
  }
}

export function saveLockedMapPinsLocal(pinsMap) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCKED_PINS_STORAGE_KEY, JSON.stringify(pinsMap || {}));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLockedPinsCloudStatus() {
  return cloudTableStatus;
}

/**
 * Loads permanently locked coordinates (Trava de Localização Exata).
 * Syncs once per 60s from Supabase `locais_mapa_travados` (ultra-low egress) with instant localStorage fallback.
 */
export async function fetchLockedMapPins({ force = false } = {}) {
  const localPins = loadLockedMapPinsLocal();
  const now = Date.now();

  if (!force && memoryPinsCache && now - lastFetchAt < CACHE_TTL_MS) {
    return { pins: memoryPinsCache, cloudSync: cloudTableStatus === 'available' };
  }

  if (cloudTableStatus === 'missing' && !force) {
    memoryPinsCache = localPins;
    lastFetchAt = now;
    return { pins: localPins, cloudSync: false };
  }

  try {
    const { data, error } = await supabase
      .from(LOCKED_PINS_TABLE)
      .select('location_key, label, lat, lng, formatted_address, locked_by, updated_at')
      .limit(500);

    if (error) {
      if (isMissingTableError(error)) {
        cloudTableStatus = 'missing';
      }
      memoryPinsCache = localPins;
      lastFetchAt = now;
      return { pins: localPins, cloudSync: false };
    }

    cloudTableStatus = 'available';
    const merged = { ...localPins };
    for (const row of data || []) {
      if (row?.location_key && typeof row.lat === 'number' && typeof row.lng === 'number') {
        merged[row.location_key] = {
          locationKey: row.location_key,
          label: row.label || row.location_key,
          lat: Number(row.lat),
          lng: Number(row.lng),
          formattedAddress: row.formatted_address || '',
          lockedBy: row.locked_by || 'Gestor',
          updatedAt: row.updated_at || new Date().toISOString(),
          cloudSynced: true,
        };
      }
    }

    saveLockedMapPinsLocal(merged);
    memoryPinsCache = merged;
    lastFetchAt = now;
    return { pins: merged, cloudSync: true };
  } catch {
    memoryPinsCache = localPins;
    lastFetchAt = now;
    return { pins: localPins, cloudSync: false };
  }
}

/**
 * Locks exact verified coordinates for a location key so auto-geocoding or presets can never misplace it.
 */
export async function saveLockedMapPin({
  locationKey,
  label,
  lat,
  lng,
  formattedAddress = '',
  lockedBy = 'Gestor',
}) {
  if (!locationKey || typeof lat !== 'number' || typeof lng !== 'number') {
    throw new Error('Coordenadas inválidas para travamento de pin.');
  }

  const normalizedPin = {
    locationKey: String(locationKey),
    label: String(label || locationKey).trim(),
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    formattedAddress: String(formattedAddress || '').trim(),
    lockedBy: String(lockedBy || 'Gestor').trim(),
    updatedAt: new Date().toISOString(),
    cloudSynced: false,
  };

  // Immediate local persistence
  const nextLocal = { ...loadLockedMapPinsLocal(), [normalizedPin.locationKey]: normalizedPin };
  saveLockedMapPinsLocal(nextLocal);
  memoryPinsCache = nextLocal;
  lastFetchAt = Date.now();

  if (cloudTableStatus === 'missing') {
    return { ok: true, cloudSynced: false, pin: normalizedPin, pins: nextLocal };
  }

  try {
    const { error } = await supabase
      .from(LOCKED_PINS_TABLE)
      .upsert(
        {
          location_key: normalizedPin.locationKey,
          label: normalizedPin.label,
          lat: normalizedPin.lat,
          lng: normalizedPin.lng,
          formatted_address: normalizedPin.formattedAddress || null,
          locked_by: normalizedPin.lockedBy,
          updated_at: normalizedPin.updatedAt,
        },
        { onConflict: 'location_key' }
      );

    if (error) {
      if (isMissingTableError(error)) {
        cloudTableStatus = 'missing';
      }
      return { ok: true, cloudSynced: false, pin: normalizedPin, pins: nextLocal };
    }

    cloudTableStatus = 'available';
    normalizedPin.cloudSynced = true;
    const syncedMap = { ...nextLocal, [normalizedPin.locationKey]: normalizedPin };
    saveLockedMapPinsLocal(syncedMap);
    memoryPinsCache = syncedMap;
    return { ok: true, cloudSynced: true, pin: normalizedPin, pins: syncedMap };
  } catch {
    return { ok: true, cloudSynced: false, pin: normalizedPin, pins: nextLocal };
  }
}

/**
 * Unlocks/removes a previously locked pin, returning it to automatic resolution.
 */
export async function removeLockedMapPin(locationKey) {
  if (!locationKey) return { ok: false, pins: loadLockedMapPinsLocal() };

  const nextLocal = { ...loadLockedMapPinsLocal() };
  delete nextLocal[locationKey];
  saveLockedMapPinsLocal(nextLocal);
  memoryPinsCache = nextLocal;
  lastFetchAt = Date.now();

  if (cloudTableStatus !== 'missing') {
    try {
      const { error } = await supabase
        .from(LOCKED_PINS_TABLE)
        .delete()
        .eq('location_key', locationKey);
      if (error && isMissingTableError(error)) {
        cloudTableStatus = 'missing';
      }
    } catch {
      // Keep local removal intact
    }
  }

  return { ok: true, pins: nextLocal };
}

/**
 * Searches a company/address strictly within the Mossoro/RN/CE operational corridor
 * using Google Places API (New) first (`locationRestriction`), then falling back to
 * a strictly guarded `google.maps.Geocoder` that rejects out-of-region and generic-city misfires.
 */
export async function searchPlaceStrictRN(query, { timeoutMs = 3500 } = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return null;

  // 1. Google Places API (New) with hard `locationRestriction` rectangle for RN/CE
  const apiKey = getGoogleMapsApiKey();
  if (apiKey && typeof fetch === 'function') {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.types',
        },
        body: JSON.stringify({
          textQuery: cleanQuery,
          languageCode: 'pt-BR',
          regionCode: 'BR',
          maxResultCount: 3,
          locationRestriction: { rectangle: STRICT_RN_CE_RECT },
        }),
        signal: controller?.signal,
      });

      if (res.ok) {
        const data = await res.json();
        const places = Array.isArray(data?.places) ? data.places : [];
        for (const p of places) {
          const coords = {
            lat: Number(p?.location?.latitude),
            lng: Number(p?.location?.longitude),
          };
          if (!isCoordInOperationalRegion(coords)) continue;

          // Avoid accepting generic city center when query clearly asked for a street or company
          const types = Array.isArray(p.types) ? p.types : [];
          const isOnlyCityLevel =
            types.length > 0 &&
            types.every((t) => ['locality', 'political', 'administrative_area_level_2'].includes(t));
          const queryNorm = cleanTextForMatch(cleanQuery);
          const asksSpecificPlace = queryNorm.split(' ').length >= 2 && !/^(mossoro|barauna|assu|apodi|tibau|grossos|areia branca)\b/.test(queryNorm);
          if (isOnlyCityLevel && asksSpecificPlace) continue;

          return {
            lat: coords.lat,
            lng: coords.lng,
            placeName: p.displayName?.text || '',
            formattedAddress: p.formattedAddress || '',
            source: 'google_places_new',
            precision: isOnlyCityLevel ? 'CITY_CENTER' : 'EXACT_PLACE',
          };
        }
      }
    } catch {
      // Fall through cleanly to bounded Geocoder
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // 2. Bounded Google Maps JS Geocoder fallback with strict precision & geofence guard
  if (typeof window !== 'undefined' && window.google?.maps?.Geocoder) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, timeoutMs);

      try {
        const geocoder = new window.google.maps.Geocoder();
        const bounds = new window.google.maps.LatLngBounds(
          { lat: STRICT_RN_CE_RECT.low.latitude, lng: STRICT_RN_CE_RECT.low.longitude },
          { lat: STRICT_RN_CE_RECT.high.latitude, lng: STRICT_RN_CE_RECT.high.longitude }
        );

        geocoder.geocode(
          {
            address: cleanQuery,
            region: 'BR',
            componentRestrictions: { country: 'BR' },
            bounds,
          },
          (results, status) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);

            if (status !== 'OK' || !Array.isArray(results) || results.length === 0) {
              resolve(null);
              return;
            }

            const top = results[0];
            const loc = top?.geometry?.location;
            if (!loc) {
              resolve(null);
              return;
            }

            const coords = { lat: loc.lat(), lng: loc.lng() };
            if (!isCoordInOperationalRegion(coords)) {
              resolve(null);
              return;
            }

            const locType = top.geometry?.location_type || '';
            const types = Array.isArray(top.types) ? top.types : [];
            const isGenericCityFallback =
              locType === 'APPROXIMATE' &&
              types.some((t) => t === 'locality' || t === 'administrative_area_level_2');

            // Reject imprecise generic city fallbacks (e.g. "Centro, Mossoró" resolving to Janduís - RN)
            if (isGenericCityFallback || (top.partial_match && locType === 'APPROXIMATE')) {
              resolve(null);
              return;
            }

            resolve({
              lat: coords.lat,
              lng: coords.lng,
              placeName: '',
              formattedAddress: top.formatted_address || '',
              source: 'google_geocoder_strict',
              precision: locType === 'ROOFTOP' || locType === 'RANGE_INTERPOLATED' ? 'EXACT_STREET' : 'AREA',
            });
          }
        );
      } catch {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      }
    });
  }

  return null;
}

export const LOCKED_PINS_SQL_SNIPPET = `CREATE TABLE IF NOT EXISTS public.locais_mapa_travados (
  location_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  formatted_address TEXT,
  locked_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.locais_mapa_travados ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all access" ON public.locais_mapa_travados;
CREATE POLICY "Allow all access" ON public.locais_mapa_travados FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.locais_mapa_travados TO anon, authenticated;
NOTIFY pgrst, 'reload schema';`;
