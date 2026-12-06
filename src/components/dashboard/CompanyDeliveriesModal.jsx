import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Truck,
  Clock,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Award,
  Building2,
  MapPin,
  Search,
  ExternalLink,
  Package,
  AlertTriangle,
  CheckCircle2,
  Route,
  UserCheck,
} from 'lucide-react';
import { formatCurrencyBRL, formatDurationHours } from '../../lib/reportAnalytics';

function computeSliceIndicators(records = [], totalPeriodDeliveries = 0) {
  let entregas = 0;
  let concluidas = 0;
  let emAndamento = 0;
  let pendentes = 0;
  let matrizCount = 0;
  let filialCount = 0;
  let km = 0;
  let custo = 0;
  let valorCarga = 0;
  let frete = 0;
  let valorTotal = 0;
  let tempoMs = 0;
  let completedTimeCount = 0;
  let minTimeMs = null;
  let maxTimeMs = null;
  let totalOnTime = 0;
  let onTimeCount = 0;
  let totalInFull = 0;
  let inFullCount = 0;
  let ocorrenciasCount = 0;

  for (const r of records) {
    entregas += 1;
    if (r.status === 'concluido') concluidas += 1;
    else if (r.status === 'em_andamento') emAndamento += 1;
    else pendentes += 1;

    if (r.unidade === 'FILIAL') filialCount += 1;
    else matrizCount += 1;

    km += Number(r.km) || 0;
    custo += Number(r.custo) || 0;
    valorCarga += Number(r.valorCarga) || 0;
    frete += Number(r.frete) || 0;
    valorTotal += Number(r.valorTotal) || 0;

    if (typeof r.durationMs === 'number' && r.durationMs > 0) {
      tempoMs += r.durationMs;
      completedTimeCount += 1;
      minTimeMs = minTimeMs === null ? r.durationMs : Math.min(minTimeMs, r.durationMs);
      maxTimeMs = maxTimeMs === null ? r.durationMs : Math.max(maxTimeMs, r.durationMs);
      totalOnTime += 1;
      if (r.durationMs <= 24 * 60 * 60 * 1000) onTimeCount += 1;
    }

    if (r.status === 'concluido') {
      totalInFull += 1;
      if (r.inFull) inFullCount += 1;
      else ocorrenciasCount += 1;
    }
  }

  const lucro = valorTotal - custo;
  const saldoFrete = frete - custo;
  const avgTimeH = completedTimeCount > 0 ? tempoMs / completedTimeCount / (1000 * 60 * 60) : 0;
  const totalTimeH = tempoMs / (1000 * 60 * 60);
  const minTimeH = minTimeMs !== null ? minTimeMs / (1000 * 60 * 60) : 0;
  const maxTimeH = maxTimeMs !== null ? maxTimeMs / (1000 * 60 * 60) : 0;
  const onTimePct = totalOnTime > 0 ? (onTimeCount / totalOnTime) * 100 : 0;
  const inFullPct = totalInFull > 0 ? (inFullCount / totalInFull) * 100 : 0;
  const otifPct = (onTimePct / 100) * (inFullPct / 100) * 100;
  const margemLucroPct = valorTotal > 0 ? (lucro / valorTotal) * 100 : 0;
  const ticketMedio = entregas > 0 ? valorTotal / entregas : 0;
  const avgCostPerDelivery = entregas > 0 ? custo / entregas : 0;
  const avgKm = entregas > 0 ? km / entregas : 0;
  const sharePct = totalPeriodDeliveries > 0 ? (entregas / totalPeriodDeliveries) * 100 : 0;

  return {
    entregas,
    concluidas,
    emAndamento,
    pendentes,
    matrizCount,
    filialCount,
    km,
    custo,
    valorCarga,
    frete,
    valorTotal,
    lucro,
    saldoFrete,
    avgTimeH,
    totalTimeH,
    minTimeH,
    maxTimeH,
    completedTimeCount,
    onTimePct,
    inFullPct,
    otifPct,
    ocorrenciasCount,
    margemLucroPct,
    ticketMedio,
    avgCostPerDelivery,
    avgKm,
    sharePct,
  };
}

function getStatusBadge(status) {
  if (status === 'concluido') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
        <CheckCircle2 size={10} /> Concluída
      </span>
    );
  }
  if (status === 'em_andamento') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold uppercase bg-[#0081A7]/25 text-[#00D4FF] border border-[#00D4FF]/30">
        <Truck size={10} /> Em Rota
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
      <Clock size={10} /> Pendente
    </span>
  );
}

export default function CompanyDeliveriesModal({
  entity,
  onClose,
  custoKm = 5.24,
  formattedPeriod = '',
  totalPeriodDeliveries = 0,
}) {
  const [selectedSubGroup, setSelectedSubGroup] = useState('TODOS');
  const [statusFilter, setStatusFilter] = useState('TODAS');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('recent');
  const [expandedDeliveryId, setExpandedDeliveryId] = useState(null);

  useEffect(() => {
    setSelectedSubGroup('TODOS');
    setStatusFilter('TODAS');
    setSearchQuery('');
    setSortBy('recent');
    setExpandedDeliveryId(null);
  }, [entity]);

  // Capture Escape before parent modals so closing this detail view doesn't close FullScreenReportModal
  useEffect(() => {
    if (!entity) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation?.();
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [entity, onClose]);

  const allDeliveries = useMemo(() => entity?.deliveries || [], [entity]);

  // Sub-groups: Companies when opened from a map location, or Destinations when opened from a client row
  const subGroups = useMemo(() => {
    const map = new Map();
    const isLocationMode = entity?.mode !== 'client';
    for (const d of allDeliveries) {
      const groupName = isLocationMode ? d.cliente : d.localLabel;
      const key = String(groupName || 'Não informado').toUpperCase();
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: groupName || 'Não informado',
          entregas: 0,
          valorTotal: 0,
          custo: 0,
          km: 0,
        });
      }
      const g = map.get(key);
      g.entregas += 1;
      g.valorTotal += Number(d.valorTotal) || 0;
      g.custo += Number(d.custo) || 0;
      g.km += Number(d.km) || 0;
    }
    return Array.from(map.values()).sort((a, b) =>
      b.entregas !== a.entregas ? b.entregas - a.entregas : b.valorTotal - a.valorTotal
    );
  }, [allDeliveries, entity?.mode]);

  const groupScopedDeliveries = useMemo(() => {
    if (selectedSubGroup === 'TODOS') return allDeliveries;
    const isLocationMode = entity?.mode !== 'client';
    return allDeliveries.filter((d) => {
      const val = String(isLocationMode ? d.cliente : d.localLabel || 'Não informado').toUpperCase();
      return val === selectedSubGroup;
    });
  }, [allDeliveries, selectedSubGroup, entity?.mode]);

  const filteredDeliveries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = groupScopedDeliveries.filter((d) => {
      if (statusFilter === 'concluido' && d.status !== 'concluido') return false;
      if (statusFilter === 'abertas' && d.status === 'concluido') return false;
      if (!q) return true;
      const hay = `${d.cliente} ${d.localLabel} ${d.motorista} ${d.placa} ${d.vendedor} ${d.boleto} ${d.numeroRomaneio} ${d.endereco}`.toLowerCase();
      return hay.includes(q);
    });

    const sorted = [...list];
    if (sortBy === 'valor') {
      sorted.sort((a, b) => b.valorTotal - a.valorTotal);
    } else if (sortBy === 'despesa') {
      sorted.sort((a, b) => b.custo - a.custo);
    } else if (sortBy === 'lucro') {
      sorted.sort((a, b) => b.lucro - a.lucro);
    } else if (sortBy === 'tempo') {
      sorted.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
    } else {
      sorted.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    }
    return sorted;
  }, [groupScopedDeliveries, statusFilter, searchQuery, sortBy]);

  // Compute indicators on the scoped company/location slice
  const indicators = useMemo(
    () => computeSliceIndicators(groupScopedDeliveries, totalPeriodDeliveries || allDeliveries.length),
    [groupScopedDeliveries, totalPeriodDeliveries, allDeliveries.length]
  );

  const fleetAndSellers = useMemo(() => {
    const map = new Map();
    for (const d of groupScopedDeliveries) {
      const driverKey = d.placa || 'Sem Placa';
      if (!map.has(driverKey)) {
        map.set(driverKey, { placa: driverKey, entregas: 0, km: 0, custo: 0, valorTotal: 0 });
      }
      const item = map.get(driverKey);
      item.entregas += 1;
      item.km += Number(d.km) || 0;
      item.custo += Number(d.custo) || 0;
      item.valorTotal += Number(d.valorTotal) || 0;
    }
    return Array.from(map.values()).sort((a, b) => b.entregas - a.entregas);
  }, [groupScopedDeliveries]);

  if (!entity) return null;

  const isLocationMode = entity.mode !== 'client';
  const activeCompanyName =
    selectedSubGroup !== 'TODOS'
      ? subGroups.find((g) => g.key === selectedSubGroup)?.label || entity.title
      : isLocationMode && subGroups.length === 1
        ? subGroups[0].label
        : entity.title;

  const lucroPositive = indicators.lucro >= 0;

  const modalNode = (
    <div
      id="company-deliveries-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="company-deliveries-modal-title"
      className="fixed inset-0 z-[140] bg-[#010913]/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="w-full max-w-6xl max-h-[92vh] bg-[#041224] border border-[#0081A7]/50 rounded-[4px] shadow-2xl flex flex-col overflow-hidden min-w-0">
        {/* Top Header */}
        <header className="px-4 py-3 sm:px-5 sm:py-3.5 bg-[#07182c] border-b border-white/10 flex flex-wrap items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[#00D4FF]">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#0081A7]/25 border border-[#00D4FF]/30">
                {isLocationMode ? <MapPin size={10} /> : <Building2 size={10} />}
                <span>{isLocationMode ? 'Raio-X do Polo / Local' : 'Raio-X da Empresa / Cliente'}</span>
              </span>
              {entity.category && (
                <span className="px-1.5 py-0.5 rounded-[4px] bg-white/5 text-slate-300 border border-white/10">
                  {entity.category}
                </span>
              )}
              {formattedPeriod && <span className="text-slate-400 font-data-mono">{formattedPeriod}</span>}
              <span className="text-slate-400 font-data-mono">
                Tarifa: R$ {Number(custoKm || 5.24).toFixed(2)}/km
              </span>
            </div>

            <h2
              id="company-deliveries-modal-title"
              className="mt-1.5 text-base sm:text-xl font-extrabold text-white truncate"
              title={activeCompanyName}
            >
              {activeCompanyName}
            </h2>
            {isLocationMode && activeCompanyName !== entity.title && (
              <p className="text-xs text-slate-400 truncate">Polo selecionado: {entity.title}</p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {entity.externalUrl && entity.externalUrl.startsWith('http') && (
              <a
                href={entity.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-[4px] bg-[#020D1A] hover:bg-slate-800 border border-white/15 text-[#00D4FF] text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink size={13} />
                <span className="hidden sm:inline">Abrir Rota</span>
              </a>
            )}
            <button
              id="btn-close-company-deliveries"
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-[4px] bg-[#1E293B] hover:bg-slate-700 border border-white/15 text-slate-100 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <X size={14} />
              <span>Fechar</span>
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 sm:p-5 space-y-4">
          {/* Sub-group filter chips (e.g. switch/isolate specific Company inside a Map Polo) */}
          {subGroups.length > 1 && (
            <div className="bg-[#020D1A]/80 border border-white/10 rounded-[4px] p-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1">
                {isLocationMode ? <Building2 size={12} className="text-[#00D4FF]" /> : <MapPin size={12} className="text-[#F07127]" />}
                {isLocationMode ? 'Empresas neste local:' : 'Locais de entrega:'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedSubGroup('TODOS')}
                className={`px-2 py-1 rounded-[4px] text-[11px] font-bold font-data-mono border transition-colors cursor-pointer ${
                  selectedSubGroup === 'TODOS'
                    ? 'bg-[#0081A7] border-[#00D4FF]/60 text-white'
                    : 'bg-[#07182c] border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                Todos ({allDeliveries.length})
              </button>
              {subGroups.slice(0, 12).map((grp) => (
                <button
                  key={grp.key}
                  type="button"
                  onClick={() => setSelectedSubGroup(grp.key)}
                  className={`px-2 py-1 rounded-[4px] text-[11px] font-semibold border transition-colors cursor-pointer max-w-[230px] truncate ${
                    selectedSubGroup === grp.key
                      ? 'bg-[#0081A7] border-[#00D4FF]/60 text-white'
                      : 'bg-[#07182c] border-white/10 text-slate-300 hover:text-white'
                  }`}
                  title={`${grp.label} — ${grp.entregas} entregas • ${formatCurrencyBRL(grp.valorTotal)}`}
                >
                  {grp.label} ({grp.entregas})
                </button>
              ))}
            </div>
          )}

          {/* 6 KPI Indicators Grid */}
          <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
            <div className="bg-[#020D1A]/90 border border-white/10 border-t-2 border-t-[#00D4FF] rounded-[4px] p-3">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Qtd. Entregas</span>
                <Truck size={14} className="text-[#00D4FF]" />
              </div>
              <div className="mt-1 text-xl font-extrabold font-data-mono tabular-nums text-white">
                {indicators.entregas}
              </div>
              <div className="mt-1 text-[10px] font-data-mono text-slate-400">
                {indicators.concluidas} concl. • {indicators.emAndamento + indicators.pendentes} abertas
              </div>
            </div>

            <div className="bg-[#020D1A]/90 border border-white/10 border-t-2 border-t-amber-400 rounded-[4px] p-3">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Tempo Médio</span>
                <Clock size={14} className="text-amber-400" />
              </div>
              <div className="mt-1 text-xl font-extrabold font-data-mono tabular-nums text-white">
                {indicators.completedTimeCount > 0 ? formatDurationHours(indicators.avgTimeH) : 'N/D'}
              </div>
              <div className="mt-1 text-[10px] font-data-mono text-slate-400 truncate">
                {indicators.completedTimeCount > 0
                  ? `Acum: ${formatDurationHours(indicators.totalTimeH)} (${indicators.completedTimeCount}x)`
                  : 'Sem registros de início/fim'}
              </div>
            </div>

            <div className="bg-[#020D1A]/90 border border-white/10 border-t-2 border-t-[#2E97C2] rounded-[4px] p-3">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Receita Total</span>
                <DollarSign size={14} className="text-[#00D4FF]" />
              </div>
              <div className="mt-1 text-base sm:text-lg font-extrabold font-data-mono tabular-nums text-[#00D4FF] truncate">
                {formatCurrencyBRL(indicators.valorTotal)}
              </div>
              <div className="mt-1 text-[10px] font-data-mono text-slate-400 truncate">
                Carga {formatCurrencyBRL(indicators.valorCarga)} | Fr {formatCurrencyBRL(indicators.frete)}
              </div>
            </div>

            <div className="bg-[#020D1A]/90 border border-white/10 border-t-2 border-t-rose-400 rounded-[4px] p-3">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Despesas (KM)</span>
                <Route size={14} className="text-rose-400" />
              </div>
              <div className="mt-1 text-base sm:text-lg font-extrabold font-data-mono tabular-nums text-rose-300 truncate">
                {formatCurrencyBRL(indicators.custo)}
              </div>
              <div className="mt-1 text-[10px] font-data-mono text-slate-400 truncate">
                {indicators.km.toFixed(0)} km • Méd {formatCurrencyBRL(indicators.avgCostPerDelivery)}
              </div>
            </div>

            <div
              className={`bg-[#020D1A]/90 border border-white/10 border-t-2 ${
                lucroPositive ? 'border-t-emerald-400' : 'border-t-rose-500'
              } rounded-[4px] p-3`}
            >
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Lucro Estimado</span>
                {lucroPositive ? (
                  <TrendingUp size={14} className="text-emerald-400" />
                ) : (
                  <TrendingDown size={14} className="text-rose-400" />
                )}
              </div>
              <div
                className={`mt-1 text-base sm:text-lg font-extrabold font-data-mono tabular-nums truncate ${
                  lucroPositive ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {formatCurrencyBRL(indicators.lucro)}
              </div>
              <div
                className="mt-1 text-[10px] font-data-mono text-slate-400 truncate"
                title={`Margem ${indicators.margemLucroPct.toFixed(1)}% • Saldo Frete - Despesas: ${formatCurrencyBRL(indicators.saldoFrete)}`}
              >
                Margem {indicators.margemLucroPct.toFixed(1)}% • Fr {formatCurrencyBRL(indicators.saldoFrete)}
              </div>
            </div>

            <div className="bg-[#020D1A]/90 border border-white/10 border-t-2 border-t-[#F07127] rounded-[4px] p-3">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Indicadores OTIF</span>
                <Award size={14} className="text-[#F07127]" />
              </div>
              <div className="mt-1 text-xl font-extrabold font-data-mono tabular-nums text-white">
                {Math.round(indicators.otifPct)}%
              </div>
              <div className="mt-1 text-[10px] font-data-mono text-slate-400 truncate">
                On-Time {Math.round(indicators.onTimePct)}% • In-Full {Math.round(indicators.inFullPct)}%
              </div>
            </div>
          </section>

          {/* Compact Operational Indicators Strip */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-white border-b border-white/10 pb-1.5">
                <span className="flex items-center gap-1.5">
                  <UserCheck size={13} className="text-[#00D4FF]" />
                  Indicadores de Desempenho
                </span>
                <span className="text-[10px] font-data-mono text-slate-400">
                  M:{indicators.matrizCount} | F:{indicators.filialCount}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-data-mono tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase font-hanken">Ticket Médio</div>
                  <div className="font-bold text-emerald-300">{formatCurrencyBRL(indicators.ticketMedio)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase font-hanken">KM / Entrega</div>
                  <div className="font-bold text-white">{indicators.avgKm.toFixed(1)} km</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase font-hanken">Tempo Mín / Máx</div>
                  <div className="font-bold text-amber-300">
                    {indicators.completedTimeCount > 0
                      ? `${formatDurationHours(indicators.minTimeH)} / ${formatDurationHours(indicators.maxTimeH)}`
                      : '-'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase font-hanken">Ocorrências</div>
                  <div className={`font-bold ${indicators.ocorrenciasCount > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                    {indicators.ocorrenciasCount} reg. ({indicators.sharePct.toFixed(1)}% vol.)
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-white border-b border-white/10 pb-1.5">
                <span className="flex items-center gap-1.5">
                  <Truck size={13} className="text-[#F07127]" />
                  Veículos / Motoristas neste Recorte
                </span>
                <span className="text-[10px] font-data-mono text-slate-400">{fleetAndSellers.length} veículos</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {fleetAndSellers.slice(0, 6).map((v) => (
                  <span
                    key={v.placa}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[4px] bg-[#07182c] border border-white/10 text-[11px] font-data-mono text-slate-200"
                  >
                    <strong className="text-[#00D4FF]">{v.placa}</strong>
                    <span className="text-slate-400">
                      {v.entregas}x • {v.km.toFixed(0)} km • Desp {formatCurrencyBRL(v.custo)}
                    </span>
                  </span>
                ))}
                {fleetAndSellers.length === 0 && (
                  <span className="text-xs text-slate-400">Nenhum veículo registrado.</span>
                )}
              </div>
            </div>
          </section>

          {/* Delivery List Controls */}
          <section className="bg-[#020D1A]/80 border border-white/10 rounded-[4px] overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[#07182c] border-b border-white/10 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <Package size={15} className="text-[#00D4FF]" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                  Lista de Entregas ({filteredDeliveries.length})
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-0">
                <div className="relative flex-1 sm:flex-initial sm:w-64 min-w-[180px]">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    id="company-deliveries-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar empresa, NF, placa, endereço..."
                    className="dash-input w-full !pl-8 pr-2.5 py-1.5 rounded-[4px] text-xs"
                  />
                </div>

                <div className="inline-flex bg-[#020D1A] border border-white/10 rounded-[4px] p-0.5 text-[10px] font-bold uppercase">
                  {[
                    { id: 'TODAS', label: 'Todas' },
                    { id: 'concluido', label: 'Concluídas' },
                    { id: 'abertas', label: 'Em Aberto' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStatusFilter(st.id)}
                      className={`px-2 py-1 rounded-[4px] transition-colors cursor-pointer ${
                        statusFilter === st.id ? 'bg-[#0081A7] text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="dash-input text-[11px] py-1.5 px-2 rounded-[4px]"
                  aria-label="Ordenar entregas"
                >
                  <option value="recent">Mais Recentes</option>
                  <option value="valor">Maior Valor</option>
                  <option value="lucro">Maior Lucro</option>
                  <option value="despesa">Maior Despesa</option>
                  <option value="tempo">Maior Tempo</option>
                </select>
              </div>
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto max-h-[360px]">
              <table id="company-deliveries-table" className="w-full text-left border-collapse text-xs font-data-mono tabular-nums">
                <thead className="sticky top-0 z-10 bg-[#031428] text-slate-400 uppercase text-[10px] border-b border-white/10">
                  <tr>
                    <th className="py-2 px-3">Data / Hora</th>
                    <th className="py-2 px-3 font-hanken">Empresa / Destino</th>
                    <th className="py-2 px-3">Veículo / Vendedor</th>
                    <th className="py-2 px-3 text-right">Tempo</th>
                    <th className="py-2 px-3 text-right">KM / Despesa</th>
                    <th className="py-2 px-3 text-right">Receita / Lucro</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredDeliveries.map((d) => {
                    const isExpanded = expandedDeliveryId === d.id;
                    return (
                      <React.Fragment key={d.id}>
                        <tr
                          className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                          onClick={() => setExpandedDeliveryId(isExpanded ? null : d.id)}
                        >
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="font-bold text-white">{d.dataRegistroBr}</div>
                            <div className="text-[10px] text-slate-400">
                              {d.horaRegistro ? d.horaRegistro.slice(0, 5) : '-'} • {d.unidade}
                            </div>
                          </td>
                          <td className="py-2 px-3 font-hanken max-w-[260px]">
                            <div className="font-semibold text-white truncate" title={d.cliente}>
                              {d.cliente}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate" title={d.endereco || d.localLabel}>
                              {d.localLabel}
                              {d.boleto ? ` • NF/Bol: ${d.boleto}` : ''}
                            </div>
                            {d.itemsCount > 0 && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded-[4px] bg-[#0081A7]/20 text-[#00D4FF] text-[10px] font-bold">
                                {d.itemsCount} {d.itemsCount === 1 ? 'item' : 'itens'} romaneio {isExpanded ? '▲' : '▼'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="text-slate-200">{d.placa}</div>
                            <div className="text-[10px] text-slate-400 truncate max-w-[140px]">{d.vendedor}</div>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <span className="text-amber-300 font-semibold">
                              {d.durationHours !== null ? formatDurationHours(d.durationHours) : '-'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="text-slate-200">{d.km.toFixed(1)} km</div>
                            <div className="text-[10px] text-rose-300">{formatCurrencyBRL(d.custo)}</div>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="font-bold text-[#00D4FF]">{formatCurrencyBRL(d.valorTotal)}</div>
                            <div className={`text-[10px] font-semibold ${d.lucro >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                              Lucro: {formatCurrencyBRL(d.lucro)}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            {getStatusBadge(d.status)}
                            {d.comoFoiEntrega && d.status === 'concluido' && d.inFull === false && (
                              <div className="mt-1 text-[10px] text-amber-300 flex items-center gap-1 max-w-[150px] truncate" title={d.comoFoiEntrega}>
                                <AlertTriangle size={10} className="shrink-0" />
                                <span className="truncate">{d.comoFoiEntrega}</span>
                              </div>
                            )}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-[#031428]/90">
                            <td colSpan={7} className="px-4 py-2.5 text-[11px] font-hanken text-slate-300">
                              <div className="flex flex-wrap gap-4 mb-1.5 text-slate-400">
                                <span>
                                  <strong className="text-white">Endereço:</strong> {d.endereco || d.localLabel}
                                </span>
                                {d.numeroRomaneio && (
                                  <span>
                                    <strong className="text-white">Romaneio:</strong> #{d.numeroRomaneio}
                                  </span>
                                )}
                                <span>
                                  <strong className="text-white">Carga:</strong> {formatCurrencyBRL(d.valorCarga)} |{' '}
                                  <strong className="text-white">Frete:</strong> {formatCurrencyBRL(d.frete)}
                                </span>
                              </div>
                              {d.itens.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
                                  {d.itens.map((it, idx) => (
                                    <span
                                      key={`${d.id}-it-${idx}`}
                                      className="px-2 py-0.5 rounded-[4px] bg-[#07182c] border border-white/10 font-data-mono text-[10px]"
                                    >
                                      {it.quantidade} {it.unidade} • {it.nome} ({formatCurrencyBRL(it.valorTotal)})
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-white/10 max-h-[380px] overflow-y-auto">
              {filteredDeliveries.map((d) => (
                <div key={d.id} className="p-3 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{d.cliente}</div>
                      <div className="text-[11px] font-data-mono text-slate-400">
                        {d.dataRegistroBr} {d.horaRegistro ? `• ${d.horaRegistro.slice(0, 5)}` : ''} • {d.unidade}
                      </div>
                    </div>
                    {getStatusBadge(d.status)}
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">{d.endereco || d.localLabel}</div>
                  <div className="grid grid-cols-3 gap-2 pt-1 font-data-mono text-[11px] border-t border-white/5">
                    <div>
                      <span className="text-slate-400 block text-[9px]">TEMPO / KM</span>
                      <span className="text-amber-300">
                        {d.durationHours !== null ? formatDurationHours(d.durationHours) : '-'}
                      </span>{' '}
                      • {d.km.toFixed(0)}km
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[9px]">DESPESA</span>
                      <span className="text-rose-300">{formatCurrencyBRL(d.custo)}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400 block text-[9px]">LUCRO EST.</span>
                      <span className={d.lucro >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>
                        {formatCurrencyBRL(d.lucro)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {filteredDeliveries.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-400">
                Nenhuma entrega corresponde aos filtros selecionados.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
