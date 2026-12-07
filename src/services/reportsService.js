import { supabase } from '../lib/supabaseClient';
import {
  LEGACY_SHEETS_WEBHOOK_URL,
  normalizeLegacyArchiveRows,
} from '../lib/legacyDeliveries';

const PAGE_SIZE = 1000;
const LEGACY_ARCHIVE_CACHE_KEY = 'jpatricio_legacy_archive_pre_v2_v2';
let memoryArchiveCache = null;
let inFlightArchivePromise = null;

/**
 * Fetches and caches the complete legacy Google Sheets archive (`deliveries` + `collections` pre-Sept 2026)
 * once per session so both Reports and Kanban past-week inspection share it without duplicate network calls.
 */
export async function fetchLegacyArchive(forceRefresh = false) {
  if (!forceRefresh && memoryArchiveCache) {
    return memoryArchiveCache;
  }

  if (!forceRefresh && typeof sessionStorage !== 'undefined') {
    try {
      const cachedRaw = sessionStorage.getItem(LEGACY_ARCHIVE_CACHE_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (
          parsed &&
          Array.isArray(parsed.deliveries) &&
          Array.isArray(parsed.collections) &&
          (parsed.deliveries.length > 0 || parsed.collections.length > 0)
        ) {
          memoryArchiveCache = parsed;
          return parsed;
        }
      }
    } catch {
      // Ignore storage error
    }
  }

  if (!forceRefresh && inFlightArchivePromise) {
    return inFlightArchivePromise;
  }

  inFlightArchivePromise = (async () => {
    try {
      const res = await fetch(LEGACY_SHEETS_WEBHOOK_URL, { redirect: 'follow' });
      if (!res.ok) {
        throw new Error(`Falha ao consultar histórico legado (${res.status})`);
      }

      const payload = await res.json();
      const rawRows = Array.isArray(payload)
        ? payload
        : payload?.deliveries || payload?.data || payload?.rows || [];
      const archive = normalizeLegacyArchiveRows(rawRows);

      memoryArchiveCache = archive;
      if (typeof sessionStorage !== 'undefined') {
        try {
          sessionStorage.setItem(LEGACY_ARCHIVE_CACHE_KEY, JSON.stringify(archive));
        } catch {
          // Ignore sessionStorage quota limits
        }
      }

      return archive;
    } finally {
      inFlightArchivePromise = null;
    }
  })();

  return inFlightArchivePromise;
}

/**
 * Fetches legacy pre-September 2026 deliveries from Google Sheets archive
 * so multi-month reports and past Kanban weeks include Mar-Sep 2026.
 */
export async function fetchAllHistoricalDeliveries(forceRefresh = false) {
  const archive = await fetchLegacyArchive(forceRefresh);
  return archive.deliveries || [];
}

/**
 * Fetches legacy pre-September 2026 collections from Google Sheets archive
 * for past-week Kanban inspection.
 */
export async function fetchAllHistoricalCollections(forceRefresh = false) {
  const archive = await fetchLegacyArchive(forceRefresh);
  return archive.collections || [];
}

/**
 * Fetches all romaneios and their nested romaneio_itens in pages.
 * Used by the Reports module so Kanban list queries stay lightweight.
 */
export async function fetchAllRomaneioItemsMap() {
  const byEntregaId = new Map();
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('romaneios')
      .select(`
        id,
        entrega_id,
        numero_romaneio,
        peso_total_kg,
        valor_total,
        observacoes,
        itens:romaneio_itens(
          id,
          romaneio_id,
          material_id,
          codigo_material,
          nome_material,
          unidade,
          quantidade,
          peso_unitario_kg,
          peso_total_kg,
          valor_unitario,
          valor_total
        )
      `)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw error;

    const rows = data || [];
    for (const rom of rows) {
      if (rom?.entrega_id !== undefined && rom?.entrega_id !== null) {
        const key = String(rom.entrega_id);
        const existing = byEntregaId.get(key);
        if (existing) {
          existing.itens = [...existing.itens, ...(rom.itens || [])];
        } else {
          byEntregaId.set(key, {
            ...rom,
            itens: Array.isArray(rom.itens) ? rom.itens : [],
          });
        }
      }
    }

    hasMore = rows.length === PAGE_SIZE;
    from += PAGE_SIZE;
  }

  return byEntregaId;
}

export const reportsService = {
  fetchAllRomaneioItemsMap,
  fetchLegacyArchive,
  fetchAllHistoricalDeliveries,
  fetchAllHistoricalCollections,
};

export default reportsService;

