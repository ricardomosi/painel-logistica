import React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useLogistics } from '../../contexts/LogisticsContext';
import { buildGoogleMapsDirectionsUrl, formatAddressForDisplay } from '../../lib/locationUtils';
import {
  extractCardCreatedDisplay,
  extractScheduledDateFromItem,
  formatIsoBoardDate,
} from '../../lib/kanbanWeekUtils';

const TIPO_CONFIG = {
  'envio': { 
    label: 'Envio',
    colorText: 'text-emerald-700 font-bold', 
    colorBgDesktop: 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold', 
    icon: 'send' 
  },
  'troca': { 
    label: 'Troca',
    colorText: 'text-amber-700 font-bold', 
    colorBgDesktop: 'bg-amber-50 border-amber-200 text-amber-800 font-semibold', 
    icon: 'swap_horiz' 
  },
  'retirada': { 
    label: 'Retirada',
    colorText: 'text-indigo-700 font-bold', 
    colorBgDesktop: 'bg-indigo-50 border-indigo-200 text-indigo-800 font-semibold', 
    icon: 'storefront' 
  },
  'busca': { 
    label: 'Busca',
    colorText: 'text-cyan-700 font-bold', 
    colorBgDesktop: 'bg-cyan-50 border-cyan-200 text-cyan-800 font-semibold', 
    icon: 'download' 
  },
  'coleta': { 
    label: 'Coleta',
    colorText: 'text-blue-700 font-bold', 
    colorBgDesktop: 'bg-blue-50 border-blue-200 text-blue-800 font-semibold', 
    icon: 'call_received' 
  },
  'visita': { 
    label: 'Visita',
    colorText: 'text-purple-700 font-bold', 
    colorBgDesktop: 'bg-purple-50 border-purple-200 text-purple-800 font-semibold', 
    icon: 'group' 
  },
  'cotação': { 
    label: 'Cotação',
    colorText: 'text-amber-700 font-bold', 
    colorBgDesktop: 'bg-amber-50 border-amber-200 text-amber-900 font-semibold', 
    icon: 'paid' 
  },
  'cotacao': { 
    label: 'Cotação',
    colorText: 'text-amber-700 font-bold', 
    colorBgDesktop: 'bg-amber-50 border-amber-200 text-amber-900 font-semibold', 
    icon: 'paid' 
  },
  'devolução': { 
    label: 'Devolução',
    colorText: 'text-rose-700 font-bold', 
    colorBgDesktop: 'bg-rose-50 border-rose-200 text-rose-800 font-semibold', 
    icon: 'assignment_return' 
  },
  'devolucao': { 
    label: 'Devolução',
    colorText: 'text-rose-700 font-bold', 
    colorBgDesktop: 'bg-rose-50 border-rose-200 text-rose-800 font-semibold', 
    icon: 'assignment_return' 
  },
};

const getTipoConfig = (tipo) => {
  const key = (tipo || '').toLowerCase().trim();
  if (TIPO_CONFIG[key]) {
    return TIPO_CONFIG[key];
  }
  return { 
    label: tipo || 'Coleta',
    colorText: 'text-slate-800 font-semibold', 
    colorBgDesktop: 'bg-slate-50 border-slate-200 text-slate-800 font-semibold', 
    icon: 'inventory_2' 
  };
};

export default function KanbanCard({ item, type = 'entrega', onDragStart, resolvedShortLinks = null }) {
  const { isMotorista, isEncarregadoPatio } = useAuth();
  const isReadOnlyCard = isMotorista || isEncarregadoPatio;
  const { 
    setSelectedDelivery, 
    setDeliveryModalOpen, 
    setSelectedCollection, 
    setCollectionModalOpen,
    toggleDeliveryUrgent,
    toggleCollectionUrgent
  } = useLogistics();

  const isColeta = type === 'coleta';
  const isHistorical = Boolean(item.isHistorical);
  const isCompleted = item.status === 'concluido';
  const isUrgent = !!item.urgente;
  const isAtualizacoes = (item.coluna || '').includes('atualizacoes');
  const hasOccurrence = !isColeta && item.como_foi_entrega && item.como_foi_entrega !== 'Sem ocorrências';
  const hasStarted = !isColeta && !isCompleted && (Boolean(item.data_inicio) || Boolean(item.hora_inicio) || (parseFloat(item.km_inicial) > 0));
  const addressDisplay = formatAddressForDisplay(item.endereco, resolvedShortLinks);
  const scheduledDateStr = extractScheduledDateFromItem(item, type);
  const todayIso = formatIsoBoardDate(new Date());
  const isFutureScheduled = Boolean(!isCompleted && scheduledDateStr && scheduledDateStr > todayIso);
  const scheduledDateLabel = scheduledDateStr ? `${scheduledDateStr.slice(8, 10)}/${scheduledDateStr.slice(5, 7)}` : '';

  const handleClick = () => {
    if (isColeta) {
      setSelectedCollection(item);
      setCollectionModalOpen(true);
    } else {
      setSelectedDelivery(item);
      setDeliveryModalOpen(true);
    }
  };

  const handleToggleUrgent = (e) => {
    e.stopPropagation();
    if (isHistorical) return;
    if (isColeta) {
      toggleCollectionUrgent(item.id, isUrgent);
    } else {
      toggleDeliveryUrgent(item.id, isUrgent);
    }
  };

  // Immutable creation date & time formatting (never altered by Kanban column moves)
  const { dateLabel: dataExibicao, timeLabel: horaExibicao } = extractCardCreatedDisplay(item);

  // Concluded Date & Time formatting
  let dataConclusaoFmt = '';
  if (item.data_conclusao) {
    const parts = item.data_conclusao.split('-');
    if (parts.length === 3) {
      dataConclusaoFmt = `${parts[2]}/${parts[1]}`;
    } else {
      dataConclusaoFmt = item.data_conclusao;
    }
  }

  let horaConclusaoFmt = '';
  if (item.hora_conclusao) {
    const hParts = item.hora_conclusao.split(':');
    if (hParts.length >= 2) {
      horaConclusaoFmt = `${hParts[0]}:${hParts[1]}`;
    } else {
      horaConclusaoFmt = item.hora_conclusao;
    }
  }

  // Styles based on status (Stable colors, no color changes on mouse hover)
  let baseBg = 'bg-[#FFFFFF] shadow-2xs';
  let borderColor = 'border-slate-200/90';
  let titleClass = 'text-slate-900 font-bold';
  let opacityClass = 'opacity-100';

  if (isCompleted) {
    baseBg = 'bg-[#EEF9F3] shadow-2xs';
    borderColor = 'border-emerald-200/80';
    titleClass = 'text-[#14532d] font-bold line-through';
    opacityClass = 'opacity-95';
  } else if (hasStarted) {
    baseBg = 'bg-[#F0F9FF] shadow-2xs ring-1 ring-sky-300';
    borderColor = 'border-sky-400';
    titleClass = 'text-slate-900 font-bold';
  } else if (isUrgent) {
    baseBg = 'bg-[#FFFFFF] shadow-2xs ring-1 ring-rose-200';
    borderColor = 'border-rose-300';
    titleClass = 'text-slate-900 font-bold';
  } else if (hasOccurrence) {
    baseBg = 'bg-[#FFFFFF] shadow-2xs ring-1 ring-amber-200';
    borderColor = 'border-amber-300';
    titleClass = 'text-slate-900 font-bold';
  }

  // Dynamic Plate/Driver resolution
  const displayPlaca = item.veiculo?.placa 
    ? `${item.veiculo.placa}${item.motorista?.nome ? ` (${item.motorista.nome})` : (item.veiculo.motorista_padrao?.nome ? ` (${item.veiculo.motorista_padrao.nome})` : '')}`
    : (item.placa || '');

  // Config for Coleta
  const config = getTipoConfig(item.tipo);

  return (
    <div
      draggable={!isReadOnlyCard && !isHistorical}
      onDragStart={(e) => !isReadOnlyCard && !isHistorical && onDragStart && onDragStart(e, item.id)}
      onClick={handleClick}
      className={`w-full relative cursor-pointer rounded-[4px] p-2 border ${borderColor} ${baseBg} active:scale-[0.99] ${opacityClass} font-inter transition-shadow`}
    >
      <div className="flex w-full h-full">
        <div className="flex-1 min-w-0 w-full flex flex-col justify-between h-full">
          
          {isColeta ? (
            /* ================= COLETA CARD ================= */
            <div className="w-full min-w-0">
              <div className="flex justify-between items-center mb-1 w-full gap-1.5">
                <div className="flex items-center gap-1 min-w-0 flex-wrap">
                  {/* Mobile Type */}
                  <div className="flex lg:hidden items-center gap-1 shrink-0">
                    <span className={`material-symbols-outlined text-[13px] ${config.colorText}`}>{config.icon}</span>
                    <span className={`text-[10px] font-bold ${config.colorText} uppercase tracking-wider`}>{item.tipo || config.label}</span>
                  </div>
                  {/* Desktop Type */}
                  <span className={`hidden lg:flex text-[8.5px] font-semibold px-1.5 py-0.2 rounded-[3px] border items-center gap-1 shrink-0 ${config.colorBgDesktop}`}>
                    <span className="material-symbols-outlined text-[11px]">{config.icon}</span> 
                    <span>{item.tipo || config.label}</span>
                  </span>

                  {isUrgent && !isCompleted && (
                    <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded-[3px] bg-rose-50 border border-rose-200 text-rose-700 text-[8.5px] font-bold uppercase tracking-wider shrink-0">
                      <span>URGENTE</span>
                    </span>
                  )}

                  {isCompleted && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[3px] bg-emerald-100/70 border border-emerald-300 text-emerald-900 text-[8.5px] font-bold shrink-0">
                      <span className="material-symbols-outlined text-[10px] text-emerald-800 font-bold">check_circle</span>
                      <span>Concluído</span>
                    </span>
                  )}

                  {isFutureScheduled && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[3px] bg-sky-100 border border-sky-300 text-sky-900 text-[8.5px] font-bold shrink-0">
                      <span className="material-symbols-outlined text-[10px] text-sky-700">event</span>
                      <span>Agend. {scheduledDateLabel}</span>
                    </span>
                  )}

                  {isHistorical && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[3px] bg-amber-50 border border-amber-300 text-amber-800 text-[8.5px] font-bold shrink-0">
                      <span>Histórico</span>
                    </span>
                  )}
                </div>
                
                <div className="flex items-center gap-1 shrink-0">
                  {!isReadOnlyCard && !isCompleted && !isHistorical && (
                    <button
                      type="button"
                      onClick={handleToggleUrgent}
                      title={isUrgent ? 'Remover urgência' : 'Marcar como Urgente'}
                      className={`p-0.5 rounded-[3px] transition-colors cursor-pointer ${
                        isUrgent 
                          ? 'text-rose-600 hover:bg-rose-50' 
                          : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[12px]">
                        {isUrgent ? 'local_fire_department' : 'outlined_flag'}
                      </span>
                    </button>
                  )}
                  <div className="flex items-center text-right">
                    <span className="text-[9px] font-semibold text-slate-500">{dataExibicao}</span>
                    {horaExibicao && (
                      <span className="text-[8px] text-slate-400 ml-0.5 font-mono">{horaExibicao}</span>
                    )}
                  </div>
                </div>
              </div>

              <h3 
                className={`text-[11.5px] leading-snug break-words whitespace-normal w-full min-w-0 ${titleClass} mb-0.5`}
                style={{ wordBreak: 'break-word' }}
                title={item.fornecedor}
              >
                {item.fornecedor}
              </h3>

              <div className="flex flex-col gap-0.5 text-[9.5px] text-slate-700 font-medium w-full min-w-0">
                {/* Endereço + Traçar Rota */}
                {item.endereco && (
                  <div className="flex items-start gap-1 w-full min-w-0">
                    <span className="material-symbols-outlined text-[12px] text-slate-400 mt-0.5 shrink-0">location_on</span> 
                    <div className="flex flex-col w-full min-w-0">
                      <span className="break-words whitespace-normal leading-tight min-w-0 w-full text-slate-700 font-medium" style={{ wordBreak: 'break-word' }}>
                        {addressDisplay.text}
                      </span>
                      {!isEncarregadoPatio && (
                        <a 
                          href={buildGoogleMapsDirectionsUrl(item.endereco, resolvedShortLinks)} 
                          target="_blank" 
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()} 
                          className="mt-1 w-full py-1 px-2 rounded-[4px] bg-[#0081A7]/10 hover:bg-[#0081A7]/20 text-[#0081A7] border border-[#0081A7]/30 flex items-center justify-center gap-1.5 text-[10px] font-bold shadow-2xs transition-colors cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[13px]">near_me</span>
                          <span>{addressDisplay.hasExactGps ? 'Traçar Rota GPS Exato' : 'Traçar Rota no Mapa'}</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
                {item.telefone && (
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="material-symbols-outlined text-[12px] text-slate-400 shrink-0">call</span>
                    <span className="font-medium truncate text-slate-700">{item.telefone}</span>
                  </div>
                )}
                {(displayPlaca || item.placa) && (
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="material-symbols-outlined text-[12px] text-slate-400 shrink-0">directions_car</span>
                    <span className="font-semibold truncate text-slate-800">{displayPlaca || item.placa}</span>
                  </div>
                )}
              </div>

              {/* Concluded Info */}
              {isCompleted && item.data_conclusao && (
                <div className="mt-1 pt-1 border-t border-emerald-200/60 flex items-center justify-between text-[8.5px] text-emerald-800 font-semibold">
                  <div className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-[10px] text-emerald-700">done_all</span>
                    <span>Concluído: {dataConclusaoFmt} {horaConclusaoFmt && `às ${horaConclusaoFmt}`}</span>
                  </div>
                </div>
              )}

              {item.responsavel && (
                <div className="mt-1 pt-0.5 border-t border-slate-100 flex justify-end w-full">
                  <span className="text-[8.5px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1 py-0.2 rounded-[2px] uppercase tracking-wide flex items-center gap-0.5">
                    <span className="material-symbols-outlined text-[10px] text-slate-400">person</span>
                    {item.responsavel}
                  </span>
                </div>
              )}
            </div>
          ) : (
            /* ================= ENTREGA CARD ================= */
            <div className="w-full min-w-0">
              <div className="flex justify-between items-center mb-1 w-full gap-1.5">
                <div className="flex items-center gap-1 min-w-0 flex-wrap">
                  <span className="hidden lg:flex text-[8.5px] font-semibold px-1.5 py-0.2 rounded-[3px] border items-center gap-1 shrink-0 bg-blue-50 border-blue-200 text-blue-800">
                    <span className="material-symbols-outlined text-[11px]">local_shipping</span> 
                    <span>Entrega</span>
                  </span>
                  <div className="flex lg:hidden items-center gap-0.5 shrink-0">
                    <span className="material-symbols-outlined text-[13px] text-blue-700">local_shipping</span>
                    <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider">Entrega</span>
                  </div>

                  {/* Visual Indicator: Em Deslocamento / Início de Entrega */}
                  {hasStarted && !isCompleted && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-[3px] bg-sky-100 border border-sky-300 text-sky-900 text-[8.5px] font-bold shrink-0 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-600"></span>
                      <span>Em Deslocamento</span>
                    </span>
                  )}

                  {isUrgent && !isCompleted && (
                    <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded-[3px] bg-rose-50 border border-rose-200 text-rose-700 text-[8.5px] font-bold uppercase tracking-wider shrink-0">
                      <span>URGENTE</span>
                    </span>
                  )}

                  {isCompleted && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[3px] bg-emerald-100/70 border border-emerald-300 text-emerald-900 text-[8.5px] font-bold shrink-0">
                      <span className="material-symbols-outlined text-[10px] text-emerald-800 font-bold">check_circle</span>
                      <span>Concluído</span>
                    </span>
                  )}

                  {isFutureScheduled && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[3px] bg-sky-100 border border-sky-300 text-sky-900 text-[8.5px] font-bold shrink-0">
                      <span className="material-symbols-outlined text-[10px] text-sky-700">event</span>
                      <span>Agend. {scheduledDateLabel}</span>
                    </span>
                  )}

                  {isHistorical && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[3px] bg-amber-50 border border-amber-300 text-amber-800 text-[8.5px] font-bold shrink-0">
                      <span>Histórico</span>
                    </span>
                  )}
                </div>
                
                <div className="flex items-center gap-1 shrink-0">
                  {!isReadOnlyCard && !isCompleted && !isHistorical && (
                    <button
                      type="button"
                      onClick={handleToggleUrgent}
                      title={isUrgent ? 'Remover urgência' : 'Marcar como Urgente'}
                      className={`p-0.5 rounded-[3px] transition-colors cursor-pointer ${
                        isUrgent 
                          ? 'text-rose-600 hover:bg-rose-50' 
                          : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[12px]">
                        {isUrgent ? 'local_fire_department' : 'outlined_flag'}
                      </span>
                    </button>
                  )}
                  <div className="flex items-center text-right">
                    <span className="text-[9px] font-semibold text-slate-500">{dataExibicao}</span>
                    {horaExibicao && (
                      <span className="text-[8px] text-slate-400 ml-0.5 font-mono">{horaExibicao}</span>
                    )}
                  </div>
                </div>
              </div>
              
              <h3 
                className={`text-[11.5px] leading-snug break-words whitespace-normal w-full min-w-0 ${titleClass} mb-0.5`}
                style={{ wordBreak: 'break-word' }}
                title={item.cliente}
              >
                {item.cliente}
              </h3>
              
              <div className="flex flex-col gap-0.5 text-[9.5px] text-slate-700 font-medium w-full min-w-0">
                {/* Endereço + Traçar Rota */}
                {item.endereco && (
                  <div className="flex items-start gap-1 w-full min-w-0">
                    <span className="material-symbols-outlined text-[12px] text-slate-400 mt-0.5 shrink-0">location_on</span> 
                    <div className="flex flex-col w-full min-w-0">
                      <span className="break-words whitespace-normal leading-tight min-w-0 w-full text-slate-700 font-medium" style={{ wordBreak: 'break-word' }}>
                        {addressDisplay.text}
                      </span>
                      {!isEncarregadoPatio && (
                        <a 
                          href={buildGoogleMapsDirectionsUrl(item.endereco, resolvedShortLinks)} 
                          target="_blank" 
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()} 
                          className="mt-1 w-full py-1 px-2 rounded-[4px] bg-[#0081A7]/10 hover:bg-[#0081A7]/20 text-[#0081A7] border border-[#0081A7]/30 flex items-center justify-center gap-1.5 text-[10px] font-bold shadow-2xs transition-colors cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[13px]">near_me</span>
                          <span>{addressDisplay.hasExactGps ? 'Traçar Rota GPS Exato' : 'Traçar Rota no Mapa'}</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
                
                {/* Placa e Frete */}
                <div className="flex flex-wrap items-center justify-between gap-1 w-full min-w-0 mt-0.5">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="material-symbols-outlined text-[12px] text-slate-400 shrink-0">directions_car</span>
                    <span className="font-semibold break-words whitespace-normal min-w-0 text-slate-800" style={{ wordBreak: 'break-word' }}>
                      {displayPlaca || 'Sem placa'}
                    </span>
                  </div>
                  {item.frete && !isReadOnlyCard ? (
                    <div className="font-bold text-[8.5px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-1 py-0.2 rounded-[2px] flex items-center gap-0.5">
                      <span className="material-symbols-outlined text-[9px] shrink-0">payments</span>
                      <span>Frete: R$ {item.frete}</span>
                    </div>
                  ) : null}
                </div>
                
                {/* Boleto e Telefone */}
                <div className="flex flex-wrap items-center justify-between gap-1 w-full min-w-0">
                  {item.boleto && !isMotorista && (
                    <div className="flex items-center gap-0.5 min-w-0">
                      <span className="material-symbols-outlined text-[12px] text-slate-400 shrink-0">receipt_long</span>
                      <span className="font-semibold text-slate-600 font-mono text-[9px]" style={{ wordBreak: 'break-word' }}>
                        {item.boleto}
                      </span>
                    </div>
                  )}
                  {item.telefone && (
                    <div className="flex items-center gap-0.5 min-w-0">
                      <span className="material-symbols-outlined text-[12px] text-slate-400 shrink-0">call</span>
                      <a 
                        href={`tel:${item.telefone.replace(/\D/g, '')}`} 
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-slate-600 hover:text-blue-600 transition-colors" 
                        style={{ wordBreak: 'break-word' }}
                      >
                        {item.telefone}
                      </a>
                    </div>
                  )}
                </div>
                
                {/* Footer Vendedor & Local Carregamento */}
                <div className="flex items-center justify-between mt-0.5 pt-0.5 border-t border-slate-100 w-full min-w-0 gap-1.5">
                  <span className="font-semibold text-[9.5px] text-slate-700 break-words whitespace-normal min-w-0" style={{ wordBreak: 'break-word' }}>
                    {item.vendedor || 'Vendedor N/D'}
                  </span>
                  <span className="font-bold bg-slate-100 text-slate-700 px-1 py-0.2 rounded-[2px] text-[8.5px] shrink-0 whitespace-nowrap border border-slate-200">
                    {item.local_carregamento || 'MATRIZ'}
                  </span>
                </div>
              </div>

              {/* Concluded Info */}
              {isCompleted && item.data_conclusao && (
                <div className="mt-1 pt-0.5 border-t border-emerald-200/60 flex items-center justify-between text-[8.5px] text-emerald-800 font-semibold">
                  <div className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-[10px] text-emerald-700">done_all</span>
                    <span>Concluído: {dataConclusaoFmt} {horaConclusaoFmt && `às ${horaConclusaoFmt}`}</span>
                  </div>
                  {hasOccurrence && (
                    <span className="text-amber-800 bg-amber-50 border border-amber-200 px-1 py-0.2 rounded-[2px] text-[8px] font-semibold">
                      {item.como_foi_entrega}
                    </span>
                  )}
                </div>
              )}

              {isEncarregadoPatio && (
                <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] font-bold text-[#0081A7]">
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">inventory_2</span>
                    <span>Toque para ver Dados e Carga</span>
                  </span>
                  <span className="material-symbols-outlined text-[15px]">chevron_right</span>
                </div>
              )}

              {item.cadastrador_entrega && !isEncarregadoPatio && (
                <div className="mt-1 pt-0.5 border-t border-slate-100 flex justify-end w-full">
                  <span className="text-[8.5px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1 py-0.2 rounded-[2px] uppercase tracking-wide flex items-center gap-0.5">
                    <span className="material-symbols-outlined text-[9px] text-slate-400">person</span>
                    {item.cadastrador_entrega}
                  </span>
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
