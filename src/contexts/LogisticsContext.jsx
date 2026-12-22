import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { deliveriesService } from '../services/deliveriesService';
import { collectionsService } from '../services/collectionsService';
import { adminService } from '../services/adminService';
import { fetchLegacyArchive } from '../services/reportsService';
import { useAuth } from './AuthContext';
import { useSound } from './SoundContext';
import { useSupabaseRealtime, broadcastLogisticsEvent } from '../hooks/useSupabaseRealtime';
import { notificationService } from '../lib/notificationService';

const LogisticsContext = createContext(null);

function buildRowsFingerprint(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '0';
  return `${rows.length}|` + rows
    .map((r) =>
      [
        r.id,
        r.updated_at || '',
        r.status || '',
        r.coluna || r.coluna_kanban || '',
        r.endereco || '',
        r.cliente || r.fornecedor || '',
        r.placa || '',
        r.vendedor || r.responsavel || '',
        r.data_registro || '',
        r.data_conclusao || '',
        r.km_total ?? '',
        r.valor_entrega ?? '',
        r.frete ?? '',
        r.urgente ? 1 : 0,
      ].join('~')
    )
    .join(';');
}

export const isItemForMotorista = (item, profile) => {
  if (!item || !profile) return false;

  // Normalization helper (lowercase alphanumeric only)
  const norm = (str) => (str ? String(str).toLowerCase().replace(/[^a-z0-9]/g, '') : '');

  const profPlaca = norm(profile.placa);
  const itemPlaca = norm(item.placa);
  const profEmailPrefix = norm(profile.email ? profile.email.split('@')[0] : '');
  const profName = norm(profile.nome ? profile.nome.replace(/\(.*?\)/g, '') : '');
  const profMotoristaId = profile.motorista_id ? String(profile.motorista_id) : '';
  const profUserId = profile.id ? String(profile.id) : '';

  // 1. Direct motorista_id match if both are present
  if (item.motorista_id && profMotoristaId && String(item.motorista_id) === profMotoristaId) {
    return true;
  }

  // 2. Direct user_id match
  if (item.user_id && profUserId && String(item.user_id) === profUserId) {
    return true;
  }

  // 3. Match by vehicle plate in either direction (e.g. 'RGF9F21' in 'RGF9F21 (Jefferson)')
  if (profPlaca && itemPlaca && (itemPlaca.includes(profPlaca) || profPlaca.includes(itemPlaca))) {
    return true;
  }

  // 4. Match by driver name in item plate/motorista fields/responsavel
  if (profName && profName.length >= 3) {
    if (itemPlaca && itemPlaca.includes(profName)) return true;
    if (item.motorista?.nome && norm(item.motorista.nome).includes(profName)) return true;
    if (item.responsavel && norm(item.responsavel).includes(profName)) return true;
  }

  // 5. Match by email prefix
  if (profEmailPrefix && profEmailPrefix.length >= 3) {
    if (itemPlaca && itemPlaca.includes(profEmailPrefix)) return true;
    if (item.motorista?.nome && norm(item.motorista.nome).includes(profEmailPrefix)) return true;
    if (item.responsavel && norm(item.responsavel).includes(profEmailPrefix)) return true;
  }

  // 6. Token matching: check individual words in profile name (e.g., "Jefferson" in "Jefferson (Motorista)")
  if (profile.nome) {
    const tokens = profile.nome.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(t => t.length >= 3 && t !== 'motorista');
    for (const token of tokens) {
      if (itemPlaca && itemPlaca.includes(token)) return true;
      if (item.motorista?.nome && norm(item.motorista.nome).includes(token)) return true;
    }
  }

  return false;
};

export function LogisticsProvider({ children }) {
  const { user, profile, isMotorista, isEncarregadoPatio } = useAuth();
  const isAuthenticated = Boolean(user);
  const { playSuccess, playAlert, playDriverAlert, playWarning, playClick } = useSound();

  // Data states
  const [deliveries, setDeliveries] = useState([]);
  const [collections, setCollections] = useState([]);
  const [historicalDeliveries, setHistoricalDeliveries] = useState([]);
  const [historicalCollections, setHistoricalCollections] = useState([]);
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const [historicalLoaded, setHistoricalLoaded] = useState(false);
  const [historicalError, setHistoricalError] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [sellers, setSellers] = useState([]);
  const [profiles, setProfiles] = useState([]);

  // UI state
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTabState] = useState('coletas'); // 'coletas' | 'entregas' | 'dashboard' | 'admin'

  const setActiveTab = useCallback(
    (nextTab) => {
      if (isEncarregadoPatio) {
        setActiveTabState('entregas');
        return;
      }
      setActiveTabState(nextTab);
    },
    [isEncarregadoPatio]
  );

  // Encarregado de Pátio always stays locked to the Entregas board
  useEffect(() => {
    if (isEncarregadoPatio && activeTab !== 'entregas') {
      setActiveTabState('entregas');
    }
  }, [isEncarregadoPatio, activeTab]);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedVehicleFilter, setSelectedVehicleFilter] = useState('all');
  const [selectedDriverFilter, setSelectedDriverFilter] = useState('all');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('all');
  const [selectedDockFilter, setSelectedDockFilter] = useState('all');

  // Modals state
  const [deliveryModalOpen, setDeliveryModalOpen] = useState(false);
  const [selectedDelivery, setSelectedDelivery] = useState(null);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [selectedCollection, setSelectedCollection] = useState(null);
  const [romaneioModalOpen, setRomaneioModalOpen] = useState(false);
  const [selectedRomaneioDelivery, setSelectedRomaneioDelivery] = useState(null);

  // In-App Push Banner & Toasts
  const [pushNotification, setPushNotification] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, title: '', message: '', onConfirm: null });
  const [alertDialog, setAlertDialog] = useState({ isOpen: false, title: '', message: '', type: 'info' });

  // Refs for Tracking Previous Data & Realtime Sync State
  const previousDeliveriesMapRef = useRef(new Map());
  const previousCollectionsMapRef = useRef(new Map());
  const deliveriesFingerprintRef = useRef('');
  const collectionsFingerprintRef = useRef('');
  const lastDeliveryCursorRef = useRef(null);
  const lastCollectionCursorRef = useRef(null);
  const realtimeConnectedRef = useRef(false);
  const isInitialLoadDoneRef = useRef(false);
  const syncInFlightRef = useRef(null);
  const syncPendingRef = useRef(false);
  const lastSyncAtRef = useRef(0);
  const trailingSyncTimerRef = useRef(null);
  const historicalPromiseRef = useRef(null);

  const extractMaxCursorIso = useCallback((rows, currentCursor) => {
    let maxMs = currentCursor ? Date.parse(currentCursor) : 0;
    if (!Number.isFinite(maxMs)) maxMs = 0;
    if (Array.isArray(rows)) {
      for (const r of rows) {
        const t1 = r?.updated_at ? Date.parse(r.updated_at) : 0;
        const t2 = r?.created_at ? Date.parse(r.created_at) : 0;
        const best = Math.max(Number.isFinite(t1) ? t1 : 0, Number.isFinite(t2) ? t2 : 0);
        if (best > maxMs) maxMs = best;
      }
    }
    return maxMs > 0 ? new Date(maxMs).toISOString() : (currentCursor || new Date().toISOString());
  }, []);

  const toSafeSinceIso = useCallback((cursorIso) => {
    if (!cursorIso) return null;
    const ms = Date.parse(cursorIso);
    if (!Number.isFinite(ms)) return null;
    // Margem de 5s para evitar perda por diferença de relógio entre servidor e cliente
    return new Date(Math.max(0, ms - 5000)).toISOString();
  }, []);

  const sortByCreatedDesc = useCallback((rows) => {
    return [...rows].sort((a, b) => {
      const ta = a?.created_at ? Date.parse(a.created_at) : 0;
      const tb = b?.created_at ? Date.parse(b.created_at) : 0;
      if (tb !== ta) return tb - ta;
      return Number(b?.id || 0) - Number(a?.id || 0);
    });
  }, []);

  const ensureHistoricalArchiveLoaded = useCallback(async (force = false) => {
    if (!force && historicalLoaded) {
      return { deliveries: historicalDeliveries, collections: historicalCollections };
    }
    if (!force && historicalPromiseRef.current) {
      return historicalPromiseRef.current;
    }

    const req = (async () => {
      try {
        setHistoricalLoading(true);
        setHistoricalError(null);
        const archive = await fetchLegacyArchive(force);
        const dels = Array.isArray(archive?.deliveries) ? archive.deliveries : [];
        const cols = Array.isArray(archive?.collections) ? archive.collections : [];
        setHistoricalDeliveries(dels);
        setHistoricalCollections(cols);
        setHistoricalLoaded(true);
        return { deliveries: dels, collections: cols };
      } catch (err) {
        const msg = err?.message || 'Falha ao carregar arquivo histórico pré-Set/26';
        setHistoricalError(msg);
        return { deliveries: [], collections: [] };
      } finally {
        setHistoricalLoading(false);
        historicalPromiseRef.current = null;
      }
    })();

    historicalPromiseRef.current = req;
    return req;
  }, [historicalLoaded, historicalDeliveries, historicalCollections]);

  const clearPushNotification = useCallback(() => {
    setPushNotification(null);
  }, []);

  // Quick helper to open delivery with romaneio
  const openRomaneio = useCallback((delivery) => {
    setSelectedDelivery(delivery);
    setDeliveryModalOpen(true);
  }, []);

  // Address History for Autocomplete
  const [addressHistory, setAddressHistory] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('logisticsAddressHistory') || '[]');
    } catch {
      return [];
    }
  });

  const saveAddressToHistory = useCallback((address) => {
    if (!address || address.trim().length < 3) return;
    const cleanAddr = address.trim();
    setAddressHistory(prev => {
      const filtered = prev.filter(a => a.toLowerCase() !== cleanAddr.toLowerCase());
      const updated = [cleanAddr, ...filtered].slice(0, 20);
      localStorage.setItem('logisticsAddressHistory', JSON.stringify(updated));
      return updated;
    });
  }, []);

  const addToast = useCallback((message, type = 'info', duration = 4000) => {
    const id = Date.now() + Math.random().toString(36).substring(2, 5);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, duration);
  }, []);

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const showConfirm = useCallback(({ title, message, confirmText, cancelText, onConfirm, isDestructive = false }) => {
    setConfirmDialog({
      isOpen: true,
      title,
      message,
      confirmText: confirmText || 'Confirmar',
      cancelText: cancelText || 'Cancelar',
      onConfirm,
      isDestructive,
    });
  }, []);

  const closeConfirm = useCallback(() => {
    setConfirmDialog(prev => ({ ...prev, isOpen: false }));
  }, []);

  const showAlert = useCallback(({ title, message, type = 'info' }) => {
    setAlertDialog({
      isOpen: true,
      title,
      message,
      type,
    });
  }, []);

  const closeAlert = useCallback(() => {
    setAlertDialog(prev => ({ ...prev, isOpen: false }));
  }, []);

  // Request browser notification permission automatically
  useEffect(() => {
    if (notificationService.isSupported() && notificationService.getPermission() === 'default') {
      notificationService.requestPermission().catch(() => { });
    }
  }, []);

  // Aplica delta cirúrgico de entregas no state (dispara alertas e só re-renderiza se algo realmente mudou)
  const applyDeliveriesDelta = useCallback((incomingRows = [], { deletedIds = [], notify = true } = {}) => {
    const validIncoming = Array.isArray(incomingRows) ? incomingRows.filter(Boolean) : [];
    const validDeleted = Array.isArray(deletedIds) ? deletedIds.filter((x) => x !== undefined && x !== null) : [];
    if (validIncoming.length === 0 && validDeleted.length === 0) return;

    const prevMap = previousDeliveriesMapRef.current;

    if (notify && isInitialLoadDoneRef.current) {
      for (const item of validIncoming) {
        if (!prevMap.has(item.id)) {
          const isForCurrentDriver = isMotorista && isItemForMotorista(item, profile);

          if (isForCurrentDriver) {
            if (playDriverAlert) playDriverAlert();
            addToast(`🚨 NOVA ENTREGA ATRIBUÍDA: ${item.cliente || 'Cliente'}!`, 'success', 10000);

            notificationService.triggerNotification({
              title: '🚚 Nova Entrega Atribuída a Você!',
              body: `Destino: ${item.cliente}\nEndereço: ${item.endereco || 'A definir'}`,
              tag: 'del-' + item.id,
              data: item,
            });

            setPushNotification({
              title: item.cliente || 'Nova Entrega',
              message: item.endereco ? `Endereço: ${item.endereco}` : 'Toque para abrir a entrega.',
              type: 'delivery',
              item: item,
              isForMe: true,
            });
          } else if (!isMotorista) {
            if (playAlert) playAlert();
            addToast(`📦 Nova entrega: ${item.cliente || ''}`);

            setPushNotification({
              title: `Nova entrega: ${item.cliente || 'Sem cliente'}`,
              message: item.endereco || 'Adicionada ao painel',
              type: 'delivery',
              item: item,
              isForMe: false,
            });
          }
        } else {
          const oldItem = prevMap.get(item.id);
          if (item.status === 'concluido' && oldItem?.status !== 'concluido') {
            if (playSuccess) playSuccess();
            addToast(`✅ Entrega de ${item.cliente || ''} concluída!`, 'info');

            if (!isMotorista) {
              notificationService.triggerNotification({
                title: '✅ Entrega Finalizada!',
                body: `O motorista concluiu a entrega de ${item.cliente || ''}`,
                tag: 'del-concl-' + item.id,
              });

              setPushNotification({
                title: `Entrega Concluída: ${item.cliente || ''}`,
                message: `KM Total: ${item.km_total || 0} km | ${item.como_foi_entrega || 'Concluída com sucesso'}`,
                type: 'concluded',
                item: item,
                isForMe: false,
              });
            }
          }
        }
      }
    }

    const nextMap = new Map(prevMap);
    for (const delId of validDeleted) {
      nextMap.delete(delId);
      nextMap.delete(Number(delId));
    }
    for (const item of validIncoming) {
      const existing = nextMap.get(item.id);
      nextMap.set(item.id, existing ? { ...existing, ...item } : item);
    }

    const mergedRows = sortByCreatedDesc(Array.from(nextMap.values()));
    previousDeliveriesMapRef.current = nextMap;
    lastDeliveryCursorRef.current = extractMaxCursorIso(validIncoming, lastDeliveryCursorRef.current);

    const nextDelFp = buildRowsFingerprint(mergedRows);
    if (nextDelFp !== deliveriesFingerprintRef.current) {
      deliveriesFingerprintRef.current = nextDelFp;
      setDeliveries(mergedRows);
    }
  }, [isMotorista, profile, playDriverAlert, playAlert, playSuccess, addToast, sortByCreatedDesc, extractMaxCursorIso]);

  // Aplica delta cirúrgico de coletas no state (dispara alertas e só re-renderiza se algo realmente mudou)
  const applyCollectionsDelta = useCallback((incomingRows = [], { deletedIds = [], notify = true } = {}) => {
    const validIncoming = Array.isArray(incomingRows) ? incomingRows.filter(Boolean) : [];
    const validDeleted = Array.isArray(deletedIds) ? deletedIds.filter((x) => x !== undefined && x !== null) : [];
    if (validIncoming.length === 0 && validDeleted.length === 0) return;

    const prevColMap = previousCollectionsMapRef.current;

    if (notify && isInitialLoadDoneRef.current) {
      for (const item of validIncoming) {
        if (!prevColMap.has(item.id)) {
          const isForCurrentDriver = isMotorista && isItemForMotorista(item, profile);

          if (isForCurrentDriver) {
            if (playDriverAlert) playDriverAlert();
            addToast(`🚨 NOVA COLETA ATRIBUÍDA: ${item.fornecedor || 'Fornecedor'}!`, 'success', 10000);

            notificationService.triggerNotification({
              title: '📦 Nova Coleta Atribuída a Você!',
              body: `Fornecedor: ${item.fornecedor}\nEndereço: ${item.endereco || 'A definir'}`,
              tag: 'col-' + item.id,
              data: item,
            });

            setPushNotification({
              title: item.fornecedor || 'Nova Coleta',
              message: item.endereco ? `Endereço: ${item.endereco}` : 'Toque para abrir a coleta.',
              type: 'collection',
              item: item,
              isForMe: true,
            });
          } else if (!isMotorista && !isEncarregadoPatio) {
            if (playAlert) playAlert();
            addToast(`📥 Nova coleta: ${item.fornecedor || ''}`);

            setPushNotification({
              title: `Nova coleta: ${item.fornecedor || ''}`,
              message: item.endereco || 'Adicionada ao painel',
              type: 'collection',
              item: item,
              isForMe: false,
            });
          }
        } else {
          const oldItem = prevColMap.get(item.id);
          if (item.status === 'concluido' && oldItem?.status !== 'concluido' && !isEncarregadoPatio) {
            if (playSuccess) playSuccess();
            addToast(`✅ Coleta de ${item.fornecedor || ''} concluída!`, 'info');
          }
        }
      }
    }

    const nextMap = new Map(prevColMap);
    for (const delId of validDeleted) {
      nextMap.delete(delId);
      nextMap.delete(Number(delId));
    }
    for (const item of validIncoming) {
      const existing = nextMap.get(item.id);
      nextMap.set(item.id, existing ? { ...existing, ...item } : item);
    }

    const mergedRows = sortByCreatedDesc(Array.from(nextMap.values()));
    previousCollectionsMapRef.current = nextMap;
    lastCollectionCursorRef.current = extractMaxCursorIso(validIncoming, lastCollectionCursorRef.current);

    const nextColFp = buildRowsFingerprint(mergedRows);
    if (nextColFp !== collectionsFingerprintRef.current) {
      collectionsFingerprintRef.current = nextColFp;
      setCollections(mergedRows);
    }
  }, [isMotorista, isEncarregadoPatio, profile, playDriverAlert, playAlert, playSuccess, addToast, sortByCreatedDesc, extractMaxCursorIso]);

  // Delta Synchronizer (busca APENAS registros alterados desde o último cursor — 0 piscadas e ~0 KB quando ocioso)
  const performRealtimeSync = useCallback(async ({ minCooldownMs = 15000, force = false } = {}) => {
    if (syncInFlightRef.current) {
      syncPendingRef.current = true;
      return syncInFlightRef.current;
    }

    const elapsed = Date.now() - lastSyncAtRef.current;
    if (!force && elapsed < minCooldownMs) {
      return undefined;
    }

    const runSync = (async () => {
      try {
        lastSyncAtRef.current = Date.now();
        const delSince = toSafeSinceIso(lastDeliveryCursorRef.current);
        const colSince = toSafeSinceIso(lastCollectionCursorRef.current);

        const [freshDeliveries, freshCollections] = await Promise.all([
          (delSince ? deliveriesService.getUpdatedSince(delSince) : deliveriesService.getAll()).catch(() => []),
          (colSince ? collectionsService.getUpdatedSince(colSince) : collectionsService.getAll()).catch(() => []),
        ]);

        if (Array.isArray(freshDeliveries) && freshDeliveries.length > 0) {
          applyDeliveriesDelta(freshDeliveries, { notify: true });
        }
        if (Array.isArray(freshCollections) && freshCollections.length > 0) {
          applyCollectionsDelta(freshCollections, { notify: true });
        }

        isInitialLoadDoneRef.current = true;
      } catch (err) {
        console.debug('Realtime delta sync notice:', err);
      }
    })();

    syncInFlightRef.current = runSync;
    try {
      return await runSync;
    } finally {
      syncInFlightRef.current = null;
      lastSyncAtRef.current = Date.now();
      if (syncPendingRef.current) {
        syncPendingRef.current = false;
        clearTimeout(trailingSyncTimerRef.current);
        trailingSyncTimerRef.current = setTimeout(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            performRealtimeSync({ force: true });
          }
        }, 1500);
      }
    }
  }, [toSafeSinceIso, applyDeliveriesDelta, applyCollectionsDelta]);

  // Handler cirúrgico por evento Realtime/Broadcast (busca no máximo 1 registro por ID em vez de baixar tudo)
  const handleDeliveryRealtimeEvent = useCallback(async (payload) => {
    try {
      const evt = String(payload?.eventType || '').toUpperCase();
      const targetId = payload?.new?.id ?? payload?.old?.id;

      if (evt === 'DELETE' || evt === 'DELETED') {
        if (targetId !== undefined && targetId !== null) {
          applyDeliveriesDelta([], { deletedIds: [targetId], notify: false });
        }
        return;
      }

      if (targetId === undefined || targetId === null) {
        performRealtimeSync({ minCooldownMs: 3000 });
        return;
      }

      // Evita fetch duplicado se o estado local já possui a mesma versão (ex.: própria edição ou broadcast+CDC)
      const existing = previousDeliveriesMapRef.current.get(targetId);
      const incomingUpd = payload?.new?.updated_at;
      if (existing && incomingUpd && existing.updated_at === incomingUpd) {
        return;
      }

      // Se veio por broadcast já com relações completas (motorista/veiculo), aplica imediatamente com 0 KB de REST
      if (payload?.isBroadcast && payload?.new && ('motorista' in payload.new || 'veiculo' in payload.new)) {
        applyDeliveriesDelta([payload.new], { notify: true });
        return;
      }

      const freshRow = await deliveriesService.getSummaryById(targetId).catch(() => null);
      if (freshRow) {
        applyDeliveriesDelta([freshRow], { notify: true });
      } else if (payload?.new) {
        applyDeliveriesDelta([payload.new], { notify: true });
      }
    } catch (err) {
      console.debug('Delivery realtime item sync notice:', err);
    }
  }, [applyDeliveriesDelta, performRealtimeSync]);

  const handleCollectionRealtimeEvent = useCallback(async (payload) => {
    try {
      const evt = String(payload?.eventType || '').toUpperCase();
      const targetId = payload?.new?.id ?? payload?.old?.id;

      if (evt === 'DELETE' || evt === 'DELETED') {
        if (targetId !== undefined && targetId !== null) {
          applyCollectionsDelta([], { deletedIds: [targetId], notify: false });
        }
        return;
      }

      if (targetId === undefined || targetId === null) {
        performRealtimeSync({ minCooldownMs: 3000 });
        return;
      }

      const existing = previousCollectionsMapRef.current.get(targetId);
      const incomingUpd = payload?.new?.updated_at;
      if (existing && incomingUpd && existing.updated_at === incomingUpd) {
        return;
      }

      if (payload?.isBroadcast && payload?.new && ('motorista' in payload.new || 'veiculo' in payload.new)) {
        applyCollectionsDelta([payload.new], { notify: true });
        return;
      }

      const freshRow = await collectionsService.getById(targetId).catch(() => null);
      if (freshRow) {
        applyCollectionsDelta([freshRow], { notify: true });
      } else if (payload?.new) {
        applyCollectionsDelta([payload.new], { notify: true });
      }
    } catch (err) {
      console.debug('Collection realtime item sync notice:', err);
    }
  }, [applyCollectionsDelta, performRealtimeSync]);

  // Initial Full Load Data
  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const loadErrors = [];
      const [dels, cols, drvs, vehs, mats, sels, profs] = await Promise.all([
        deliveriesService.getAll().catch((err) => { loadErrors.push(err); return []; }),
        collectionsService.getAll().catch((err) => { loadErrors.push(err); return []; }),
        adminService.getDrivers().catch(() => []),
        adminService.getVehicles().catch(() => []),
        adminService.getMaterials().catch(() => []),
        adminService.getSellers().catch(() => []),
        adminService.getProfiles().catch(() => []),
      ]);

      if (loadErrors.length > 0) {
        console.error('Error loading core logistics tables:', loadErrors[0]);
        const errMsg = loadErrors[0]?.message || 'Falha ao consultar Supabase';
        addToast(`Erro ao carregar dados do servidor: ${errMsg}`, 'error', 10000);
      }

      const delMap = new Map();
      dels.forEach(d => delMap.set(d.id, d));
      previousDeliveriesMapRef.current = delMap;
      lastDeliveryCursorRef.current = extractMaxCursorIso(dels, null);

      const colMap = new Map();
      cols.forEach(c => colMap.set(c.id, c));
      previousCollectionsMapRef.current = colMap;
      lastCollectionCursorRef.current = extractMaxCursorIso(cols, null);

      isInitialLoadDoneRef.current = true;
      lastSyncAtRef.current = Date.now();

      const nextDelFp = buildRowsFingerprint(dels);
      if (!silent || nextDelFp !== deliveriesFingerprintRef.current) {
        deliveriesFingerprintRef.current = nextDelFp;
        setDeliveries(dels);
      }
      const nextColFp = buildRowsFingerprint(cols);
      if (!silent || nextColFp !== collectionsFingerprintRef.current) {
        collectionsFingerprintRef.current = nextColFp;
        setCollections(cols);
      }
      setDrivers(drvs);
      setVehicles(vehs);
      setMaterials(mats);
      setSellers(sels);
      setProfiles(profs);
    } catch (err) {
      console.error('Error loading logistics data:', err);
      addToast('Erro ao carregar dados do servidor', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    if (!isAuthenticated) {
      isInitialLoadDoneRef.current = false;
      realtimeConnectedRef.current = false;
      setLoading(false);
      return;
    }
    loadData();
  }, [isAuthenticated, loadData]);

  // Warm legacy Mar-Sep 2026 Google Sheets archive silently once after initial render (0 Supabase egress)
  useEffect(() => {
    if (!isAuthenticated || loading || historicalLoaded) return undefined;
    const timer = setTimeout(() => {
      ensureHistoricalArchiveLoaded().catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [isAuthenticated, loading, historicalLoaded, ensureHistoricalArchiveLoaded]);

  // Visibility-aware Delta fallback sync (5 min silencioso quando visível + reconciliação ao voltar para aba)
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const pollInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        performRealtimeSync({ minCooldownMs: 120000 });
      }
    }, 300000);

    const handleVisibleSync = () => {
      if (document.visibilityState === 'visible') {
        performRealtimeSync({ minCooldownMs: 20000 });
      }
    };

    window.addEventListener('focus', handleVisibleSync);
    window.addEventListener('online', handleVisibleSync);
    document.addEventListener('visibilitychange', handleVisibleSync);

    return () => {
      clearInterval(pollInterval);
      clearTimeout(trailingSyncTimerRef.current);
      window.removeEventListener('focus', handleVisibleSync);
      window.removeEventListener('online', handleVisibleSync);
      document.removeEventListener('visibilitychange', handleVisibleSync);
    };
  }, [isAuthenticated, performRealtimeSync]);

  // Hook for Supabase WebSocket & Instant Broadcast Channels (atualização por item — sem getAll repetitivo)
  useSupabaseRealtime({
    enabled: isAuthenticated,
    onDeliveriesChange: handleDeliveryRealtimeEvent,
    onCollectionsChange: handleCollectionRealtimeEvent,
    onStatusChange: (status) => {
      const wasConnected = realtimeConnectedRef.current;
      realtimeConnectedRef.current = status === 'SUBSCRIBED';
      if (status === 'SUBSCRIBED' && !wasConnected && isInitialLoadDoneRef.current) {
        performRealtimeSync({ minCooldownMs: 5000 });
      }
    },
    onGeneralChange: async (table, payload) => {
      if (table === 'romaneios') {
        const entregaId = payload?.new?.entrega_id ?? payload?.old?.entrega_id;
        if (entregaId) {
          const freshDelivery = await deliveriesService.getSummaryById(entregaId).catch(() => null);
          if (freshDelivery) applyDeliveriesDelta([freshDelivery], { notify: false });
        } else {
          performRealtimeSync({ minCooldownMs: 5000 });
        }
      } else if (table === 'motoristas') {
        const d = await adminService.getDrivers().catch(() => []);
        setDrivers(d);
      } else if (table === 'veiculos') {
        const v = await adminService.getVehicles().catch(() => []);
        setVehicles(v);
      } else if (table === 'vendedores') {
        const s = await adminService.getSellers().catch(() => []);
        setSellers(s);
      } else if (table === 'profiles') {
        const p = await adminService.getProfiles().catch(() => []);
        setProfiles(p);
      } else {
        performRealtimeSync({ minCooldownMs: 5000 });
      }
    },
  });

  // ---------------- DELIVERY ACTIONS ----------------
  const createDelivery = async (formData) => {
    try {
      const created = await deliveriesService.create(formData);
      applyDeliveriesDelta([created], { notify: false });
      if (formData.endereco) saveAddressToHistory(formData.endereco);
      playAlert();
      addToast('Nova entrega registrada!');
      broadcastLogisticsEvent('delivery_created', created);
      return created;
    } catch (err) {
      console.error('Error creating delivery:', err);
      playWarning();
      addToast(`Falha ao criar entrega: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const updateDelivery = async (id, updates) => {
    try {
      const updated = await deliveriesService.update(id, updates);
      applyDeliveriesDelta([updated], { notify: false });
      if (updates.endereco) saveAddressToHistory(updates.endereco);
      playSuccess();
      addToast('Entrega atualizada com sucesso!');
      broadcastLogisticsEvent(updates.status === 'concluido' ? 'delivery_concluded' : 'delivery_updated', updated);
      return updated;
    } catch (err) {
      console.error('Error updating delivery:', err);
      playWarning();
      addToast(`Falha ao atualizar entrega: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const deleteDelivery = async (id) => {
    try {
      await deliveriesService.delete(id);
      applyDeliveriesDelta([], { deletedIds: [id], notify: false });
      playSuccess();
      addToast('Entrega removida.');
      broadcastLogisticsEvent('delivery_deleted', { id });
    } catch (err) {
      console.error('Error deleting delivery:', err);
      playWarning();
      addToast(`Falha ao remover entrega: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const moveDeliveryColumn = async (id, newColumn) => {
    if (String(id).startsWith('legacy-')) return;
    // Optimistic UI update: preserves original creation date_registro & hora_registro
    setDeliveries(prev => prev.map(d => d.id === id ? {
      ...d,
      coluna: newColumn,
    } : d));

    try {
      const updated = await deliveriesService.updateColumn(id, newColumn);
      applyDeliveriesDelta([updated], { notify: false });
      broadcastLogisticsEvent('delivery_updated', updated);
    } catch (err) {
      console.error('Error moving delivery column:', err);
      loadData(true);
      addToast('Erro ao mover cartão no quadro.', 'error');
    }
  };

  const startDeliveryAction = async (id, data) => {
    try {
      const updated = await deliveriesService.startDelivery(id, data);
      applyDeliveriesDelta([updated], { notify: false });
      playSuccess();
      addToast('Entrega iniciada! Rota em andamento.');
      broadcastLogisticsEvent('delivery_updated', updated);
      return updated;
    } catch (err) {
      console.error('Error starting delivery:', err);
      playWarning();
      addToast(`Erro ao iniciar entrega: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const concludeDeliveryAction = async (id, data) => {
    try {
      const updated = await deliveriesService.concludeDelivery(id, data);
      applyDeliveriesDelta([updated], { notify: false });
      playSuccess();
      addToast('Entrega finalizada com sucesso!');
      broadcastLogisticsEvent('delivery_concluded', updated);
      return updated;
    } catch (err) {
      console.error('Error concluding delivery:', err);
      playWarning();
      addToast(`Erro ao concluir entrega: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  // ---------------- COLLECTION ACTIONS ----------------
  const createCollection = async (formData) => {
    try {
      const created = await collectionsService.create(formData);
      applyCollectionsDelta([created], { notify: false });
      playAlert();
      addToast('Nova coleta registrada!');
      broadcastLogisticsEvent('collection_created', created);
      return created;
    } catch (err) {
      console.error('Error creating collection:', err);
      playWarning();
      addToast(`Falha ao cadastrar coleta: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const updateCollection = async (id, updates) => {
    try {
      const updated = await collectionsService.update(id, updates);
      applyCollectionsDelta([updated], { notify: false });
      playSuccess();
      addToast('Coleta atualizada com sucesso!');
      broadcastLogisticsEvent(updates.status === 'concluido' ? 'collection_concluded' : 'collection_updated', updated);
      return updated;
    } catch (err) {
      console.error('Error updating collection:', err);
      playWarning();
      addToast(`Falha ao atualizar coleta: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const deleteCollection = async (id) => {
    try {
      await collectionsService.delete(id);
      applyCollectionsDelta([], { deletedIds: [id], notify: false });
      playSuccess();
      addToast('Coleta removida.');
      broadcastLogisticsEvent('collection_deleted', { id });
    } catch (err) {
      console.error('Error deleting collection:', err);
      playWarning();
      addToast(`Falha ao remover coleta: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  const moveCollectionColumn = async (id, newColumn) => {
    if (String(id).startsWith('legacy-')) return;
    // Optimistic UI update: preserves original creation data_registro & hora_registro
    setCollections(prev => prev.map(c => c.id === id ? {
      ...c,
      coluna_kanban: newColumn,
    } : c));

    try {
      const updated = await collectionsService.updateColumn(id, newColumn);
      applyCollectionsDelta([updated], { notify: false });
      broadcastLogisticsEvent('collection_updated', updated);
    } catch (err) {
      console.error('Error moving collection column:', err);
      loadData(true);
      addToast('Erro ao mover cartão de coleta.', 'error');
    }
  };

  const toggleDeliveryUrgent = async (id, currentVal) => {
    if (String(id).startsWith('legacy-')) return;
    const nextVal = !currentVal;
    setDeliveries(prev => prev.map(d => (d.id === id ? { ...d, urgente: nextVal } : d)));
    try {
      const updated = await deliveriesService.update(id, { urgente: nextVal });
      applyDeliveriesDelta([updated], { notify: false });
      broadcastLogisticsEvent('delivery_updated', updated);
      if (nextVal) {
        if (playAlert) playAlert();
        addToast('🚨 Entrega marcada como URGENTE! Fixada no topo.', 'warning');
      } else {
        addToast('Urgência da entrega desmarcada.');
      }
    } catch (err) {
      console.error('Error toggling delivery urgency:', err);
      loadData(true);
      addToast('Erro ao atualizar urgência da entrega.', 'error');
    }
  };

  const toggleCollectionUrgent = async (id, currentVal) => {
    if (String(id).startsWith('legacy-')) return;
    const nextVal = !currentVal;
    setCollections(prev => prev.map(c => (c.id === id ? { ...c, urgente: nextVal } : c)));
    try {
      const updated = await collectionsService.update(id, { urgente: nextVal });
      applyCollectionsDelta([updated], { notify: false });
      broadcastLogisticsEvent('collection_updated', updated);
      if (nextVal) {
        if (playAlert) playAlert();
        addToast('🚨 Coleta marcada como URGENTE! Fixada no topo.', 'warning');
      } else {
        addToast('Urgência da coleta desmarcada.');
      }
    } catch (err) {
      console.error('Error toggling collection urgency:', err);
      loadData(true);
      addToast('Erro ao atualizar urgência da coleta.', 'error');
    }
  };

  const concludeCollectionAction = async (id, data) => {
    try {
      const updated = await collectionsService.update(id, data);
      applyCollectionsDelta([updated], { notify: false });
      playSuccess();
      addToast('Coleta finalizada com sucesso!');
      broadcastLogisticsEvent('collection_concluded', updated);
      return updated;
    } catch (err) {
      console.error('Error concluding collection:', err);
      playWarning();
      addToast(`Erro ao concluir coleta: ${err.message || ''}`, 'error');
      throw err;
    }
  };

  // ---------------- LIMPAR SEMANA (CLEAR COMPLETED FROM VIEW) ----------------
  const clearBoard = useCallback(() => {
    showConfirm({
      title: 'Limpar Semana',
      message: 'Deseja apagar os cards CONCLUÍDOS desta aba? Os cards pendentes serão mantidos e nenhum dado histórico será perdido.',
      confirmText: 'Limpar Agora',
      isDestructive: true,
      onConfirm: () => {
        if (activeTab === 'coletas') {
          setCollections(prev => (Array.isArray(prev) ? prev : []).filter(c => c.status !== 'concluido'));
        } else {
          setDeliveries(prev => (Array.isArray(prev) ? prev : []).filter(d => d.status !== 'concluido'));
        }
        playSuccess();
        addToast('Quadro limpo com sucesso!', 'success');
      }
    });
  }, [activeTab, showConfirm, playSuccess, addToast]);

  // ---------------- FILTERED DATA WITH RBAC ----------------
  const matchesDeliveryFilters = useCallback((item) => {
    if (!item) return false;

    // Se logado como motorista, exibe somente as entregas atribuídas a ele
    if (isMotorista && !isItemForMotorista(item, profile)) {
      return false;
    }

    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      const matchClient = item.cliente?.toLowerCase().includes(q);
      const matchAddress = item.endereco?.toLowerCase().includes(q);
      const matchDriver = item.motorista?.nome?.toLowerCase().includes(q);
      const matchPlate = item.placa?.toLowerCase().includes(q);
      const matchBoleto = item.boleto?.toLowerCase().includes(q);
      const matchSeller = item.vendedor?.toLowerCase().includes(q);
      if (!matchClient && !matchAddress && !matchDriver && !matchPlate && !matchBoleto && !matchSeller) {
        return false;
      }
    }

    if (selectedVehicleFilter !== 'all' && item.placa !== selectedVehicleFilter) return false;
    if (selectedDriverFilter !== 'all' && item.motorista_id !== selectedDriverFilter) return false;
    if (selectedStatusFilter !== 'all' && item.status !== selectedStatusFilter) return false;
    if (selectedDockFilter !== 'all' && item.local_carregamento !== selectedDockFilter) return false;

    return true;
  }, [isMotorista, profile, searchTerm, selectedVehicleFilter, selectedDriverFilter, selectedStatusFilter, selectedDockFilter]);

  const matchesCollectionFilters = useCallback((item) => {
    if (!item) return false;

    // Se logado como motorista, exibe somente as coletas atribuídas a ele
    if (isMotorista && !isItemForMotorista(item, profile)) {
      return false;
    }

    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      const matchSupplier = item.fornecedor?.toLowerCase().includes(q);
      const matchResp = item.responsavel?.toLowerCase().includes(q);
      const matchDriver = item.motorista?.nome?.toLowerCase().includes(q);
      const matchPlate = item.placa?.toLowerCase().includes(q);
      if (!matchSupplier && !matchResp && !matchDriver && !matchPlate) {
        return false;
      }
    }

    if (selectedVehicleFilter !== 'all' && item.placa !== selectedVehicleFilter) return false;
    if (selectedDriverFilter !== 'all' && item.motorista_id !== selectedDriverFilter) return false;
    if (selectedStatusFilter !== 'all' && item.status !== selectedStatusFilter) return false;

    return true;
  }, [isMotorista, profile, searchTerm, selectedVehicleFilter, selectedDriverFilter, selectedStatusFilter]);

  const filteredDeliveries = (Array.isArray(deliveries) ? deliveries : []).filter(matchesDeliveryFilters);
  const filteredCollections = (Array.isArray(collections) ? collections : []).filter(matchesCollectionFilters);
  const filteredHistoricalDeliveries = (Array.isArray(historicalDeliveries) ? historicalDeliveries : []).filter(matchesDeliveryFilters);
  const filteredHistoricalCollections = (Array.isArray(historicalCollections) ? historicalCollections : []).filter(matchesCollectionFilters);

  return (
    <LogisticsContext.Provider
      value={{
        deliveries,
        collections,
        filteredDeliveries,
        filteredCollections,
        historicalDeliveries,
        historicalCollections,
        filteredHistoricalDeliveries,
        filteredHistoricalCollections,
        historicalLoading,
        historicalLoaded,
        historicalError,
        ensureHistoricalArchiveLoaded,
        drivers,
        vehicles,
        materials,
        sellers,
        profiles,
        loading,
        activeTab,
        setActiveTab,
        searchTerm,
        setSearchTerm,
        selectedVehicleFilter,
        setSelectedVehicleFilter,
        selectedDriverFilter,
        setSelectedDriverFilter,
        selectedStatusFilter,
        setSelectedStatusFilter,
        selectedDockFilter,
        setSelectedDockFilter,

        // Modal states
        deliveryModalOpen,
        setDeliveryModalOpen,
        selectedDelivery,
        setSelectedDelivery,
        collectionModalOpen,
        setCollectionModalOpen,
        selectedCollection,
        setSelectedCollection,
        romaneioModalOpen,
        setRomaneioModalOpen,
        selectedRomaneioDelivery,
        setSelectedRomaneioDelivery,
        openRomaneio,

        // Push Notifications, Dialogs & Toasts
        pushNotification,
        clearPushNotification,
        notificationService,
        addressHistory,
        saveAddressToHistory,
        toasts,
        addToast,
        removeToast,
        confirmDialog,
        showConfirm,
        closeConfirm,
        alertDialog,
        showAlert,
        closeAlert,

        // Actions
        loadData,
        clearBoard,
        createDelivery,
        updateDelivery,
        deleteDelivery,
        moveDeliveryColumn,
        startDeliveryAction,
        concludeDeliveryAction,
        createCollection,
        updateCollection,
        deleteCollection,
        moveCollectionColumn,
        concludeCollectionAction,
        toggleDeliveryUrgent,
        toggleCollectionUrgent,
      }}
    >
      {children}
    </LogisticsContext.Provider>
  );
}

export function useLogistics() {
  const context = useContext(LogisticsContext);
  if (!context) {
    throw new Error('useLogistics must be used within a LogisticsProvider');
  }
  return context;
}

export default LogisticsContext;
