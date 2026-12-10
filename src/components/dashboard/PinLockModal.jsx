import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Lock,
  Unlock,
  Search,
  MapPin,
  Crosshair,
  Satellite,
  Map as MapIcon,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Copy,
  Check,
  Navigation,
  ShieldCheck,
} from 'lucide-react';
import {
  extractCoordinates,
  extractFirstShortMapsUrl,
  isCoordInOperationalRegion,
} from '../../lib/locationUtils';
import {
  reverseGeocodeWithGoogleMaps,
  resolveShortMapsUrlClient,
} from '../../services/mapsLinkService';
import {
  LOCKED_PINS_SQL_SNIPPET,
  searchPlaceStrictRN,
} from '../../services/mapPinsService';

const MOSSORO_CENTER = { lat: -5.1882, lng: -37.3441 };

const DARK_BLUEPRINT_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#071526' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#020D1A' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7ea2c4' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#1b3b5c' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#bae6fd' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#102a46' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#184770' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#0081A7' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#020b16' }] },
];

function safeClearListeners(inst) {
  try {
    if (inst && typeof window !== 'undefined' && window.google?.maps?.event) {
      window.google.maps.event.clearInstanceListeners(inst);
    }
  } catch {
    // Ignore Google Maps teardown noise
  }
}

export default function PinLockModal({
  location,
  existingLock = null,
  cloudSyncAvailable = true,
  lockedByName = 'Gestor',
  onSaveLock,
  onRemoveLock,
  onClose,
}) {
  const initialLat = existingLock?.lat ?? location?.coords?.lat ?? MOSSORO_CENTER.lat;
  const initialLng = existingLock?.lng ?? location?.coords?.lng ?? MOSSORO_CENTER.lng;

  const [latInput, setLatInput] = useState(Number(initialLat).toFixed(6));
  const [lngInput, setLngInput] = useState(Number(initialLng).toFixed(6));
  const [detectedAddress, setDetectedAddress] = useState(
    existingLock?.formattedAddress || location?.sampleAddress || ''
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [mapLayer, setMapLayer] = useState('hybrid'); // 'hybrid' (Satélite) | 'roadmap' (Blueprint)
  const [isSearching, setIsSearching] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [searchFeedback, setSearchFeedback] = useState('');
  const [copiedSql, setCopiedSql] = useState(false);
  const [showSqlHelp, setShowSqlHelp] = useState(false);

  const mapContainerRef = useRef(null);
  const searchInputRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const autocompleteRef = useRef(null);
  const mountedRef = useRef(true);
  const reverseSeqRef = useRef(0);

  const parsedLat = Number.parseFloat(String(latInput).replace(',', '.'));
  const parsedLng = Number.parseFloat(String(lngInput).replace(',', '.'));
  const hasValidCoords =
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLng) &&
    Math.abs(parsedLat) <= 90 &&
    Math.abs(parsedLng) <= 180;
  const isInRegion = hasValidCoords && isCoordInOperationalRegion({ lat: parsedLat, lng: parsedLng });

  const updateReverseAddress = useCallback(async (lat, lng) => {
    const seq = ++reverseSeqRef.current;
    const rev = await reverseGeocodeWithGoogleMaps(lat, lng, 3000);
    if (!mountedRef.current || seq !== reverseSeqRef.current) return;
    if (rev?.formattedAddress) {
      setDetectedAddress(rev.formattedAddress);
    }
  }, []);

  const movePinTo = useCallback(
    (lat, lng, { zoom = 17, reverse = true, addressText = null } = {}) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      setLatInput(Number(lat).toFixed(6));
      setLngInput(Number(lng).toFixed(6));
      if (addressText) setDetectedAddress(addressText);
      const pos = { lat: Number(lat), lng: Number(lng) };
      if (markerRef.current) markerRef.current.setPosition(pos);
      if (mapRef.current) {
        mapRef.current.panTo(pos);
        if (zoom && (mapRef.current.getZoom() || 11) < zoom) {
          mapRef.current.setZoom(zoom);
        }
      }
      if (reverse) {
        updateReverseAddress(pos.lat, pos.lng);
      }
    },
    [updateReverseAddress]
  );

  // Close on Escape
  useEffect(() => {
    mountedRef.current = true;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  // Initialize interactive Google Map + draggable marker + Places Autocomplete
  useEffect(() => {
    if (!location) return undefined;
    const startPos = { lat: Number(initialLat), lng: Number(initialLng) };
    let cancelled = false;

    const timer = setTimeout(() => {
      if (cancelled || !mapContainerRef.current) return;
      if (typeof window === 'undefined' || !window.google?.maps?.Map) return;

      const map = new window.google.maps.Map(mapContainerRef.current, {
        center: startPos,
        zoom: existingLock || location?.coords ? 16 : 12,
        mapTypeId: mapLayer === 'hybrid' ? 'hybrid' : 'roadmap',
        styles: mapLayer === 'roadmap' ? DARK_BLUEPRINT_STYLE : undefined,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        zoomControl: true,
        gestureHandling: 'greedy',
      });
      mapRef.current = map;

      const marker = new window.google.maps.Marker({
        map,
        position: startPos,
        draggable: true,
        title: `Arraste para a posição exata de ${location.label}`,
      });
      markerRef.current = marker;

      map.addListener('click', (e) => {
        if (!e?.latLng) return;
        movePinTo(e.latLng.lat(), e.latLng.lng(), { zoom: null, reverse: true });
      });

      marker.addListener('dragend', (e) => {
        if (!e?.latLng) return;
        movePinTo(e.latLng.lat(), e.latLng.lng(), { zoom: null, reverse: true });
      });

      if (searchInputRef.current && window.google.maps.places?.Autocomplete) {
        const ac = new window.google.maps.places.Autocomplete(searchInputRef.current, {
          componentRestrictions: { country: 'br' },
          fields: ['geometry', 'formatted_address', 'name'],
        });
        const rnBounds = new window.google.maps.LatLngBounds(
          { lat: -6.5, lng: -39.0 },
          { lat: -4.2, lng: -36.0 }
        );
        ac.setBounds(rnBounds);
        autocompleteRef.current = ac;

        ac.addListener('place_changed', () => {
          const place = ac.getPlace();
          const loc = place?.geometry?.location;
          if (!loc) return;
          const labelAddr = [place.name, place.formatted_address]
            .filter(Boolean)
            .filter((v, i, arr) => i === 0 || !String(arr[1]).includes(String(arr[0])))
            .join(' — ');
          setSearchFeedback('');
          movePinTo(loc.lat(), loc.lng(), {
            zoom: 17,
            reverse: false,
            addressText: labelAddr || place.formatted_address || place.name || '',
          });
        });
      }
    }, 50);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      safeClearListeners(autocompleteRef.current);
      safeClearListeners(markerRef.current);
      safeClearListeners(mapRef.current);
      autocompleteRef.current = null;
      markerRef.current = null;
      mapRef.current = null;
    };
    // Intentionally initialize once per open modal/location
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location?.key]);

  // Switch between Satellite (hybrid) and Blueprint (roadmap) dynamically
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setMapTypeId(mapLayer === 'hybrid' ? 'hybrid' : 'roadmap');
    map.setOptions({ styles: mapLayer === 'roadmap' ? DARK_BLUEPRINT_STYLE : null });
  }, [mapLayer]);

  const handleSmartSearch = async (e) => {
    e?.preventDefault?.();
    const raw = searchQuery.trim();
    if (!raw) return;

    setIsSearching(true);
    setSearchFeedback('');

    try {
      // 1. Direct coordinates or full Google Maps URL
      const directCoords = extractCoordinates(raw);
      if (directCoords) {
        movePinTo(directCoords.lat, directCoords.lng, { zoom: 17, reverse: true });
        setSearchFeedback('Coordenadas extraídas com sucesso. Ajuste o pino se necessário.');
        return;
      }

      // 2. Shortened Google Maps URL (maps.app.goo.gl)
      const shortUrl = extractFirstShortMapsUrl(raw);
      if (shortUrl) {
        const resolved = await resolveShortMapsUrlClient(shortUrl);
        if (resolved?.ok && typeof resolved.lat === 'number' && typeof resolved.lng === 'number') {
          movePinTo(resolved.lat, resolved.lng, {
            zoom: 17,
            reverse: !resolved.formattedAddress,
            addressText: resolved.formattedAddress || '',
          });
          setSearchFeedback('Link curto expandido para a coordenada exata.');
          return;
        }
        setSearchFeedback('Não foi possível expandir este link curto. Tente colar o link completo ou buscar pelo nome.');
        return;
      }

      // 3. Google Places API (New) strict RN/CE search
      const found = await searchPlaceStrictRN(raw);
      if (found) {
        const addrLabel = [found.placeName, found.formattedAddress]
          .filter(Boolean)
          .filter((v, i, arr) => i === 0 || !String(arr[1] || '').includes(String(arr[0] || '')))
          .join(' — ');
        movePinTo(found.lat, found.lng, {
          zoom: 17,
          reverse: false,
          addressText: addrLabel || found.formattedAddress || raw,
        });
        setSearchFeedback(
          found.source === 'google_places_new'
            ? `Encontrado via Google Places (RN/CE): ${found.placeName || found.formattedAddress}`
            : `Localizado via Geocoding estrito (RN/CE).`
        );
      } else {
        setSearchFeedback(
          'Nenhum resultado exato encontrado na região RN/CE. Clique diretamente no mapa satélite ou cole um link do Google Maps.'
        );
      }
    } finally {
      if (mountedRef.current) setIsSearching(false);
    }
  };

  const handleUseBrowserGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setSearchFeedback('GPS do navegador indisponível neste dispositivo.');
      return;
    }
    setIsSearching(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current) return;
        setIsSearching(false);
        movePinTo(pos.coords.latitude, pos.coords.longitude, { zoom: 17, reverse: true });
        setSearchFeedback('Posição GPS atual capturada.');
      },
      () => {
        if (!mountedRef.current) return;
        setIsSearching(false);
        setSearchFeedback('Permissão de GPS negada ou indisponível.');
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const handleApplyManualCoords = () => {
    if (!hasValidCoords) {
      setSearchFeedback('Informe latitude e longitude numéricas válidas (ex: -5.240674, -37.332147).');
      return;
    }
    setSearchFeedback('');
    movePinTo(parsedLat, parsedLng, { zoom: 17, reverse: true });
  };

  const handleConfirmLock = async () => {
    if (!hasValidCoords || !location) return;
    setIsSaving(true);
    try {
      await onSaveLock?.({
        locationKey: location.key,
        label: location.label,
        lat: parsedLat,
        lng: parsedLng,
        formattedAddress: detectedAddress || location.label,
        lockedBy: lockedByName,
      });
      onClose?.();
    } finally {
      if (mountedRef.current) setIsSaving(false);
    }
  };

  const handleRemoveLock = async () => {
    if (!location) return;
    setIsRemoving(true);
    try {
      await onRemoveLock?.(location.key);
      onClose?.();
    } finally {
      if (mountedRef.current) setIsRemoving(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard?.writeText(LOCKED_PINS_SQL_SNIPPET);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (!location) return null;

  const rawSamples = Array.isArray(location.rawSamples) && location.rawSamples.length > 0
    ? location.rawSamples.slice(0, 4)
    : location.sampleAddress
      ? [location.sampleAddress]
      : [];

  const modalNode = (
    <div
      id="pin-lock-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-lock-modal-title"
      className="fixed inset-0 z-[150] bg-[#010913]/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="w-full max-w-4xl max-h-[94vh] bg-[#041224] border border-[#0081A7]/60 rounded-[4px] shadow-2xl flex flex-col overflow-hidden min-w-0">
        {/* Header */}
        <header className="px-4 py-3 bg-[#07182c] border-b border-white/10 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                <ShieldCheck size={11} />
                <span>Trava de Localização Exata</span>
              </span>
              {existingLock ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  <Lock size={10} />
                  <span>Pin Travado por {existingLock.lockedBy || 'Gestor'}</span>
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded-[4px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  {location.resolutionType || 'Aguardando confirmação'}
                </span>
              )}
            </div>
            <h2
              id="pin-lock-modal-title"
              className="mt-1 text-sm sm:text-base font-extrabold text-white truncate"
              title={location.label}
            >
              {location.label}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[4px] bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
            aria-label="Fechar modal de trava de pin"
          >
            <X size={16} />
          </button>
        </header>

        {/* Body */}
        <div className="p-3.5 sm:p-4 overflow-y-auto flex-1 flex flex-col gap-3 min-w-0">
          {/* Smart Search & Map Controls */}
          <form onSubmit={handleSmartSearch} className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                ref={searchInputRef}
                id="pin-lock-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar empresa, endereço RN/CE, colar link Google Maps ou lat, lng..."
                className="w-full pl-8 pr-3 py-2 rounded-[4px] bg-[#020D1A] border border-white/15 focus:border-[#00D4FF] focus:outline-none text-xs text-white placeholder:text-slate-500"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="submit"
                disabled={isSearching || !searchQuery.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[4px] bg-[#0081A7] hover:bg-[#0099c4] disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
              >
                {isSearching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                <span>Localizar</span>
              </button>

              <button
                type="button"
                onClick={handleUseBrowserGps}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-[4px] bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                title="Usar GPS do aparelho atual"
              >
                <Navigation size={13} className="text-[#00D4FF]" />
                <span className="hidden md:inline">Meu GPS</span>
              </button>

              <div className="inline-flex rounded-[4px] bg-[#020D1A] border border-white/15 p-0.5">
                <button
                  type="button"
                  onClick={() => setMapLayer('hybrid')}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-[3px] text-[11px] font-bold transition-colors cursor-pointer ${
                    mapLayer === 'hybrid' ? 'bg-[#0081A7] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                  title="Visualizar foto de satélite para confirmar prédio/galpão exato"
                >
                  <Satellite size={12} />
                  <span>Satélite</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMapLayer('roadmap')}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-[3px] text-[11px] font-bold transition-colors cursor-pointer ${
                    mapLayer === 'roadmap' ? 'bg-[#0081A7] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                  title="Visualizar mapa blueprint de ruas"
                >
                  <MapIcon size={12} />
                  <span>Mapa</span>
                </button>
              </div>
            </div>
          </form>

          {searchFeedback && (
            <div className="px-3 py-1.5 rounded-[4px] bg-[#0081A7]/15 border border-[#0081A7]/40 text-[11px] text-[#bae6fd] flex items-center gap-2">
              <Crosshair size={13} className="shrink-0 text-[#00D4FF]" />
              <span>{searchFeedback}</span>
            </div>
          )}

          {/* Interactive Draggable Pin Map */}
          <div className="relative w-full h-[280px] sm:h-[330px] rounded-[4px] overflow-hidden border border-white/15 bg-[#020D1A]">
            <div ref={mapContainerRef} className="w-full h-full" />
            <div className="absolute top-2 left-2 bg-[#020D1A]/90 border border-white/15 rounded-[4px] px-2.5 py-1 text-[10px] font-semibold text-slate-200 pointer-events-none">
              Clique no galpão/local exato ou arraste o marcador vermelho para ajustar
            </div>
          </div>

          {/* Coordinates Telemetry & Manual Fine Tuning */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-[#020D1A]/90 border border-white/10 rounded-[4px] p-3">
            <div className="sm:col-span-3">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Latitude Exata
              </label>
              <input
                id="pin-lock-lat-input"
                type="text"
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                onBlur={handleApplyManualCoords}
                className="w-full px-2.5 py-1.5 rounded-[4px] bg-[#07182c] border border-white/15 focus:border-[#00D4FF] focus:outline-none text-xs font-data-mono tabular-nums text-white"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Longitude Exata
              </label>
              <input
                id="pin-lock-lng-input"
                type="text"
                value={lngInput}
                onChange={(e) => setLngInput(e.target.value)}
                onBlur={handleApplyManualCoords}
                className="w-full px-2.5 py-1.5 rounded-[4px] bg-[#07182c] border border-white/15 focus:border-[#00D4FF] focus:outline-none text-xs font-data-mono tabular-nums text-white"
              />
            </div>

            <div className="sm:col-span-6">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Endereço / Referência Verificada
              </label>
              <input
                id="pin-lock-address-input"
                type="text"
                value={detectedAddress}
                onChange={(e) => setDetectedAddress(e.target.value)}
                placeholder="Endereço confirmado para este ponto"
                className="w-full px-2.5 py-1.5 rounded-[4px] bg-[#07182c] border border-white/15 focus:border-[#00D4FF] focus:outline-none text-xs text-white placeholder:text-slate-500"
              />
            </div>

            {hasValidCoords && !isInRegion && (
              <div className="sm:col-span-12 flex items-center gap-2 px-2.5 py-1.5 rounded-[4px] bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-200">
                <AlertTriangle size={14} className="shrink-0 text-amber-400" />
                <span>
                  Atenção: coordenada fora do corredor operacional RN/CE/PB/PE. Verifique se o pino está realmente no local correto antes de travar.
                </span>
              </div>
            )}
          </div>

          {/* Raw Delivery Address Samples for Reference */}
          {rawSamples.length > 0 && (
            <div className="bg-[#020D1A]/70 border border-white/10 rounded-[4px] px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1.5">
                <MapPin size={11} className="text-[#00D4FF]" />
                <span>Endereços registrados nas entregas deste grupo ({location.entregas || rawSamples.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {rawSamples.map((sample, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSearchQuery(sample)}
                    className="max-w-full truncate px-2 py-1 rounded-[4px] bg-white/5 hover:bg-[#0081A7]/25 border border-white/10 text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
                    title={`Clique para jogar no campo de busca: ${sample}`}
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Cloud Sync Status Banner */}
          {!cloudSyncAvailable && (
            <div className="px-3 py-2 rounded-[4px] bg-slate-900/90 border border-white/10 text-[11px] text-slate-300 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Trava ativa imediatamente neste navegador. Para sincronizar entre todos os computadores/gestores no Supabase, execute o SQL da tabela <code className="text-[#00D4FF]">locais_mapa_travados</code> uma única vez.
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSqlHelp((v) => !v)}
                    className="px-2 py-1 rounded-[4px] bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-slate-200 cursor-pointer"
                  >
                    {showSqlHelp ? 'Ocultar SQL' : 'Ver SQL'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopySql}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] bg-[#0081A7]/25 hover:bg-[#0081A7]/40 border border-[#00D4FF]/40 text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] cursor-pointer"
                  >
                    {copiedSql ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedSql ? 'Copiado!' : 'Copiar SQL'}</span>
                  </button>
                </div>
              </div>
              {showSqlHelp && (
                <pre className="p-2 rounded-[4px] bg-[#020D1A] border border-white/10 text-[10px] text-emerald-300 font-data-mono overflow-x-auto whitespace-pre-wrap">
                  {LOCKED_PINS_SQL_SNIPPET}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <footer className="px-4 py-3 bg-[#07182c] border-t border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            {cloudSyncAvailable ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                <CheckCircle2 size={13} />
                <span>Sincronização global Supabase ativa</span>
              </span>
            ) : (
              <span>Trava local imediata ativa</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {existingLock && (
              <button
                id="btn-remove-pin-lock"
                type="button"
                disabled={isRemoving || isSaving}
                onClick={handleRemoveLock}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[4px] bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50"
              >
                {isRemoving ? <Loader2 size={13} className="animate-spin" /> : <Unlock size={13} />}
                <span>Remover Trava</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-[4px] bg-white/5 hover:bg-white/10 border border-white/15 text-slate-300 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
            >
              Cancelar
            </button>

            <button
              id="btn-confirm-pin-lock"
              type="button"
              disabled={!hasValidCoords || isSaving || isRemoving}
              onClick={handleConfirmLock}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[4px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer shadow-lg shadow-emerald-950/50"
            >
              {isSaving ? <Loader2 size={13} className="animate-spin" /> : <Lock size={13} />}
              <span>Confirmar e Travar Pin</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
