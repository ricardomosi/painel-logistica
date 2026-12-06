import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import { loadGeocodeCache, saveGeocodeCache } from '../../lib/locationUtils';
import { formatCurrencyBRL } from '../../lib/reportAnalytics';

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
}) {
  const heatmapBlockRef = useRef(null);
  const mapContainerRef = useRef(null);
  const googleMapRef = useRef(null);
  const overlaysRef = useRef([]);
  const infoWindowRef = useRef(null);
  const attemptedGeocodeKeysRef = useRef(new Set());
  const selectedLocKeyRef = useRef(null);
  const prevSelectedLocKeyRef = useRef(null);
  const hasInitialFitRef = useRef(false);
  const mappablePointsRef = useRef([]);

  const [geocodeCache, setGeocodeCache] = useState(() => loadGeocodeCache());
  const [selectedLocKey, setSelectedLocKey] = useState(null);
  const [googleMapsReady, setGoogleMapsReady] = useState(
    () => typeof window !== 'undefined' && Boolean(window.google?.maps?.Map)
  );
  const [geocodingPending, setGeocodingPending] = useState(false);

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

  // Resolve coordinates for visible locations
  const resolvedLocations = useMemo(() => {
    return (locationsRanking || []).map((loc, idx) => {
      const cached = geocodeCache?.[loc.key];
      const coords =
        loc.explicitCoords ||
        loc.presetCoords ||
        (cached && typeof cached.lat === 'number' && typeof cached.lng === 'number'
          ? { lat: cached.lat, lng: cached.lng }
          : null);

      const resolutionType = loc.explicitCoords
        ? 'Coordenada exata'
        : loc.presetCoords
          ? 'Polo / Bairro RN'
          : coords
            ? 'Geocodificado'
            : loc.isShortUrl
              ? 'Link curto maps.app.goo.gl'
              : loc.isEmpty
                ? 'Sem endereço'
                : 'Texto / Observação';

      return {
        ...loc,
        rank: idx + 1,
        coords,
        resolutionType,
      };
    });
  }, [locationsRanking, geocodeCache]);

  const mappablePoints = useMemo(
    () => resolvedLocations.filter((l) => l.coords && typeof l.coords.lat === 'number' && typeof l.coords.lng === 'number'),
    [resolvedLocations]
  );

  mappablePointsRef.current = mappablePoints;

  const pointsSignature = useMemo(
    () =>
      mappablePoints
        .map((p) => `${p.key}:${p.coords.lat.toFixed(5)},${p.coords.lng.toFixed(5)}:${p.entregas}`)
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
    const shortUrlDeliveries =
      mapStats?.shortUrlCount ??
      resolvedLocations.filter((l) => l.isShortUrl).reduce((sum, l) => sum + (l.entregas || 0), 0);
    const totalEntregas =
      mapStats?.totalEntregas ??
      resolvedLocations.reduce((sum, l) => sum + (l.entregas || 0), 0);
    return {
      mappedHubs: mappablePoints.length,
      mappedDeliveries,
      shortUrlDeliveries,
      totalEntregas,
      coveragePct: totalEntregas > 0 ? (mappedDeliveries / totalEntregas) * 100 : 0,
    };
  }, [mappablePoints, resolvedLocations, mapStats]);

  // Background throttled geocoding for unresolved textual addresses (runs once per unique location key)
  useEffect(() => {
    if (!googleMapsReady || typeof window === 'undefined' || !window.google?.maps?.Geocoder) {
      return undefined;
    }

    const candidates = resolvedLocations
      .filter(
        (loc) =>
          !loc.coords &&
          !loc.isShortUrl &&
          !loc.isEmpty &&
          loc.geocodeQuery &&
          !attemptedGeocodeKeysRef.current.has(loc.key)
      )
      .slice(0, 12);

    if (candidates.length === 0) return undefined;

    let cancelled = false;
    const geocoder = new window.google.maps.Geocoder();

    async function runGeocodeQueue() {
      setGeocodingPending(true);
      const nextCache = { ...loadGeocodeCache() };
      let updated = false;

      for (const candidate of candidates) {
        if (cancelled) break;
        attemptedGeocodeKeysRef.current.add(candidate.key);
        if (nextCache[candidate.key]) continue;

        try {
          const result = await new Promise((resolve) => {
            const timer = setTimeout(() => resolve(null), 2500);
            geocoder.geocode(
              {
                address: candidate.geocodeQuery,
                region: 'BR',
              },
              (results, status) => {
                clearTimeout(timer);
                if (status === 'OK' && results?.[0]?.geometry?.location) {
                  resolve({
                    lat: results[0].geometry.location.lat(),
                    lng: results[0].geometry.location.lng(),
                    formattedAddress: results[0].formatted_address || '',
                  });
                } else {
                  resolve(null);
                }
              }
            );
          });

          if (result) {
            nextCache[candidate.key] = result;
            updated = true;
          }
        } catch {
          // Ignore single geocode failure
        }

        await new Promise((r) => setTimeout(r, 150));
      }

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
    };
  }, [googleMapsReady, resolvedLocations]);

  // 1. Create / update overlays ONLY when map becomes ready or actual point geometry/counts change
  // NEVER reset/fitBounds while the user is locked on a selected location!
  useEffect(() => {
    if (!googleMapsReady || !mapContainerRef.current || typeof window === 'undefined' || !window.google?.maps) {
      return undefined;
    }

    if (!googleMapRef.current) {
      const map = new window.google.maps.Map(mapContainerRef.current, {
        center: MOSSORO_CENTER,
        zoom: 11,
        styles: DARK_BLUEPRINT_MAP_STYLE,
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

      const getMarkerSprite = (count, isHotspot, isSelected, baseScale) => {
        const radius = Math.round(isSelected ? 15 : baseScale);
        const fill = isSelected ? '#00D4FF' : isHotspot ? '#F07127' : '#0081A7';
        const strokeWidth = isSelected ? 2.5 : 1.5;
        const cacheKey = `${count}|${fill}|${radius}|${strokeWidth}`;
        const pad = isSelected ? 5 : 3;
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

            if (isSelected) {
              ctx.beginPath();
              ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(0, 212, 255, 0.28)';
              ctx.fill();
            }

            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fillStyle = fill;
            ctx.globalAlpha = 0.96;
            ctx.fill();

            ctx.globalAlpha = 1;
            ctx.lineWidth = strokeWidth;
            ctx.strokeStyle = '#ffffff';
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

      const createHeatOverlay = () => {
        if (typeof window.google?.maps?.OverlayView !== 'function') return null;

        class CanvasHeatOverlay extends window.google.maps.OverlayView {
          constructor() {
            super();
            this.points = [];
            this.maxEntregas = 1;
            this.selectedKey = null;
            this.canvas = null;
            this.ctx = null;
            this.rafId = null;
            this.lastCenterPx = null;
            this.lastZoom = null;
            this.listeners = [];
            this.latLngByKey = new Map();
          }

          onAdd() {
            const canvas = document.createElement('canvas');
            canvas.style.position = 'absolute';
            canvas.style.pointerEvents = 'none';
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.getPanes()?.overlayLayer?.appendChild(canvas);

            this.listeners = [
              map.addListener('center_changed', () => {
                const proj = this.getProjection();
                const c = map.getCenter();
                if (!proj || !c || !this.lastCenterPx) return;
                const px = proj.fromLatLngToDivPixel(c);
                if (!px) return;
                if (
                  Math.abs(px.x - this.lastCenterPx.x) > 140 ||
                  Math.abs(px.y - this.lastCenterPx.y) > 140 ||
                  map.getZoom() !== this.lastZoom
                ) {
                  this.scheduleDraw();
                }
              }),
              map.addListener('zoom_changed', () => this.scheduleDraw()),
              map.addListener('idle', () => this.scheduleDraw()),
            ];
          }

          onRemove() {
            if (this.rafId) {
              cancelAnimationFrame(this.rafId);
              this.rafId = null;
            }
            this.listeners.forEach((l) => window.google?.maps?.event?.removeListener(l));
            this.listeners = [];
            if (this.canvas?.parentNode) {
              this.canvas.parentNode.removeChild(this.canvas);
            }
            this.canvas = null;
            this.ctx = null;
          }

          setData(nextPoints, maxEntregas, selectedKey) {
            this.points = Array.isArray(nextPoints) ? nextPoints : [];
            this.maxEntregas = Math.max(maxEntregas || 1, 1);
            this.selectedKey = selectedKey || null;
            this.scheduleDraw();
          }

          setSelectedKey(selectedKey) {
            const normalized = selectedKey || null;
            if (this.selectedKey === normalized) return;
            this.selectedKey = normalized;
            this.scheduleDraw();
          }

          scheduleDraw() {
            if (this.rafId || !this.canvas) return;
            this.rafId = requestAnimationFrame(() => {
              this.rafId = null;
              this.draw();
            });
          }

          draw() {
            const canvas = this.canvas;
            const ctx = this.ctx;
            const proj = this.getProjection();
            const mapDiv = map.getDiv();
            const center = map.getCenter();
            const zoom = map.getZoom();
            if (!canvas || !ctx || !proj || !mapDiv || !center || typeof zoom !== 'number') return;

            const w = mapDiv.offsetWidth;
            const h = mapDiv.offsetHeight;
            if (w <= 0 || h <= 0) return;

            const centerPx = proj.fromLatLngToDivPixel(center);
            if (!centerPx) return;
            this.lastCenterPx = centerPx;
            this.lastZoom = zoom;

            const pad = 220;
            const cssW = w + pad * 2;
            const cssH = h + pad * 2;
            const left = centerPx.x - w / 2 - pad;
            const top = centerPx.y - h / 2 - pad;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);

            canvas.style.left = `${Math.round(left)}px`;
            canvas.style.top = `${Math.round(top)}px`;

            const targetW = Math.round(cssW * dpr);
            const targetH = Math.round(cssH * dpr);
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
              canvas.style.width = `${cssW}px`;
              canvas.style.height = `${cssH}px`;
            }

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, cssW, cssH);
            if (!this.points.length) return;

            const pow2Zoom = Math.pow(2, zoom);
            for (let idx = 0; idx < this.points.length; idx += 1) {
              const loc = this.points[idx];
              let ll = this.latLngByKey.get(loc.key);
              if (
                !ll ||
                Math.abs(ll.lat() - loc.coords.lat) > 1e-6 ||
                Math.abs(ll.lng() - loc.coords.lng) > 1e-6
              ) {
                ll = new window.google.maps.LatLng(loc.coords.lat, loc.coords.lng);
                if (this.latLngByKey.size > 1000) this.latLngByKey.clear();
                this.latLngByKey.set(loc.key, ll);
              }

              const ptPx = proj.fromLatLngToDivPixel(ll);
              if (!ptPx) continue;

              const x = ptPx.x - left;
              const y = ptPx.y - top;
              const ratio = loc.entregas / this.maxEntregas;
              const meters = 520 + Math.sqrt(loc.entregas) * 650;
              const metersPerPx =
                (156543.03392 * Math.cos((loc.coords.lat * Math.PI) / 180)) / pow2Zoom;
              const minGlowR = 26 + ratio * 22;
              const r = Math.min(Math.max(meters / Math.max(metersPerPx, 0.01), minGlowR), 210);

              if (x + r < 0 || x - r > cssW || y + r < 0 || y - r > cssH) continue;

              const isSelected = Boolean(this.selectedKey && this.selectedKey === loc.key);
              const isHotspot = idx < 3;
              const alpha = isSelected ? 0.36 : 0.2 + ratio * 0.24;
              const rgb = isSelected ? '0, 212, 255' : isHotspot ? '240, 113, 39' : '0, 129, 167';

              const grad = ctx.createRadialGradient(x, y, Math.min(r * 0.14, 10), x, y, r);
              grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
              grad.addColorStop(0.66, `rgba(${rgb}, ${(alpha * 0.5).toFixed(3)})`);
              grad.addColorStop(1, `rgba(${rgb}, 0)`);

              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(x, y, r, 0, Math.PI * 2);
              ctx.fill();

              ctx.strokeStyle = isSelected
                ? 'rgba(255, 255, 255, 0.85)'
                : isHotspot
                  ? 'rgba(253, 186, 116, 0.55)'
                  : 'rgba(56, 189, 248, 0.45)';
              ctx.lineWidth = isSelected ? 2 : 1.1;
              ctx.beginPath();
              ctx.arc(x, y, r * 0.96, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }

        const layer = new CanvasHeatOverlay();
        layer.setMap(map);
        return layer;
      };

      const jpState = {
        heatLayer: createHeatOverlay(),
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

    // Only tear down infoWindow when nothing is locked so selected popup stays intact
    if (!lockedKey && infoWindowRef.current) {
      infoWindowRef.current.close();
    }
    overlaysRef.current.forEach((ov) => {
      try {
        window.google.maps.event.clearInstanceListeners(ov.circle);
        window.google.maps.event.clearInstanceListeners(ov.marker);
      } catch {
        // Ignore cleanup errors
      }
      ov.circle.setMap(null);
      ov.marker.setMap(null);
    });
    overlaysRef.current = [];

    if (points.length === 0) {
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
    jp?.heatLayer?.setData(points, maxEntregas, lockedKey || null);

    const seenKeys = new Set();

    points.forEach((loc, idx) => {
      const position = { lat: loc.coords.lat, lng: loc.coords.lng };
      const isSelected = Boolean(lockedKey && lockedKey === loc.key);

      const isHotspot = idx < 3;
      const ratio = loc.entregas / maxEntregas;
      const baseFill = isHotspot ? '#F07127' : '#0081A7';
      const baseStroke = isHotspot ? '#fdba74' : '#38bdf8';
      const baseScale = 10 + ratio * 7;
      const baseFillOpacity = 0.16 + ratio * 0.24;
      const baseZIndex = Math.max(1, 500 - idx);
      const zIndex = isSelected ? 999 : baseZIndex;
      const roundedScale = Math.round(baseScale);
      const iconSig = `${loc.entregas}|${isHotspot ? 1 : 0}|${isSelected ? 1 : 0}|${roundedScale}`;
      const normalIconSig = `${loc.entregas}|${isHotspot ? 1 : 0}|0|${roundedScale}`;
      const selectedIconSig = `${loc.entregas}|${isHotspot ? 1 : 0}|1|${roundedScale}`;
      const desiredTitle = `${loc.label} (${loc.entregas} entregas)`;

      seenKeys.add(loc.key);
      let marker = jp?.markerPool?.get(loc.key);

      if (!marker) {
        marker = new window.google.maps.Marker({
          map,
          position,
          title: desiredTitle,
          icon: jp
            ? jp.getMarkerSprite(loc.entregas, isHotspot, isSelected, baseScale)
            : undefined,
          zIndex,
          optimized: true,
        });
        marker.__locKey = loc.key;
        marker.__lat = position.lat;
        marker.__lng = position.lng;
        marker.__iconSig = iconSig;
        marker.__zIndex = zIndex;
        marker.addListener('click', () => {
          const clickedKey = marker.__locKey;
          selectedLocKeyRef.current = clickedKey;
          jp?.setSelectedLocKeyRef.current?.(clickedKey);
        });
        jp?.markerPool?.set(loc.key, marker);
      } else {
        marker.__locKey = loc.key;
        if (marker.__lat !== position.lat || marker.__lng !== position.lng) {
          marker.setPosition(position);
          marker.__lat = position.lat;
          marker.__lng = position.lng;
        }
        if (marker.__iconSig !== iconSig) {
          marker.setIcon(jp.getMarkerSprite(loc.entregas, isHotspot, isSelected, baseScale));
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

    // Only auto-fit bounds on the very first load while no location is locked
    if (!lockedKey && !hasInitialFitRef.current) {
      fitMapToOverview();
      hasInitialFitRef.current = true;
    }

    return undefined;
  }, [googleMapsReady, pointsSignature, fitMapToOverview]);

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
      jp.heatLayer?.setSelectedKey(selectedLocKey || null);
    }

    if (prevKey && prevKey !== selectedLocKey) {
      const prevOv = jp?.overlayByKey?.get(prevKey);
      if (prevOv && jp) {
        if (prevOv.marker.__iconSig !== prevOv.normalIconSig) {
          prevOv.marker.setIcon(
            jp.getMarkerSprite(prevOv.loc.entregas, prevOv.isHotspot, false, prevOv.baseScale)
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
          jp.getMarkerSprite(activeItem.loc.entregas, activeItem.isHotspot, true, activeItem.baseScale)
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
      if ((map.getZoom() || 10) < 15) {
        if (typeof map.moveCamera === 'function') {
          map.moveCamera({ center: loc.coords, zoom: 15 });
        } else {
          map.setCenter(loc.coords);
          map.setZoom(15);
        }
      } else {
        map.panTo(loc.coords);
      }
      if (infoWindowRef.current) {
        infoWindowRef.current.setContent(`
          <div style="font-family: 'Hanken Grotesk', sans-serif; color: #0f172a; min-width: 190px; padding: 2px;">
            <div style="font-weight: 800; font-size: 13px; margin-bottom: 4px;">${loc.label}</div>
            <div style="font-size: 11px; color: #475569; margin-bottom: 6px;">${loc.category} • ${loc.resolutionType}</div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 11px; border-top: 1px solid #e2e8f0; padding-top: 6px;">
              <div><strong>${loc.entregas}</strong> entregas (${loc.sharePct.toFixed(1)}%)</div>
              <div><strong>${loc.km.toFixed(0)}</strong> km</div>
              <div style="grid-column: span 2; color: #0369a1; font-weight: 700;">Total: ${formatCurrencyBRL(loc.valorTotal)}</div>
            </div>
          </div>
        `);
        infoWindowRef.current.open({ map, anchor: marker, shouldFocus: false });
      }
    } else if (!selectedLocKey && wasLocked) {
      if (infoWindowRef.current) infoWindowRef.current.close();
      fitMapToOverview();
    }
  }, [selectedLocKey, googleMapsReady, fitMapToOverview]);

  // 3. Auto-unlock only when user clicks/interacts outside the entire map block
  useEffect(() => {
    if (!selectedLocKey) return undefined;

    const handlePointerDownOutside = (e) => {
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

  const selectedLocation = useMemo(
    () => resolvedLocations.find((l) => l.key === selectedLocKey) || resolvedLocations[0] || null,
    [resolvedLocations, selectedLocKey]
  );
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
    <div ref={heatmapBlockRef} id="delivery-heatmap-block" className="flex flex-col gap-3 min-w-0">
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
              Maior Concentração
            </div>
            <div className="text-xs sm:text-sm font-bold text-white truncate" title={resolvedLocations[0]?.label || '-'}>
              {resolvedLocations[0] ? `${resolvedLocations[0].label}` : 'Sem dados'}
            </div>
          </div>
          <Navigation size={16} className="text-[#F07127] shrink-0" />
        </div>

        <div className="bg-[#020D1A]/75 border border-white/10 rounded-[4px] px-3 py-2 flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant truncate">
              Links Curtos (Goo.gl)
            </div>
            <div className="text-base font-bold font-data-mono tabular-nums text-amber-400">
              {coverageStats.shortUrlDeliveries}{' '}
              <span className="text-[10px] font-normal text-slate-400">agrupadas</span>
            </div>
          </div>
          <AlertCircle size={16} className="text-amber-400 shrink-0" />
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
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
              {isResolvingShortLinks && (
                <span className="px-2 py-0.5 rounded-[4px] bg-amber-500/20 border border-amber-400/40 text-amber-300">
                  Expandindo links curtos...
                </span>
              )}
              {geocodingPending && (
                <span className="px-2 py-0.5 rounded-[4px] bg-[#0081A7]/25 border border-[#0081A7]/40 text-[#00D4FF]">
                  Geocodificando endereços...
                </span>
              )}
              {isMapLocked && (
                <button
                  id="btn-unlock-map-focus"
                  type="button"
                  onClick={() => setSelectedLocKey(null)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#00D4FF]/20 hover:bg-[#00D4FF]/30 border border-[#00D4FF]/50 text-[#00D4FF] transition-colors cursor-pointer"
                  title="Destravar zoom e voltar à visão geral de todos os polos"
                >
                  <Unlock size={11} />
                  <span>Ver Todos / Destravar</span>
                </button>
              )}
              <span className="px-2 py-0.5 rounded-[4px] bg-white/5 border border-white/10 text-slate-300">
                {googleMapsReady ? 'Google Maps Ativo' : 'Radar Espacial Blueprint'}
              </span>
            </div>
          </div>

          <div className={`relative w-full ${heightClass}`}>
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
                  {/* Grid lines */}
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
                    const color = isSelected ? '#00D4FF' : node.isHotspot ? '#F07127' : '#0081A7';
                    return (
                      <g
                        key={node.key}
                        className="cursor-pointer"
                        onClick={() => setSelectedLocKey(node.key)}
                      >
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={node.r * 0.55}
                          fill={color}
                          fillOpacity="0.22"
                          stroke={color}
                          strokeWidth="0.4"
                        />
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={Math.max(node.r * 0.28, 2.2)}
                          fill={color}
                          stroke="#ffffff"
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
              <div className="absolute bottom-2.5 left-2.5 right-2.5 sm:right-auto sm:max-w-sm bg-[#031428]/95 border border-[#0081A7]/60 rounded-[4px] px-3 py-2 shadow-lg pointer-events-auto">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#00D4FF] truncate flex items-center gap-1">
                      {isMapLocked && <Lock size={10} className="shrink-0" />}
                      <span>
                        #{selectedLocation.rank} • {selectedLocation.category}
                        {isMapLocked ? ' • Travado' : ''}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-white truncate" title={selectedLocation.label}>
                      {selectedLocation.label}
                    </div>
                  </div>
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
                <strong className="text-amber-300">{coverageStats.shortUrlDeliveries}</strong> entregas no período foram cadastradas com link curto (<code className="text-[#00D4FF]">maps.app.goo.gl</code>). Elas estão contabilizadas nos rankings e indicadores, mas exigem expansão server-side para plotagem de pino exato no mapa.
              </span>
            </div>
          )}
        </div>

        {/* Right: Top Locations List */}
        <div className="xl:col-span-5 bg-[#020D1A]/75 border border-white/10 rounded-[4px] flex flex-col min-w-0 overflow-hidden">
          <div className="px-3.5 py-2.5 bg-[#07182c] border-b border-white/10 flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-white">
              Lugares com Mais Entregas (Clique para focar)
            </span>
            <span className="text-[11px] font-data-mono text-slate-400 tabular-nums">
              {resolvedLocations.length} agrupamentos
            </span>
          </div>

          <div className="divide-y divide-white/5 overflow-y-auto max-h-[360px]">
            {resolvedLocations.slice(0, maxLocationsList).map((loc) => {
              const isSelected = selectedLocation?.key === loc.key;
              return (
                <button
                  key={loc.key}
                  type="button"
                  onClick={() => setSelectedLocKey(loc.key)}
                  className={`w-full text-left px-3.5 py-2.5 transition-colors flex items-center justify-between gap-3 ${
                    isSelected ? 'bg-[#0081A7]/25 border-l-2 border-l-[#00D4FF]' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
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
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400 pl-7">
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-white/5 text-slate-300">
                        {loc.category}
                      </span>
                      <span className={loc.coords ? 'text-emerald-400' : 'text-amber-400'}>
                        {loc.coords ? 'Plotado no mapa' : loc.resolutionType}
                      </span>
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
              );
            })}

            {resolvedLocations.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-400">
                Nenhum endereço registrado no período filtrado.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

