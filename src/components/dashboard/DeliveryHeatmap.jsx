import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  MapPin,
  Navigation,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Crosshair,
  Layers,
  Lock,
  Unlock,
  BarChart3,
  ShieldCheck,
  Satellite,
  Map as MapIcon,
} from 'lucide-react';
import AuthContext from '../../contexts/AuthContext';
import {
  isCoordInOperationalRegion,
  loadGeocodeCache,
  saveGeocodeCache,
} from '../../lib/locationUtils';
import { formatCurrencyBRL } from '../../lib/reportAnalytics';
import {
  fetchLockedMapPins,
  loadLockedMapPinsLocal,
  removeLockedMapPin,
  saveLockedMapPin,
  searchPlaceStrictRN,
} from '../../services/mapPinsService';
import CompanyDeliveriesModal from './CompanyDeliveriesModal';
import PinLockModal from './PinLockModal';

const MOSSORO_CENTER = { lat: -5.1882, lng: -37.3441 };

const DARK_BLUEPRINT_MAP_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#071526' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#020D1A' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7ea2c4' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#1b3b5c' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#bae6fd' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#102a46' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#184770' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#0081A7' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#020b16' }] },
];

export default function DeliveryHeatmap({
  locationsRanking = [],
  mapStats = null,
  heightClass = 'h-[320px] sm:h-[360px]',
  maxLocationsList = 10,
  isResolvingShortLinks = false,
  onInspectLocation = null,
  custoKm = 5.24,
  formattedPeriod = '',
}) {
  const auth = useContext(AuthContext) || {};
  const lockedByName = auth?.profile?.nome || auth?.user?.email || 'Gestor';

  const heatmapBlockRef = useRef(null);
  const mapContainerRef = useRef(null);
  const googleMapRef = useRef(null);
  const overlaysRef = useRef([]);
  const infoWindowRef = useRef(null);
  const attemptedGeocodeKeysRef = useRef(new Set());
  const geocodeInFlightRef = useRef(false);
  const selectedLocKeyRef = useRef(null);
  const prevSelectedLocKeyRef = useRef(null);
  const lastFocusedPopupSigRef = useRef('');
  const hasInitialFitRef = useRef(false);
  const mappablePointsRef = useRef([]);

  const [geocodeCache, setGeocodeCache] = useState(() => loadGeocodeCache());
  const [lockedPins, setLockedPins] = useState(() => loadLockedMapPinsLocal());
  const [cloudSyncAvailable, setCloudSyncAvailable] = useState(true);
  const [selectedLocKey, setSelectedLocKey] = useState(null);
  const [internalInspectedLoc, setInternalInspectedLoc] = useState(null);
  const [pinLockTargetKey, setPinLockTargetKey] = useState(null);
  const [mapLayer, setMapLayer] = useState('blueprint'); // 'blueprint' | 'satellite'
  const [listFilter, setListFilter] = useState('all'); // 'all' | 'locked' | 'review'
  const [googleMapsReady, setGoogleMapsReady] = useState(
    () => typeof window !== 'undefined' && Boolean(window.google?.maps?.Map)
  );
  const [geocodingPending, setGeocodingPending] = useState(false);

  // Sync locked pins once on mount (60s TTL cache inside mapPinsService -> minimal egress)
  useEffect(() => {
    let active = true;
    fetchLockedMapPins().then(({ pins, cloudSync }) => {
      if (!active) return;
      if (pins) setLockedPins(pins);
      setCloudSyncAvailable(Boolean(cloudSync));
    });
    return () => {
      active = false;
    };
  }, []);

  // Watch briefly for async Google Maps script load
  useEffect(() => {
    if (googleMapsReady) return undefined;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (typeof window !== 'undefined' && window.google?.maps?.Map) {
        setGoogleMapsReady(true);
        clearInterval(timer);
      } else if (attempts >= 12) {
        clearInterval(timer);
      }
    }, 350);
    return () => clearInterval(timer);
  }, [googleMapsReady]);

  // Resolve coordinates with strict precedence:
  // 1. Permanent Locked Pin > 2. Valid In-Region Explicit GPS > 3. Verified RN/CE Preset > 4. Strict Places/Geocoder Cache
  const resolvedLocations = useMemo(() => {
    return (locationsRanking || []).map((loc, idx) => {
      const lockEntry = lockedPins?.[loc.key] || null;
      const isPinLocked = Boolean(
        lockEntry &&
          typeof lockEntry.lat === 'number' &&
          typeof lockEntry.lng === 'number' &&
          Number.isFinite(lockEntry.lat) &&
          Number.isFinite(lockEntry.lng)
      );

      const validExplicit =
        loc.explicitCoords && isCoordInOperationalRegion(loc.explicitCoords)
          ? loc.explicitCoords
          : null;

      const cached = geocodeCache?.[loc.key];
      const validCached =
        cached && isCoordInOperationalRegion(cached)
          ? { lat: cached.lat, lng: cached.lng }
          : null;

      const coords = isPinLocked
        ? { lat: lockEntry.lat, lng: lockEntry.lng }
        : validExplicit || loc.presetCoords || validCached || null;

      const isGenericBucket = loc.isEmpty || loc.key === 'link-maps-curto' || loc.key === 'sem-endereco';
      const canLockPin = !isGenericBucket;

      const resolutionType = isPinLocked
        ? 'Pin Travado (Exato)'
        : validExplicit
          ? 'GPS Exato'
          : loc.presetCoords
            ? loc.hasInvalidCoords
              ? 'Polo Verificado (GPS inválido bloqueado)'
              : loc.presetVerified
                ? 'Polo Verificado RN'
                : 'Polo Aproximado'
            : validCached
              ? cached.source === 'google_places_new'
                ? 'Google Places (RN)'
                : 'Geocodificado (RN)'
              : loc.isShortUrl
                ? 'Link curto maps.app.goo.gl'
                : loc.isEmpty
                  ? 'Sem endereço'
                  : 'Pendente de revisão';

      const needsReview =
        canLockPin &&
        !isPinLocked &&
        (!coords || Boolean(loc.hasInvalidCoords) || (Boolean(loc.presetCoords) && !loc.presetVerified));

      return {
        ...loc,
        rank: idx + 1,
        coords,
        isPinLocked,
        canLockPin,
        lockEntry,
        needsReview,
        resolutionType,
      };
    });
  }, [locationsRanking, geocodeCache, lockedPins]);

  const mappablePoints = useMemo(
    () =>
      resolvedLocations.filter(
        (l) => l.coords && typeof l.coords.lat === 'number' && typeof l.coords.lng === 'number'
      ),
    [resolvedLocations]
  );

  mappablePointsRef.current = mappablePoints;

  const pointsSignature = useMemo(
    () =>
      mappablePoints
        .map(
          (p) =>
            `${p.key}:${p.coords.lat.toFixed(5)},${p.coords.lng.toFixed(5)}:${p.entregas}:${p.isPinLocked ? 1 : 0}`
        )
        .join('|'),
    [mappablePoints]
  );

  const fitMapToOverview = useCallback(() => {
    const map = googleMapRef.current;
    if (!map || typeof window === 'undefined' || !window.google?.maps) return;
    const pts = mappablePointsRef.current || [];
    if (pts.length === 0) {
      map.setCenter(MOSSORO_CENTER);
      map.setZoom(11);
      return;
    }
    if (pts.length === 1) {
      map.setCenter(pts[0].coords);
      map.setZoom(13);
      return;
    }
    const bounds = new window.google.maps.LatLngBounds();
    pts.forEach((loc) => bounds.extend({ lat: loc.coords.lat, lng: loc.coords.lng }));
    map.fitBounds(bounds, { top: 36, right: 36, bottom: 36, left: 36 });
  }, []);

  const coverageStats = useMemo(() => {
    const mappedDeliveries = mappablePoints.reduce((sum, l) => sum + (l.entregas || 0), 0);
    const lockedHubsCount = resolvedLocations.filter((l) => l.isPinLocked).length;
    const reviewHubsCount = resolvedLocations.filter((l) => l.needsReview).length;
    const shortUrlDeliveries =
      mapStats?.shortUrlCount ??
      resolvedLocations.filter((l) => l.isShortUrl).reduce((sum, l) => sum + (l.entregas || 0), 0);
    const totalEntregas =
      mapStats?.totalEntregas ??
      resolvedLocations.reduce((sum, l) => sum + (l.entregas || 0), 0);
    return {
      mappedHubs: mappablePoints.length,
      mappedDeliveries,
      lockedHubsCount,
      reviewHubsCount,
      shortUrlDeliveries,
      totalEntregas,
      coveragePct: totalEntregas > 0 ? (mappedDeliveries / totalEntregas) * 100 : 0,
    };
  }, [mappablePoints, resolvedLocations, mapStats]);

  // Background throttled strict RN/CE Places + Geocoding queue (single non-flickering pass)
  useEffect(() => {
    if (!googleMapsReady || typeof window === 'undefined' || geocodeInFlightRef.current) {
      return undefined;
    }

    const candidates = resolvedLocations
      .filter(
        (loc) =>
          !loc.isPinLocked &&
          !loc.coords &&
          !loc.isShortUrl &&
          !loc.isEmpty &&
          loc.geocodeQuery &&
          !attemptedGeocodeKeysRef.current.has(loc.key)
      )
      .slice(0, 18);

    if (candidates.length === 0) return undefined;

    let cancelled = false;
    geocodeInFlightRef.current = true;
    candidates.forEach((c) => attemptedGeocodeKeysRef.current.add(c.key));

    async function runGeocodeQueue() {
      setGeocodingPending(true);
      const nextCache = { ...loadGeocodeCache() };
      let updated = false;

      for (const candidate of candidates) {
        if (cancelled) break;
        if (nextCache[candidate.key]) continue;

        try {
          const result = await searchPlaceStrictRN(candidate.geocodeQuery, { timeoutMs: 3000 });
          if (result && isCoordInOperationalRegion(result)) {
            nextCache[candidate.key] = {
              lat: result.lat,
              lng: result.lng,
              formattedAddress: result.formattedAddress || '',
              placeName: result.placeName || '',
              source: result.source || 'google_places_new',
              precision: result.precision || 'AREA',
            };
            updated = true;
          }
        } catch {
          // Ignore single geocode failure
        }

        await new Promise((r) => setTimeout(r, 150));
      }

      geocodeInFlightRef.current = false;
      if (!cancelled) {
        if (updated) {
          saveGeocodeCache(nextCache);
          setGeocodeCache(nextCache);
        }
        setGeocodingPending(false);
      }
    }

    runGeocodeQueue();
    return () => {
      cancelled = true;
      geocodeInFlightRef.current = false;
    };
  }, [googleMapsReady, resolvedLocations]);

  // Sync map layer toggle (Blueprint vs Satellite Hybrid)
  useEffect(() => {
    const map = googleMapRef.current;
    if (!map) return;
    if (mapLayer === 'satellite') {
      map.setMapTypeId('hybrid');
      map.setOptions({ styles: null });
    } else {
      map.setMapTypeId('roadmap');
      map.setOptions({ styles: DARK_BLUEPRINT_MAP_STYLE });
    }
  }, [mapLayer, googleMapsReady]);

  // 1. Create / update overlays ONLY when map becomes ready or actual point geometry/counts/locks change
  // NEVER reset/fitBounds while the user is locked on a selected location!
  useEffect(() => {
    if (!googleMapsReady || !mapContainerRef.current || typeof window === 'undefined' || !window.google?.maps) {
      return undefined;
    }

    if (!googleMapRef.current) {
      const map = new window.google.maps.Map(mapContainerRef.current, {
        center: MOSSORO_CENTER,
        zoom: 11,
        mapTypeId: mapLayer === 'satellite' ? 'hybrid' : 'roadmap',
        styles: mapLayer === 'satellite' ? undefined : DARK_BLUEPRINT_MAP_STYLE,
        disableDefaultUI: false,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        zoomControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false,
        backgroundColor: '#020D1A',
      });
      googleMapRef.current = map;

      const infoWin = new window.google.maps.InfoWindow({ disableAutoPan: true });
      infoWindowRef.current = infoWin;

      const spriteCache =
        typeof window !== 'undefined'
          ? (window.__jpMapSpriteCache = window.__jpMapSpriteCache || new Map())
          : new Map();

      const getMarkerSprite = (count, isHotspot, isSelected, baseScale, isPinLocked = false) => {
        const radius = isSelected ? Math.max(Math.round(baseScale) + 1, 15) : Math.max(Math.round(baseScale), 11);
        const fill = isSelected
          ? '#00D4FF'
          : isHotspot
            ? '#F07127'
            : isPinLocked
              ? '#059669'
              : '#0081A7';
        const strokeColor = isPinLocked && !isSelected ? '#6EE7B7' : '#ffffff';
        const strokeWidth = isSelected ? 2.5 : isPinLocked ? 2.2 : 1.5;
        const cacheKey = `pin2|${count}|${fill}|${strokeColor}|${radius}|${strokeWidth}`;
        const pad = 2;
        const diameter = (radius + pad) * 2;

        let url = spriteCache.get(cacheKey);
        if (!url) {
          if (spriteCache.size > 600) spriteCache.clear();
          const dpr = 2;
          const offscreen =
            window.__jpSpriteCanvas || (window.__jpSpriteCanvas = document.createElement('canvas'));
          offscreen.width = diameter * dpr;
          offscreen.height = diameter * dpr;
          const ctx = offscreen.getContext('2d');
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, diameter, diameter);
            const cx = diameter / 2;
            const cy = diameter / 2;

            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fillStyle = fill;
            ctx.globalAlpha = 0.96;
            ctx.fill();

            ctx.globalAlpha = 1;
            ctx.lineWidth = strokeWidth;
            ctx.strokeStyle = strokeColor;
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.font = `700 ${isSelected ? 11 : 10.5}px "IBM Plex Sans", system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(count), cx, cy + 0.5);

            url = offscreen.toDataURL('image/png');
            spriteCache.set(cacheKey, url);
          }
        }

        if (!url) return undefined;
        return {
          url,
          scaledSize: new window.google.maps.Size(diameter, diameter),
          anchor: new window.google.maps.Point(diameter / 2, diameter / 2),
        };
      };

      const jpState = {
        overlayByKey: new Map(),
        markerPool: new Map(),
        getMarkerSprite,
        noopCircle: { setMap() {}, setOptions() {} },
        setSelectedLocKeyRef: { current: setSelectedLocKey },
      };
      map.__jpState = jpState;

      infoWin.addListener('closeclick', () => {
        jpState.setSelectedLocKeyRef.current?.(null);
      });
    }

    const map = googleMapRef.current;
    const points = mappablePointsRef.current || [];
    const lockedKey = selectedLocKeyRef.current;

    if (!lockedKey && infoWindowRef.current) {
      infoWindowRef.current.close();
    }
    overlaysRef.current = [];

    if (points.length === 0) {
      map.__jpState?.overlayByKey?.clear();
      map.__jpState?.markerPool?.forEach((m) => {
        if (m.getMap()) m.setMap(null);
      });
      if (!lockedKey) {
        map.setCenter(MOSSORO_CENTER);
        map.setZoom(11);
      }
      return undefined;
    }

    const jp = map.__jpState;
    if (jp) {
      jp.setSelectedLocKeyRef.current = setSelectedLocKey;
    }

    const NOOP_CIRCLE = jp?.noopCircle || { setMap() {}, setOptions() {} };
    const maxEntregas = Math.max(...points.map((p) => p.entregas), 1);

    jp?.overlayByKey?.clear();

    const seenKeys = new Set();

    points.forEach((loc, idx) => {
      const position = { lat: loc.coords.lat, lng: loc.coords.lng };
      const isSelected = Boolean(lockedKey && lockedKey === loc.key);

      const isHotspot = idx < 3;
      const ratio = loc.entregas / maxEntregas;
      const baseFill = isHotspot ? '#F07127' : loc.isPinLocked ? '#059669' : '#0081A7';
      const baseStroke = isHotspot ? '#fdba74' : '#38bdf8';
      const baseScale = 10 + ratio * 7;
      const baseFillOpacity = 0.16 + ratio * 0.24;
      const baseZIndex = Math.max(1, 500 - idx);
      const zIndex = isSelected ? 999 : baseZIndex;
      const roundedScale = Math.round(baseScale);
      const lockBit = loc.isPinLocked ? 1 : 0;
      const iconSig = `${loc.entregas}|${isHotspot ? 1 : 0}|${isSelected ? 1 : 0}|${roundedScale}|${lockBit}`;
      const normalIconSig = `${loc.entregas}|${isHotspot ? 1 : 0}|0|${roundedScale}|${lockBit}`;
      const selectedIconSig = `${loc.entregas}|${isHotspot ? 1 : 0}|1|${roundedScale}|${lockBit}`;
      const desiredTitle = `${loc.label} (${loc.entregas} entregas)${loc.isPinLocked ? ' • Pin Travado' : ''}`;

      seenKeys.add(loc.key);
      let marker = jp?.markerPool?.get(loc.key);

      if (!marker) {
        marker = new window.google.maps.Marker({
          map,
          position,
          title: desiredTitle,
          icon: jp
            ? jp.getMarkerSprite(loc.entregas, isHotspot, isSelected, baseScale, loc.isPinLocked)
            : undefined,
          zIndex,
          optimized: points.length > 500,
          clickable: true,
        });
        marker.__locKey = loc.key;
        marker.__lat = position.lat;
        marker.__lng = position.lng;
        marker.__iconSig = iconSig;
        marker.__zIndex = zIndex;
        marker.__hasClickListener = true;
        marker.addListener('click', () => {
          const clickedKey = marker.__locKey;
          if (!clickedKey) return;
          selectedLocKeyRef.current = clickedKey;
          jp?.setSelectedLocKeyRef.current?.(clickedKey);
        });
        jp?.markerPool?.set(loc.key, marker);
      } else {
        marker.__locKey = loc.key;
        if (!marker.__hasClickListener) {
          marker.__hasClickListener = true;
          marker.addListener('click', () => {
            const clickedKey = marker.__locKey;
            if (!clickedKey) return;
            selectedLocKeyRef.current = clickedKey;
            jp?.setSelectedLocKeyRef.current?.(clickedKey);
          });
        }
        if (marker.__lat !== position.lat || marker.__lng !== position.lng) {
          marker.setPosition(position);
          marker.__lat = position.lat;
          marker.__lng = position.lng;
        }
        if (marker.__iconSig !== iconSig) {
          marker.setIcon(jp.getMarkerSprite(loc.entregas, isHotspot, isSelected, baseScale, loc.isPinLocked));
          marker.__iconSig = iconSig;
        }
        if (marker.__zIndex !== zIndex) {
          marker.setZIndex(zIndex);
          marker.__zIndex = zIndex;
        }
        if (marker.getTitle() !== desiredTitle) {
          marker.setTitle(desiredTitle);
        }
        if (marker.getMap() !== map) {
          marker.setMap(map);
        }
      }

      const ovItem = {
        key: loc.key,
        loc,
        idx,
        circle: NOOP_CIRCLE,
        marker,
        baseFill,
        baseStroke,
        baseScale,
        baseFillOpacity,
        isHotspot,
        isPinLocked: loc.isPinLocked,
        baseZIndex,
        normalIconSig,
        selectedIconSig,
      };
      overlaysRef.current.push(ovItem);
      jp?.overlayByKey?.set(loc.key, ovItem);
    });

    if (jp?.markerPool) {
      jp.markerPool.forEach((pooledMarker, key) => {
        if (!seenKeys.has(key) && pooledMarker.getMap()) {
          pooledMarker.setMap(null);
        }
      });
    }

    if (!lockedKey && !hasInitialFitRef.current) {
      fitMapToOverview();
      hasInitialFitRef.current = true;
    }

    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleMapsReady, pointsSignature, fitMapToOverview]);

  // Cleanup pooled Google Maps markers only when component unmounts
  useEffect(() => {
    return () => {
      const pool = googleMapRef.current?.__jpState?.markerPool;
      if (pool) {
        pool.forEach((m) => {
          try {
            window.google?.maps?.event?.clearInstanceListeners(m);
            m.setMap(null);
          } catch {
            // Ignore cleanup errors
          }
        });
        pool.clear();
      }
      if (infoWindowRef.current) {
        try {
          infoWindowRef.current.close();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  // 2. Camera lock & highlight update when clicking a location — stays locked until another click or leaving the map block
  useEffect(() => {
    const prevKey = prevSelectedLocKeyRef.current;
    const wasLocked = Boolean(prevKey);
    prevSelectedLocKeyRef.current = selectedLocKey;
    selectedLocKeyRef.current = selectedLocKey;

    if (!googleMapsReady || !googleMapRef.current) return;

    const map = googleMapRef.current;
    const jp = map.__jpState;
    if (jp) {
      jp.setSelectedLocKeyRef.current = setSelectedLocKey;
    }

    if (prevKey && prevKey !== selectedLocKey) {
      const prevOv = jp?.overlayByKey?.get(prevKey);
      if (prevOv && jp) {
        if (prevOv.marker.__iconSig !== prevOv.normalIconSig) {
          prevOv.marker.setIcon(
            jp.getMarkerSprite(prevOv.loc.entregas, prevOv.isHotspot, false, prevOv.baseScale, prevOv.isPinLocked)
          );
          prevOv.marker.__iconSig = prevOv.normalIconSig;
        }
        if (prevOv.marker.__zIndex !== prevOv.baseZIndex) {
          prevOv.marker.setZIndex(prevOv.baseZIndex);
          prevOv.marker.__zIndex = prevOv.baseZIndex;
        }
      }
    }

    const activeItem = selectedLocKey ? jp?.overlayByKey?.get(selectedLocKey) || null : null;
    if (activeItem && jp) {
      if (activeItem.marker.__iconSig !== activeItem.selectedIconSig) {
        activeItem.marker.setIcon(
          jp.getMarkerSprite(
            activeItem.loc.entregas,
            activeItem.isHotspot,
            true,
            activeItem.baseScale,
            activeItem.isPinLocked
          )
        );
        activeItem.marker.__iconSig = activeItem.selectedIconSig;
      }
      if (activeItem.marker.__zIndex !== 999) {
        activeItem.marker.setZIndex(999);
        activeItem.marker.__zIndex = 999;
      }
    }

    if (activeItem) {
      const { loc, marker } = activeItem;
      const focusSig = `${loc.key}|${loc.coords.lat.toFixed(5)},${loc.coords.lng.toFixed(5)}|${loc.isPinLocked ? 1 : 0}|${loc.entregas}`;
      if (lastFocusedPopupSigRef.current === focusSig) {
        return;
      }
      lastFocusedPopupSigRef.current = focusSig;

      if ((map.getZoom() || 10) < 13.5) {
        if (typeof map.moveCamera === 'function') {
          map.moveCamera({ center: loc.coords, zoom: 14 });
        } else {
          map.setCenter(loc.coords);
          map.setZoom(14);
        }
      } else {
        map.panTo(loc.coords);
      }
      if (infoWindowRef.current) {
        const safeKeyAttr = encodeURIComponent(String(loc.key || ''));
        const statusColor = loc.isPinLocked ? '#047857' : '#475569';
        const lockBtnLabel = loc.isPinLocked ? 'Editar Trava' : 'Travar Pin';
        infoWindowRef.current.setContent(`
          <div style="font-family: 'Hanken Grotesk', sans-serif; color: #0f172a; min-width: 230px; padding: 2px;">
            <div style="font-weight: 800; font-size: 13px; margin-bottom: 3px;">${loc.label}</div>
            <div style="font-size: 11px; color: ${statusColor}; font-weight: ${loc.isPinLocked ? '700' : '500'}; margin-bottom: 6px;">${loc.category} • ${loc.resolutionType}</div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 11px; border-top: 1px solid #e2e8f0; padding-top: 6px;">
              <div><strong>${loc.entregas}</strong> entregas (${loc.sharePct.toFixed(1)}%)</div>
              <div><strong>${loc.km.toFixed(0)}</strong> km</div>
              <div style="grid-column: span 2; color: #0369a1; font-weight: 700;">Total: ${formatCurrencyBRL(loc.valorTotal)}</div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px;">
              <button
                type="button"
                data-inspect-loc-key="${safeKeyAttr}"
                style="padding: 6px 8px; border: 0; border-radius: 4px; background: #0081A7; color: #ffffff; font-size: 10.5px; font-weight: 700; cursor: pointer; text-transform: uppercase; letter-spacing: 0.03em;"
              >
                Detalhes →
              </button>
              <button
                type="button"
                data-lock-loc-key="${safeKeyAttr}"
                style="padding: 6px 8px; border: 0; border-radius: 4px; background: ${loc.isPinLocked ? '#059669' : '#0f172a'}; color: #ffffff; font-size: 10.5px; font-weight: 700; cursor: pointer; text-transform: uppercase; letter-spacing: 0.03em;"
              >
                ${lockBtnLabel}
              </button>
            </div>
          </div>
        `);
        infoWindowRef.current.open({ map, anchor: marker, shouldFocus: false });
      }
    } else if (!selectedLocKey && wasLocked) {
      lastFocusedPopupSigRef.current = '';
      if (infoWindowRef.current) infoWindowRef.current.close();
      fitMapToOverview();
    }
  }, [selectedLocKey, googleMapsReady, fitMapToOverview, pointsSignature]);

  // 3. Auto-unlock only when user clicks/interacts outside the entire map block (ignoring open detail or pin-lock modals)
  useEffect(() => {
    if (!selectedLocKey) return undefined;

    const handlePointerDownOutside = (e) => {
      if (e.target?.closest?.('#company-deliveries-modal') || e.target?.closest?.('#pin-lock-modal')) {
        return;
      }
      const block = heatmapBlockRef.current;
      if (!block) return;
      if (!block.contains(e.target)) {
        setSelectedLocKey(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside, true);
    };
  }, [selectedLocKey]);

  const openLocationDetails = useCallback(
    (loc) => {
      if (!loc) return;
      if (typeof onInspectLocation === 'function') {
        onInspectLocation(loc);
      } else {
        setInternalInspectedLoc(loc);
      }
    },
    [onInspectLocation]
  );

  const handleSavePinLock = useCallback(async (payload) => {
    const res = await saveLockedMapPin(payload);
    if (res?.pins) {
      setLockedPins(res.pins);
    }
    setCloudSyncAvailable(Boolean(res?.cloudSynced));
    if (payload?.locationKey) {
      setSelectedLocKey(payload.locationKey);
    }
  }, []);

  const handleRemovePinLock = useCallback(async (locationKey) => {
    const res = await removeLockedMapPin(locationKey);
    if (res?.pins) {
      setLockedPins(res.pins);
    }
  }, []);

  const selectedLocation = useMemo(
    () =>
      resolvedLocations.find((l) => l.key === selectedLocKey) ||
      resolvedLocations.find((l) => l.coords && l.canLockPin) ||
      resolvedLocations[0] ||
      null,
    [resolvedLocations, selectedLocKey]
  );

  const pinLockTargetLocation = useMemo(
    () => (pinLockTargetKey ? resolvedLocations.find((l) => l.key === pinLockTargetKey) || null : null),
    [resolvedLocations, pinLockTargetKey]
  );

  const filteredLocationsList = useMemo(() => {
    if (listFilter === 'locked') {
      return resolvedLocations.filter((l) => l.isPinLocked);
    }
    if (listFilter === 'review') {
      return resolvedLocations.filter((l) => l.needsReview);
    }
    return resolvedLocations;
  }, [resolvedLocations, listFilter]);

  const isMapLocked = Boolean(selectedLocKey);

  // Blueprint SVG radar projection bounds (used when Google Maps isn't available or headless)
  const radarNodes = useMemo(() => {
    if (mappablePoints.length === 0) return [];
    const lats = mappablePoints.map((p) => p.coords.lat);
    const lngs = mappablePoints.map((p) => p.coords.lng);
    const minLat = Math.min(...lats, MOSSORO_CENTER.lat - 0.15);
    const maxLat = Math.max(...lats, MOSSORO_CENTER.lat + 0.15);
    const minLng = Math.min(...lngs, MOSSORO_CENTER.lng - 0.18);
    const maxLng = Math.max(...lngs, MOSSORO_CENTER.lng + 0.18);
    const latSpan = Math.max(maxLat - minLat, 0.08);
    const lngSpan = Math.max(maxLng - minLng, 0.08);
    const maxEntregas = Math.max(...mappablePoints.map((p) => p.entregas), 1);

    return mappablePoints.map((loc, idx) => {
      const x = 12 + ((loc.coords.lng - minLng) / lngSpan) * 76;
      const y = 86 - ((loc.coords.lat - minLat) / latSpan) * 72;
      const r = 7 + (loc.entregas / maxEntregas) * 14;
      return { ...loc, x, y, r, isHotspot: idx < 3 };
    });
  }, [mappablePoints]);

  return (
    <div
      ref={heatmapBlockRef}
      id="delivery-heatmap-block"
      className="flex flex-col gap-3 min-w-0"
      onClickCapture={(e) => {
        const inspectBtn = e.target?.closest?.('[data-inspect-loc-key]');
        if (inspectBtn) {
          e.preventDefault();
          e.stopPropagation();
          const rawKey = decodeURIComponent(inspectBtn.getAttribute('data-inspect-loc-key') || '');
          const found = resolvedLocations.find((l) => l.key === rawKey);
          if (found) openLocationDetails(found);
          return;
        }
        const lockBtn = e.target?.closest?.('[data-lock-loc-key]');
        if (lockBtn) {
          e.preventDefault();
          e.stopPropagation();
          const rawKey = decodeURIComponent(lockBtn.getAttribute('data-lock-loc-key') || '');
          if (rawKey) setPinLockTargetKey(rawKey);
        }
      }}
    >
      {/* Coverage Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] px-3 py-2 flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant truncate">
              Polos Mapeados
            </div>
            <div className="text-base font-bold font-data-mono tabular-nums text-[#00D4FF]">
              {coverageStats.mappedHubs} <span className="text-[11px] font-normal text-slate-400">locais</span>
            </div>
          </div>
          <MapPin size={16} className="text-[#00D4FF] shrink-0" />
        </div>

        <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] px-3 py-2 flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant truncate">
              Cobertura Geográfica
            </div>
            <div className="text-base font-bold font-data-mono tabular-nums text-emerald-400">
              {coverageStats.coveragePct.toFixed(0)}%{' '}
              <span className="text-[11px] font-normal text-slate-400">
                ({coverageStats.mappedDeliveries}/{coverageStats.totalEntregas})
              </span>
            </div>
          </div>
          <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
        </div>

        <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] px-3 py-2 flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant truncate">
              Pins Travados Exatos
            </div>
            <div className="text-base font-bold font-data-mono tabular-nums text-emerald-400">
              {coverageStats.lockedHubsCount}{' '}
              <span className="text-[11px] font-normal text-slate-400">
                {coverageStats.reviewHubsCount > 0 ? `• ${coverageStats.reviewHubsCount} revisar` : 'verificados'}
              </span>
            </div>
          </div>
          <ShieldCheck size={16} className="text-emerald-400 shrink-0" />
        </div>

        <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] px-3 py-2 flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant truncate">
              Maior Concentração
            </div>
            <div className="text-xs sm:text-sm font-bold text-white truncate" title={resolvedLocations[0]?.label || '-'}>
              {resolvedLocations[0] ? `${resolvedLocations[0].label}` : 'Sem dados'}
            </div>
          </div>
          <Navigation size={16} className="text-[#F07127] shrink-0" />
        </div>
      </div>

      {/* Main Map + Ranking Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-w-0">
        {/* Left: Interactive Map or Blueprint Geo Radar */}
        <div className="xl:col-span-7 flex flex-col bg-[#020D1A] border border-white/10 rounded-[4px] overflow-hidden min-w-0">
          <div className="px-3.5 py-2.5 bg-[#07182c] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Crosshair size={15} className="text-[#00D4FF] shrink-0" />
              <span className="text-xs font-bold uppercase tracking-wider text-white truncate">
                Mapa de Concentração de Entregas (Mossoró/RN & Região)
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider shrink-0">
              {googleMapsReady && (
                <div className="inline-flex items-center bg-[#020D1A] border border-white/15 rounded-[4px] p-0.5">
                  <button
                    id="btn-map-layer-blueprint"
                    type="button"
                    onClick={() => setMapLayer('blueprint')}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] transition-colors cursor-pointer ${
                      mapLayer === 'blueprint' ? 'bg-[#0081A7] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                    title="Mapa operacional Blueprint"
                  >
                    <MapIcon size={10} />
                    <span>Mapa</span>
                  </button>
                  <button
                    id="btn-map-layer-satellite"
                    type="button"
                    onClick={() => setMapLayer('satellite')}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] transition-colors cursor-pointer ${
                      mapLayer === 'satellite' ? 'bg-[#0081A7] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                    title="Satélite com ruas e empresas para conferência visual"
                  >
                    <Satellite size={10} />
                    <span>Satélite</span>
                  </button>
                </div>
              )}
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-[4px] bg-white/5 border border-white/10 text-slate-300">
                {googleMapsReady ? 'Google Places RN' : 'Radar Blueprint'}
              </span>
            </div>
          </div>

          <div className={`relative w-full ${heightClass}`}>
            {(isResolvingShortLinks || geocodingPending || isMapLocked) && (
              <div className="absolute top-2 left-2 right-12 z-10 flex flex-wrap items-center gap-1.5 pointer-events-none">
                {isMapLocked && (
                  <button
                    id="btn-unlock-map-focus"
                    type="button"
                    onClick={() => setSelectedLocKey(null)}
                    className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#020D1A]/95 hover:bg-[#0081A7] border border-[#00D4FF]/60 text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] hover:text-white shadow-lg transition-colors cursor-pointer"
                    title="Destravar zoom e voltar à visão geral de todos os polos"
                  >
                    <Unlock size={11} />
                    <span>Ver Todos / Destravar</span>
                  </button>
                )}
                {isResolvingShortLinks && (
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#020D1A]/90 border border-amber-400/40 text-[10px] font-bold uppercase tracking-wider text-amber-300 shadow">
                    Expandindo links...
                  </span>
                )}
                {geocodingPending && (
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#020D1A]/90 border border-[#0081A7]/50 text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] shadow">
                    Validando Places RN...
                  </span>
                )}
              </div>
            )}
            {googleMapsReady ? (
              <div ref={mapContainerRef} className="w-full h-full" />
            ) : (
              <div className="w-full h-full relative bg-[#020D1A] overflow-hidden flex items-center justify-center">
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="w-full h-full"
                  aria-label="Radar espacial de entregas"
                >
                  {[20, 40, 60, 80].map((v) => (
                    <g key={v}>
                      <line x1={v} y1="0" x2={v} y2="100" stroke="#0c2642" strokeWidth="0.3" />
                      <line x1="0" y1={v} x2="100" y2={v} stroke="#0c2642" strokeWidth="0.3" />
                    </g>
                  ))}
                  <circle cx="50" cy="50" r="16" fill="none" stroke="#0081A7" strokeOpacity="0.25" strokeWidth="0.35" strokeDasharray="1.5 1.5" />
                  <circle cx="50" cy="50" r="32" fill="none" stroke="#0081A7" strokeOpacity="0.18" strokeWidth="0.35" strokeDasharray="1.5 1.5" />
                  <circle cx="50" cy="50" r="46" fill="none" stroke="#0081A7" strokeOpacity="0.12" strokeWidth="0.35" />

                  {radarNodes.map((node) => {
                    const isSelected = selectedLocation?.key === node.key;
                    const color = isSelected
                      ? '#00D4FF'
                      : node.isHotspot
                        ? '#F07127'
                        : node.isPinLocked
                          ? '#059669'
                          : '#0081A7';
                    return (
                      <g
                        key={node.key}
                        className="cursor-pointer"
                        onClick={() => setSelectedLocKey(node.key)}
                      >
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={Math.max(node.r * 0.28, 2.2)}
                          fill={color}
                          stroke={node.isPinLocked ? '#6EE7B7' : '#ffffff'}
                          strokeWidth={isSelected ? '0.6' : '0.35'}
                        />
                        <text
                          x={node.x}
                          y={node.y + 0.8}
                          textAnchor="middle"
                          fontSize="2.6"
                          fontWeight="700"
                          fill="#ffffff"
                        >
                          {node.entregas}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {radarNodes.length === 0 && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
                    <Layers size={24} className="text-slate-500 mb-2" />
                    <p className="text-xs font-semibold text-slate-300">
                      Nenhuma coordenada geográfica resolvida neste recorte.
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1 max-w-sm">
                      Os registros atuais usam links curtos (maps.app.goo.gl) ou observações operacionais sem bairro identificável.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Selected Location Floating HUD */}
            {selectedLocation && (
              <div className="absolute bottom-2.5 left-2.5 right-2.5 sm:right-auto sm:max-w-md bg-[#031428]/95 border border-[#0081A7]/60 rounded-[4px] px-3 py-2 shadow-lg pointer-events-auto">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] truncate flex items-center gap-1">
                      {selectedLocation.isPinLocked ? (
                        <ShieldCheck size={11} className="shrink-0 text-emerald-400" />
                      ) : isMapLocked ? (
                        <Lock size={10} className="shrink-0" />
                      ) : null}
                      <span>
                        #{selectedLocation.rank} • {selectedLocation.resolutionType}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-white truncate" title={selectedLocation.label}>
                      {selectedLocation.label}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {selectedLocation.canLockPin && (
                      <button
                        id="btn-lock-pin-location"
                        type="button"
                        onClick={() => setPinLockTargetKey(selectedLocation.key)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-[4px] text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                          selectedLocation.isPinLocked
                            ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white'
                            : 'bg-[#07182c] hover:bg-emerald-600 border border-emerald-400/40 text-emerald-300 hover:text-white'
                        }`}
                        title="Verificar no satélite e travar a localização exata deste local"
                      >
                        <Lock size={10} />
                        <span>{selectedLocation.isPinLocked ? 'Travado' : 'Travar Pin'}</span>
                      </button>
                    )}
                    <button
                      id="btn-inspect-selected-location"
                      type="button"
                      onClick={() => openLocationDetails(selectedLocation)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] bg-[#0081A7] hover:bg-[#0099c4] text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer"
                      title="Abrir indicadores financeiros, tempo e lista detalhada deste local"
                    >
                      <BarChart3 size={11} />
                      <span>Detalhes</span>
                    </button>
                    {selectedLocation.sampleAddress && selectedLocation.sampleAddress.startsWith('http') && (
                      <a
                        href={selectedLocation.sampleAddress}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#00D4FF] hover:text-white shrink-0 p-1"
                        title="Abrir link de localização"
                      >
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-data-mono tabular-nums text-slate-300">
                  <span>
                    <strong className="text-white">{selectedLocation.entregas}</strong> entregas ({selectedLocation.sharePct.toFixed(1)}%)
                  </span>
                  <span>
                    <strong className="text-white">{selectedLocation.km.toFixed(0)}</strong> km
                  </span>
                  <span className="text-emerald-400 font-semibold">
                    {formatCurrencyBRL(selectedLocation.valorTotal)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Transparent limitation notice */}
          {coverageStats.shortUrlDeliveries > 0 && (
            <div className="px-3.5 py-2 bg-[#07182c]/80 border-t border-white/10 text-[11px] text-slate-300 flex items-start gap-2">
              <AlertCircle size={14} className="text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong className="text-amber-300">{coverageStats.shortUrlDeliveries}</strong> entregas no período usam link curto (<code className="text-[#00D4FF]">maps.app.goo.gl</code>). Coordenadas fora do corredor RN/CE/PB/PE são bloqueadas automaticamente, e qualquer polo pode receber <strong>Trava de Pin Exato</strong> no botão <code className="text-emerald-300">Travar Pin</code>.
              </span>
            </div>
          )}
        </div>

        {/* Right: Top Locations List */}
        <div className="xl:col-span-5 bg-[#020D1A]/75 border border-white/10 rounded-[4px] flex flex-col min-w-0 overflow-hidden">
          <div className="px-3.5 py-2 bg-[#07182c] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-white">
              Lugares com Mais Entregas
            </span>
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider">
              <button
                type="button"
                onClick={() => setListFilter('all')}
                className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer transition-colors ${
                  listFilter === 'all' ? 'bg-[#0081A7] text-white' : 'bg-white/5 text-slate-400 hover:text-white'
                }`}
              >
                Todos ({resolvedLocations.length})
              </button>
              <button
                type="button"
                onClick={() => setListFilter('locked')}
                className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer transition-colors ${
                  listFilter === 'locked' ? 'bg-emerald-600 text-white' : 'bg-white/5 text-emerald-400/80 hover:text-emerald-300'
                }`}
              >
                Travados ({coverageStats.lockedHubsCount})
              </button>
              {coverageStats.reviewHubsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setListFilter('review')}
                  className={`px-1.5 py-0.5 rounded-[3px] cursor-pointer transition-colors ${
                    listFilter === 'review' ? 'bg-amber-600 text-white' : 'bg-white/5 text-amber-400/90 hover:text-amber-300'
                  }`}
                >
                  Revisar ({coverageStats.reviewHubsCount})
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-white/5 overflow-y-auto max-h-[360px]">
            {filteredLocationsList.slice(0, maxLocationsList).map((loc) => {
              const isSelected = selectedLocation?.key === loc.key;
              return (
                <div
                  key={loc.key}
                  className={`flex items-stretch justify-between gap-1 transition-colors ${
                    isSelected ? 'bg-[#0081A7]/25 border-l-2 border-l-[#00D4FF]' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedLocKey(loc.key)}
                    className="flex-1 min-w-0 text-left pl-3 pr-1 py-2.5 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex items-center justify-center w-5 h-5 rounded-[4px] text-[10px] font-bold font-data-mono shrink-0 ${
                            loc.rank <= 3
                              ? 'bg-[#F07127]/25 text-[#F07127] border border-[#F07127]/40'
                              : 'bg-[#0081A7]/20 text-[#00D4FF] border border-[#0081A7]/30'
                          }`}
                        >
                          {loc.rank}
                        </span>
                        <span className="text-xs font-bold text-white truncate" title={loc.label}>
                          {loc.label}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 pl-6">
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-white/5 text-slate-300">
                          {loc.category}
                        </span>
                        {loc.isPinLocked ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[4px] bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 font-semibold">
                            <ShieldCheck size={9} />
                            <span>Pin Travado</span>
                          </span>
                        ) : loc.needsReview ? (
                          <span className="text-amber-400 font-semibold">{loc.resolutionType}</span>
                        ) : (
                          <span className="text-emerald-400">{loc.resolutionType}</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-data-mono tabular-nums">
                      <div className="text-sm font-bold text-white">
                        {loc.entregas} <span className="text-[10px] font-normal text-slate-400">entregas</span>
                      </div>
                      <div className="text-[11px] text-[#00D4FF]">
                        {loc.sharePct.toFixed(1)}% • {loc.km.toFixed(0)} km
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 my-2 mr-2 shrink-0">
                    {loc.canLockPin && (
                      <button
                        type="button"
                        data-testid="btn-lock-row-pin"
                        onClick={() => {
                          setSelectedLocKey(loc.key);
                          setPinLockTargetKey(loc.key);
                        }}
                        className={`p-1.5 rounded-[4px] border transition-colors cursor-pointer ${
                          loc.isPinLocked
                            ? 'bg-emerald-600/25 hover:bg-emerald-600 border-emerald-400/40 text-emerald-300 hover:text-white'
                            : loc.needsReview
                              ? 'bg-amber-500/15 hover:bg-amber-600 border-amber-400/40 text-amber-300 hover:text-white'
                              : 'bg-[#07182c] hover:bg-emerald-600 border-white/10 hover:border-emerald-400/60 text-slate-300 hover:text-white'
                        }`}
                        title={
                          loc.isPinLocked
                            ? `Pin travado por ${loc.lockEntry?.lockedBy || 'Gestor'} — clique para ajustar`
                            : `Verificar no satélite e travar localização exata de ${loc.label}`
                        }
                        aria-label={`Travar localização de ${loc.label}`}
                      >
                        {loc.isPinLocked ? <Lock size={12} /> : <Crosshair size={12} />}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLocKey(loc.key);
                        openLocationDetails(loc);
                      }}
                      className="px-2 py-1.5 rounded-[4px] bg-[#07182c] hover:bg-[#0081A7] border border-white/10 hover:border-[#00D4FF]/60 text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                      title={`Abrir indicadores e lista detalhada de ${loc.label}`}
                    >
                      <BarChart3 size={12} />
                      <span className="hidden sm:inline">Detalhes</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredLocationsList.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-400">
                {listFilter === 'locked'
                  ? 'Nenhum pin travado manualmente ainda. Clique no ícone de mira/cadeado para travar a localização exata de um local.'
                  : listFilter === 'review'
                    ? 'Todos os polos deste período já estão verificados no mapa.'
                    : 'Nenhum endereço registrado no período filtrado.'}
              </div>
            )}
          </div>
        </div>
      </div>

      {internalInspectedLoc && !onInspectLocation && (
        <CompanyDeliveriesModal
          entity={{
            mode: 'location',
            title: internalInspectedLoc.label,
            category: internalInspectedLoc.category,
            externalUrl: internalInspectedLoc.sampleAddress,
            deliveries: internalInspectedLoc.deliveries || [],
          }}
          custoKm={custoKm}
          formattedPeriod={formattedPeriod}
          totalPeriodDeliveries={coverageStats.totalEntregas}
          onClose={() => setInternalInspectedLoc(null)}
        />
      )}

      {pinLockTargetLocation && (
        <PinLockModal
          location={pinLockTargetLocation}
          existingLock={pinLockTargetLocation.lockEntry}
          cloudSyncAvailable={cloudSyncAvailable}
          lockedByName={lockedByName}
          onSaveLock={handleSavePinLock}
          onRemoveLock={handleRemovePinLock}
          onClose={() => setPinLockTargetKey(null)}
        />
      )}
    </div>
  );
}
