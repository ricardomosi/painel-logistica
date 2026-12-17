import React, { useState, useMemo, useEffect, useRef } from 'react';
import KanbanColumn from './KanbanColumn';
import MobileWeekNav from './MobileWeekNav';
import { useLogistics } from '../../contexts/LogisticsContext';
import { buildScheduledColumnValue, groupItemsByWeekColumns } from '../../lib/kanbanWeekUtils';
import { mergeHistoricalAndLiveRecords } from '../../lib/legacyDeliveries';
import { extractFirstShortMapsUrl, loadShortMapsCache } from '../../lib/locationUtils';
import { resolveShortMapsUrlsBatch } from '../../services/mapsLinkService';

// Pre-Supabase v2 cutover week boundary (2026-09-07..2026-09-12 week starts 2026-09-07)
const PRE_CUTOVER_KANBAN_THRESHOLD_MS = new Date(2026, 8, 13, 23, 59, 59, 999).getTime();

export default function KanbanBoard({ weekNav, type = 'entrega' }) {
  const { 
    filteredDeliveries, 
    filteredCollections,
    filteredHistoricalDeliveries,
    filteredHistoricalCollections,
    historicalLoading,
    historicalLoaded,
    historicalError,
    ensureHistoricalArchiveLoaded,
    moveDeliveryColumn, 
    moveCollectionColumn, 
    loading 
  } = useLogistics();

  const { columns, weekStart, weekEnd, isFiveByTwo, weekRelation, formattedWeekRange, goToCurrentWeek } = weekNav;
  const [mobileActiveColumnKey, setMobileActiveColumnKey] = useState('atualizacoes');
  const [shortMapsCache, setShortMapsCache] = useState(() => loadShortMapsCache());
  const attemptedShortUrlsRef = useRef(new Set());

  // Reset mobile active column if navigating from a historical 6x1 Saturday tab to a 5x2 Mon–Fri week
  useEffect(() => {
    if (!columns.some((c) => c.key === mobileActiveColumnKey)) {
      setMobileActiveColumnKey('atualizacoes');
    }
  }, [columns, mobileActiveColumnKey]);

  const isPreCutoverPastWeek = Boolean(
    weekRelation === 'past' &&
    weekStart instanceof Date &&
    weekStart.getTime() <= PRE_CUTOVER_KANBAN_THRESHOLD_MS
  );

  // Lazy-load the legacy Google Sheets archive (10/03-07/09/2026) when inspecting historical weeks
  useEffect(() => {
    if (isPreCutoverPastWeek && !historicalLoaded && !historicalLoading) {
      ensureHistoricalArchiveLoaded();
    }
  }, [isPreCutoverPastWeek, historicalLoaded, historicalLoading, ensureHistoricalArchiveLoaded]);

  const liveItems = type === 'entrega' ? filteredDeliveries : filteredCollections;
  const historicalItems = type === 'entrega' ? filteredHistoricalDeliveries : filteredHistoricalCollections;
  const items = useMemo(() => {
    const cleanLive = Array.isArray(liveItems) ? liveItems.filter(Boolean) : [];
    if (!isPreCutoverPastWeek) return cleanLive;
    return mergeHistoricalAndLiveRecords(cleanLive, historicalItems);
  }, [liveItems, historicalItems, isPreCutoverPastWeek]);

  // Compute items per column using unified past / current / future week grouping rules
  const itemsByColumn = useMemo(() => {
    return groupItemsByWeekColumns({
      items,
      type,
      weekStart,
      weekEnd,
    });
  }, [items, type, weekStart, weekEnd]);

  // Background expansion for visible cards that still store shortened maps.app.goo.gl URLs
  useEffect(() => {
    const visibleItems = Object.values(itemsByColumn).flat();
    const pendingUrls = [];
    for (const card of visibleItems) {
      const shortUrl = extractFirstShortMapsUrl(card?.endereco);
      if (shortUrl && !shortMapsCache?.[shortUrl]?.ok && !attemptedShortUrlsRef.current.has(shortUrl)) {
        pendingUrls.push(shortUrl);
      }
    }

    const batch = Array.from(new Set(pendingUrls)).slice(0, 15);
    if (batch.length === 0) return undefined;

    let cancelled = false;
    batch.forEach((u) => attemptedShortUrlsRef.current.add(u));

    resolveShortMapsUrlsBatch(batch).then((updated) => {
      if (!cancelled && updated) {
        setShortMapsCache(updated);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [itemsByColumn, shortMapsCache]);

  const itemCounts = useMemo(() => {
    const counts = {};
    Object.keys(itemsByColumn).forEach(k => {
      counts[k] = itemsByColumn[k].length;
    });
    return counts;
  }, [itemsByColumn]);

  const handleDropItem = (itemId, targetColumnKey) => {
    if (String(itemId).startsWith('legacy-')) return;
    const id = Number(itemId);
    if (!Number.isFinite(id) || isNaN(id)) return;
    const targetCol = columns.find(c => c.key === targetColumnKey);
    const targetDateStr = targetCol?.fullDateStr || null;
    const nextColumnVal = targetDateStr
      ? buildScheduledColumnValue(targetColumnKey, targetDateStr)
      : targetColumnKey;

    if (type === 'entrega') {
      moveDeliveryColumn(id, nextColumnVal);
    } else {
      moveCollectionColumn(id, nextColumnVal);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[400px]">
        <svg className="animate-spin h-12 w-12 text-[#00D4FF] mb-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
        <span className="text-white font-semibold tracking-widest text-sm uppercase">Sincronizando Sistema...</span>
        <span className="text-slate-400 text-[10px] mt-2 text-center max-w-xs uppercase">Carregando dados da nuvem</span>
      </div>
    );
  }

  const atualizacoesCol = columns.find(c => c.key === 'atualizacoes') || { key: 'atualizacoes', label: 'Atualizações', isStatic: true };
  const weekDaysCols = columns.filter(c => c.key !== 'atualizacoes');

  return (
    <div className="flex-1 flex flex-col overflow-hidden w-full h-full relative z-0">
      {weekRelation && weekRelation !== 'current' && (
        <div
          id="week-context-banner"
          className={`shrink-0 px-3 sm:px-5 py-1.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 border-b ${
            weekRelation === 'past'
              ? 'bg-amber-950/90 border-amber-500/40 text-amber-100'
              : 'bg-sky-950/90 border-cyan-500/40 text-cyan-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-sm shrink-0">
              {weekRelation === 'past' ? 'history' : 'event_upcoming'}
            </span>
            <span className="truncate">
              {weekRelation === 'past'
                ? isPreCutoverPastWeek
                  ? historicalLoading
                    ? `Carregando arquivo histórico de ${formattedWeekRange} (Google Sheets)...`
                    : historicalError
                      ? `Falha ao carregar histórico pré-Set/26: ${historicalError}`
                      : `Arquivo histórico (${formattedWeekRange}) — exibindo ${type === 'coleta' ? 'coletas' : 'entregas'} de Mar–Set/26 em modo consulta.`
                  : `Histórico da semana passada (${formattedWeekRange}${isFiveByTwo ? ' • Escala 5x2' : ' • Escala 6x1 Seg–Sáb'}) — exibindo ${type === 'coleta' ? 'coletas' : 'entregas'} registradas nesta semana.`
                : `Planejamento futuro (${formattedWeekRange} • Escala 5x2 Seg–Sex) — exibindo agendamentos marcados para esta semana.`}
            </span>
          </div>
          <button
            id="btn-banner-current-week"
            type="button"
            onClick={goToCurrentWeek}
            className="px-2.5 py-0.5 rounded-[4px] bg-white/15 hover:bg-white/25 border border-white/25 text-[11px] font-bold text-white transition-colors shrink-0 cursor-pointer"
          >
            Voltar para Semana Atual
          </button>
        </div>
      )}

      {/* Mobile Week Day Tabs */}
      <MobileWeekNav
        columns={columns}
        activeColumnKey={mobileActiveColumnKey}
        onSelectColumn={setMobileActiveColumnKey}
        itemCounts={itemCounts}
      />

      {/* DESKTOP: 7 Columns Horizontal Kanban with divider */}
      <div 
        id="kanban-view" 
        className="h-full hidden lg:flex lg:flex-row lg:gap-2 xl:gap-2 overflow-y-auto lg:overflow-visible no-scrollbar p-3 pb-4 transition-opacity duration-500"
      >
        {/* Inbox / Atualizações Column */}
        <KanbanColumn
          column={atualizacoesCol}
          items={itemsByColumn['atualizacoes'] || []}
          type={type}
          onDropItem={handleDropItem}
          resolvedShortLinks={shortMapsCache}
        />

        {/* Divider Bar */}
        <div className="w-[3px] bg-white/70 rounded-full my-6 shrink-0 transition-opacity" />

        {/* Seg to Sab Columns */}
        {weekDaysCols.map((column) => (
          <KanbanColumn
            key={column.key}
            column={column}
            items={itemsByColumn[column.key] || []}
            type={type}
            onDropItem={handleDropItem}
            resolvedShortLinks={shortMapsCache}
          />
        ))}
      </div>

      {/* MOBILE: Single Active Column */}
      <div className="lg:hidden flex-1 flex flex-col min-h-full overflow-y-auto px-3 sm:px-4 pb-24 no-scrollbar">
        {columns
          .filter((col) => col.key === mobileActiveColumnKey)
          .map((column) => (
            <KanbanColumn
              key={column.key}
              column={column}
              items={itemsByColumn[column.key] || []}
              type={type}
              onDropItem={handleDropItem}
              resolvedShortLinks={shortMapsCache}
            />
          ))}
      </div>

    </div>
  );
}
