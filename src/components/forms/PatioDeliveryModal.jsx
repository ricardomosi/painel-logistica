import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X,
  Package,
  ClipboardList,
  Truck,
  MapPin,
  Phone,
  Receipt,
  User,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Scale,
  Boxes,
  Layers,
  RefreshCw,
  ArrowRight,
  Building2,
  ExternalLink,
  FileText,
} from 'lucide-react';
import { useLogistics } from '../../contexts/LogisticsContext';
import { romaneioService } from '../../services/romaneioService';
import { buildGoogleMapsDirectionsUrl, formatAddressForDisplay } from '../../lib/locationUtils';
import { extractCardCreatedDisplay } from '../../lib/kanbanWeekUtils';

function formatShortDateBR(iso) {
  if (!iso) return '';
  const clean = String(iso).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return clean;
}

function formatShortTime(t) {
  if (!t) return '';
  const parts = String(t).trim().split(':');
  return parts.length >= 2 ? `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}` : String(t);
}

export default function PatioDeliveryModal() {
  const { deliveryModalOpen, setDeliveryModalOpen, selectedDelivery } = useLogistics();

  const [activeTab, setActiveTab] = useState('dados'); // 'dados' | 'carga'
  const [romaneio, setRomaneio] = useState(null);
  const [items, setItems] = useState([]);
  const [loadingCargo, setLoadingCargo] = useState(false);
  const [cargoError, setCargoError] = useState('');

  const closeModal = useCallback(() => {
    setDeliveryModalOpen(false);
  }, [setDeliveryModalOpen]);

  const loadCargo = useCallback(async (delivery) => {
    if (!delivery?.id || delivery.isHistorical || String(delivery.id).startsWith('legacy-')) {
      setRomaneio(null);
      setItems(Array.isArray(delivery?.romaneio?.itens) ? delivery.romaneio.itens : []);
      setLoadingCargo(false);
      setCargoError('');
      return;
    }

    setLoadingCargo(true);
    setCargoError('');
    try {
      const data = await romaneioService.getByDeliveryId(delivery.id);
      setRomaneio(data || null);
      setItems(Array.isArray(data?.itens) ? data.itens : []);
    } catch (err) {
      console.error('Erro ao carregar carga para o pátio:', err);
      setCargoError('Não foi possível carregar os materiais da carga.');
      setRomaneio(null);
      setItems([]);
    } finally {
      setLoadingCargo(false);
    }
  }, []);

  useEffect(() => {
    if (!deliveryModalOpen || !selectedDelivery) return;
    setActiveTab('dados');
    loadCargo(selectedDelivery);
  }, [deliveryModalOpen, selectedDelivery, loadCargo]);

  useEffect(() => {
    if (!deliveryModalOpen) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [deliveryModalOpen, closeModal]);

  const cargoTotals = useMemo(() => {
    let totalQtd = 0;
    let totalPeso = 0;
    for (const it of items) {
      const q = Number(it.quantidade) || 0;
      const pUnit = Number(it.peso_unitario_kg) || 0;
      const pTot = Number(it.peso_total_kg) || q * pUnit;
      totalQtd += q;
      totalPeso += pTot;
    }
    return {
      itensCount: items.length,
      totalQtd,
      totalPeso,
    };
  }, [items]);

  if (!deliveryModalOpen || !selectedDelivery) return null;

  const isCompleted = selectedDelivery.status === 'concluido';
  const isUrgent = Boolean(selectedDelivery.urgente);
  const hasStarted =
    !isCompleted &&
    (Boolean(selectedDelivery.data_inicio) ||
      Boolean(selectedDelivery.hora_inicio) ||
      parseFloat(selectedDelivery.km_inicial) > 0);
  const isMatriz = (selectedDelivery.local_carregamento || 'MATRIZ').toUpperCase() === 'MATRIZ';

  const displayPlaca = selectedDelivery.veiculo?.placa
    ? `${selectedDelivery.veiculo.placa}${
        selectedDelivery.motorista?.nome
          ? ` (${selectedDelivery.motorista.nome})`
          : selectedDelivery.veiculo.motorista_padrao?.nome
            ? ` (${selectedDelivery.veiculo.motorista_padrao.nome})`
            : ''
      }`
    : selectedDelivery.placa || 'Veículo não definido';

  const addressDisplay = formatAddressForDisplay(selectedDelivery.endereco);
  const { dateLabel: createdDate, timeLabel: createdTime } = extractCardCreatedDisplay(selectedDelivery);
  const romaneioNum = romaneio?.numero_romaneio || selectedDelivery.id;

  return (
    <div
      id="patio-delivery-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="patio-modal-title"
      onClick={closeModal}
      className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 font-inter"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full h-[100dvh] sm:h-auto sm:max-h-[90vh] sm:max-w-2xl bg-slate-100 sm:rounded-[8px] shadow-2xl flex flex-col overflow-hidden border-t sm:border border-slate-300"
      >
        {/* Sticky Top Header */}
        <header className="bg-[#0081A7] text-white px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3 shrink-0 shadow-xs">
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-black/25 border border-white/25 text-[10px] font-extrabold uppercase tracking-wider text-cyan-100">
                  <Building2 className="w-3 h-3" />
                  <span>{isMatriz ? 'MATRIZ' : 'FILIAL'}</span>
                </span>

                {isCompleted ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-emerald-400 text-emerald-950 text-[10px] font-extrabold uppercase tracking-wider">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Concluída</span>
                  </span>
                ) : hasStarted ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-sky-200 text-sky-950 text-[10px] font-extrabold uppercase tracking-wider">
                    <Truck className="w-3 h-3" />
                    <span>Em Rota</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-white/20 text-white text-[10px] font-extrabold uppercase tracking-wider">
                    <span>Pendente</span>
                  </span>
                )}

                {isUrgent && !isCompleted && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-rose-500 text-white text-[10px] font-extrabold uppercase tracking-wider">
                    <Flame className="w-3 h-3" />
                    <span>Urgente</span>
                  </span>
                )}
              </div>

              <h2
                id="patio-modal-title"
                className="text-base sm:text-lg font-extrabold leading-snug break-words text-white"
              >
                {selectedDelivery.cliente || 'Cliente não informado'}
              </h2>
              <p className="text-[11px] text-cyan-100/90 mt-0.5 font-medium">
                Visualização de Pátio • Somente leitura
              </p>
            </div>

            <button
              type="button"
              onClick={closeModal}
              aria-label="Fechar detalhes da entrega"
              className="min-w-[44px] min-h-[44px] rounded-[6px] bg-black/20 hover:bg-black/30 active:scale-95 border border-white/20 flex items-center justify-center text-white transition-all shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Sticky 2-Tab Segmented Switcher (48px Touch Targets) */}
        <div className="bg-white border-b border-slate-200 px-3 py-2 shrink-0">
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Seções da entrega">
            <button
              id="patio-tab-dados"
              type="button"
              role="tab"
              aria-selected={activeTab === 'dados'}
              onClick={() => setActiveTab('dados')}
              className={`min-h-[46px] px-3 rounded-[6px] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer ${
                activeTab === 'dados'
                  ? 'bg-[#0081A7] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <ClipboardList className="w-4 h-4 shrink-0" />
              <span>Dados da Entrega</span>
            </button>

            <button
              id="patio-tab-carga"
              type="button"
              role="tab"
              aria-selected={activeTab === 'carga'}
              onClick={() => setActiveTab('carga')}
              className={`min-h-[46px] px-3 rounded-[6px] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer ${
                activeTab === 'carga'
                  ? 'bg-[#0081A7] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <Package className="w-4 h-4 shrink-0" />
              <span>Carga</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold font-data-mono tabular-nums ${
                  activeTab === 'carga'
                    ? 'bg-white text-[#0081A7]'
                    : 'bg-[#0081A7]/15 text-[#0081A7]'
                }`}
              >
                {loadingCargo ? '...' : cargoTotals.itensCount}
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-5 space-y-3.5 min-w-0">
          {/* ========================================== */}
          {/* TAB 1: DADOS DA ENTREGA (Somente Leitura)  */}
          {/* ========================================== */}
          {activeTab === 'dados' && (
            <div className="space-y-3">
              {/* Veículo & Carregamento */}
              <section className="bg-white rounded-[6px] border border-slate-200 p-3.5 shadow-2xs space-y-3">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#0081A7] flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5" />
                  <span>Expedição & Carregamento</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-[4px] p-2.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Veículo / Motorista
                    </div>
                    <div className="text-[15px] font-extrabold text-slate-900 mt-0.5 break-words">
                      {displayPlaca}
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-[4px] p-2.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Local de Carregamento
                    </div>
                    <div className="text-[15px] font-extrabold text-slate-900 mt-0.5">
                      {isMatriz ? 'MATRIZ (Mossoró/RN)' : 'FILIAL (Mossoró/RN)'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Receipt className="w-3 h-3 text-slate-400" />
                      <span>Nota Fiscal / Boleto</span>
                    </div>
                    <div className="text-sm font-bold font-data-mono text-slate-900 mt-0.5 break-words">
                      {selectedDelivery.boleto || 'Não informado'}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      <span>Registro do Pedido</span>
                    </div>
                    <div className="text-sm font-bold font-data-mono text-slate-900 mt-0.5">
                      {createdDate || formatShortDateBR(selectedDelivery.data_registro) || '-'}
                      {createdTime ? ` às ${createdTime}` : ''}
                    </div>
                  </div>
                </div>
              </section>

              {/* Vendedor & Contato */}
              <section className="bg-white rounded-[6px] border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  <span>Responsáveis & Contato</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Vendedor
                    </div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5 break-words">
                      {selectedDelivery.vendedor || 'Não informado'}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Cadastrado por
                    </div>
                    <div className="text-sm font-semibold text-slate-800 mt-0.5 break-words">
                      {selectedDelivery.cadastrador_entrega || 'Não informado'}
                    </div>
                  </div>
                </div>

                {selectedDelivery.telefone && (
                  <a
                    href={`tel:${String(selectedDelivery.telefone).replace(/\D/g, '')}`}
                    className="mt-1 min-h-[44px] w-full px-3 rounded-[6px] bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-between text-sm font-bold text-slate-800 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Phone className="w-4 h-4 text-[#0081A7]" />
                      <span>{selectedDelivery.telefone}</span>
                    </span>
                    <span className="text-xs font-bold text-[#0081A7]">Ligar</span>
                  </a>
                )}
              </section>

              {/* Endereço de Destino */}
              <section className="bg-white rounded-[6px] border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#0081A7]" />
                  <span>Endereço de Entrega</span>
                </div>

                <p className="text-sm font-medium text-slate-800 leading-relaxed break-words">
                  {addressDisplay.text || 'Endereço não informado'}
                </p>

                {selectedDelivery.endereco && (
                  <a
                    href={buildGoogleMapsDirectionsUrl(selectedDelivery.endereco)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] w-full px-3 rounded-[6px] bg-[#0081A7]/10 hover:bg-[#0081A7]/15 border border-[#0081A7]/30 text-[#0081A7] text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Abrir Localização no Mapa</span>
                  </a>
                )}
              </section>

              {/* Execução / Conclusão (se houver) */}
              {(hasStarted || isCompleted || selectedDelivery.como_foi_entrega) && (
                <section className="bg-white rounded-[6px] border border-slate-200 p-3.5 shadow-2xs space-y-2">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Status de Execução</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    {selectedDelivery.data_inicio && (
                      <div>
                        <div className="text-[10px] font-bold uppercase text-slate-500">Saída</div>
                        <div className="font-bold font-data-mono text-slate-900">
                          {formatShortDateBR(selectedDelivery.data_inicio)}{' '}
                          {formatShortTime(selectedDelivery.hora_inicio)}
                        </div>
                      </div>
                    )}
                    {selectedDelivery.data_conclusao && (
                      <div>
                        <div className="text-[10px] font-bold uppercase text-slate-500">Conclusão</div>
                        <div className="font-bold font-data-mono text-emerald-800">
                          {formatShortDateBR(selectedDelivery.data_conclusao)}{' '}
                          {formatShortTime(selectedDelivery.hora_conclusao)}
                        </div>
                      </div>
                    )}
                  </div>
                  {selectedDelivery.como_foi_entrega && (
                    <div className="pt-1 text-xs font-semibold text-slate-700">
                      Ocorrência: <span className="text-slate-900">{selectedDelivery.como_foi_entrega}</span>
                    </div>
                  )}
                </section>
              )}

              {/* Quick Thumb CTA to jump straight to Cargo */}
              <button
                id="btn-patio-goto-carga"
                type="button"
                onClick={() => setActiveTab('carga')}
                className="min-h-[48px] w-full px-4 rounded-[6px] bg-[#0081A7] hover:bg-[#006f90] active:scale-[0.99] text-white text-sm font-extrabold flex items-center justify-between shadow-sm transition-all cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Package className="w-4 h-4" />
                  <span>
                    Ver Carga e Materiais ({loadingCargo ? 'carregando...' : `${cargoTotals.itensCount} ${cargoTotals.itensCount === 1 ? 'item' : 'itens'}`})
                  </span>
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          )}

          {/* ========================================== */}
          {/* TAB 2: CARGA / MATERIAIS (Mobile-First)    */}
          {/* ========================================== */}
          {activeTab === 'carga' && (
            <div className="space-y-3">
              {/* Romaneio Header + Summary Metrics */}
              <div className="bg-slate-900 text-white rounded-[6px] p-3.5 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Boxes className="w-4 h-4 text-[#00D4FF] shrink-0" />
                    <span className="text-xs font-extrabold uppercase tracking-wider truncate">
                      Romaneio de Carga #{String(romaneioNum || '').padStart(7, '0')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadCargo(selectedDelivery)}
                    disabled={loadingCargo}
                    className="min-h-[34px] px-2.5 rounded-[4px] bg-white/10 hover:bg-white/20 text-[11px] font-bold text-cyan-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Atualizar lista de materiais"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingCargo ? 'animate-spin' : ''}`} />
                    <span>Atualizar</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-white/10 rounded-[4px] px-2.5 py-2 text-center">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                      Materiais
                    </div>
                    <div className="text-lg font-extrabold font-data-mono tabular-nums text-white mt-0.5">
                      {cargoTotals.itensCount}
                    </div>
                  </div>

                  <div className="bg-white/10 rounded-[4px] px-2.5 py-2 text-center">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                      Qtd. Total
                    </div>
                    <div className="text-lg font-extrabold font-data-mono tabular-nums text-[#00D4FF] mt-0.5">
                      {cargoTotals.totalQtd.toLocaleString('pt-BR')}
                    </div>
                  </div>

                  <div className="bg-white/10 rounded-[4px] px-2.5 py-2 text-center">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                      Peso Total
                    </div>
                    <div className="text-base sm:text-lg font-extrabold font-data-mono tabular-nums text-emerald-300 mt-0.5 truncate">
                      {cargoTotals.totalPeso > 0
                        ? `${cargoTotals.totalPeso.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} kg`
                        : '-'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Loading Skeleton */}
              {loadingCargo && (
                <div className="space-y-2.5" aria-live="polite">
                  {[1, 2, 3].map((k) => (
                    <div
                      key={k}
                      className="bg-white rounded-[6px] border border-slate-200 p-4 animate-pulse space-y-2.5"
                    >
                      <div className="flex justify-between">
                        <div className="h-4 w-24 bg-slate-200 rounded" />
                        <div className="h-6 w-16 bg-slate-200 rounded" />
                      </div>
                      <div className="h-5 w-3/4 bg-slate-200 rounded" />
                      <div className="h-3 w-1/2 bg-slate-100 rounded" />
                    </div>
                  ))}
                </div>
              )}

              {/* Error State with Retry */}
              {!loadingCargo && cargoError && (
                <div className="bg-rose-50 border border-rose-200 rounded-[6px] p-4 text-center space-y-3">
                  <AlertTriangle className="w-7 h-7 text-rose-600 mx-auto" />
                  <p className="text-sm font-bold text-rose-900">{cargoError}</p>
                  <button
                    type="button"
                    onClick={() => loadCargo(selectedDelivery)}
                    className="min-h-[44px] px-4 rounded-[6px] bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold uppercase tracking-wider cursor-pointer"
                  >
                    Tentar Novamente
                  </button>
                </div>
              )}

              {/* Empty State */}
              {!loadingCargo && !cargoError && items.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-[6px] p-6 text-center space-y-2">
                  <Layers className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-800">
                    Nenhum material cadastrado nesta carga
                  </p>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    Assim que a equipe adicionar os itens no romaneio desta entrega, eles aparecerão aqui para conferência no pátio.
                  </p>
                </div>
              )}

              {/* Mobile-First Material Cards List */}
              {!loadingCargo && !cargoError && items.length > 0 && (
                <div className="space-y-2.5" id="patio-cargo-items-list">
                  {items.map((item, idx) => {
                    const qtd = Number(item.quantidade) || 0;
                    const pesoUnit = Number(item.peso_unitario_kg) || 0;
                    const pesoTot = Number(item.peso_total_kg) || qtd * pesoUnit;
                    const codigo = String(item.codigo_material || '').trim();
                    const unidade = String(item.unidade || 'UN').trim().toUpperCase();

                    return (
                      <article
                        key={item.id || `${codigo}-${idx}`}
                        className="bg-white rounded-[6px] border border-slate-200 p-3.5 shadow-2xs space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="px-2 py-0.5 rounded-[4px] bg-slate-900 text-white text-[11px] font-extrabold font-data-mono tabular-nums">
                              #{String(idx + 1).padStart(2, '0')}
                            </span>
                            {codigo && (
                              <span className="px-2 py-0.5 rounded-[4px] bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold font-data-mono">
                                {codigo}
                              </span>
                            )}
                          </div>

                          {/* Highlighted Quantity + Unit Pill */}
                          <div className="px-3 py-1 rounded-[5px] bg-[#0081A7] text-white font-data-mono font-extrabold text-base sm:text-lg tabular-nums shrink-0 leading-none shadow-2xs">
                            {qtd.toLocaleString('pt-BR')}{' '}
                            <span className="text-xs font-bold text-cyan-100 uppercase">{unidade}</span>
                          </div>
                        </div>

                        {/* Full Material Description — Never Truncated */}
                        <h3 className="text-[15px] font-extrabold text-slate-900 leading-snug break-words">
                          {item.nome_material || 'Material sem descrição'}
                        </h3>

                        {/* Weight Details */}
                        {(pesoUnit > 0 || pesoTot > 0) && (
                          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-600 font-data-mono tabular-nums">
                            {pesoUnit > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Scale className="w-3.5 h-3.5 text-slate-400" />
                                <span>Unit.: {pesoUnit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} kg</span>
                              </span>
                            )}
                            {pesoTot > 0 && (
                              <span className="text-slate-900 font-bold">
                                Total: {pesoTot.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} kg
                              </span>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Observações do Romaneio */}
              {!loadingCargo && romaneio?.observacoes && romaneio.observacoes.trim() && (
                <div className="bg-amber-50 border border-amber-300 rounded-[6px] p-3.5 space-y-1">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    <span>Observações da Carga</span>
                  </div>
                  <p className="text-sm font-medium text-amber-950 leading-relaxed whitespace-pre-wrap break-words">
                    {romaneio.observacoes.trim()}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Thumb-Zone Footer (One-Hand Mobile Operation) */}
        <footer className="bg-white border-t border-slate-200 px-3.5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab((prev) => (prev === 'dados' ? 'carga' : 'dados'))}
              className="min-h-[46px] px-3 rounded-[6px] bg-slate-100 hover:bg-slate-200 active:scale-[0.98] border border-slate-300 text-slate-800 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              {activeTab === 'dados' ? (
                <>
                  <Package className="w-4 h-4 text-[#0081A7]" />
                  <span>Ver Carga ({cargoTotals.itensCount})</span>
                </>
              ) : (
                <>
                  <ClipboardList className="w-4 h-4 text-[#0081A7]" />
                  <span>Ver Dados</span>
                </>
              )}
            </button>

            <button
              id="btn-close-patio-modal"
              type="button"
              onClick={closeModal}
              className="min-h-[46px] px-4 rounded-[6px] bg-slate-900 hover:bg-slate-800 active:scale-[0.98] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span>Fechar</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
