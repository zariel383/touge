import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { catmullRomSpline, latLngToLocalMeters } from '../engine/geometry';
import { getColorForRadius } from '../engine/physics';
import type { DetectedCorner, HeatmapSegment, LocationPreset } from '../engine/types';

export type BasemapId = 'gsi_pale' | 'gsi_photo' | 'osm' | 'dark';
export type MapMode = 'normal' | 'bbox' | 'trace';

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface MapControllerCallbacks {
  onCornerSelect?: (id: number) => void;
  onBboxComplete?: (bounds: MapBounds) => void;
  onTracePointsChange?: (count: number) => void;
  onZoomChange?: (zoom: number) => void;
}

export interface MapControllerOptions {
  center?: [number, number];
  zoom?: number;
  basemap?: BasemapId;
}

interface BasemapConfig {
  readonly url: string;
  readonly options: L.TileLayerOptions;
}

const BASEMAP_CONFIGS: Readonly<Record<BasemapId, BasemapConfig>> = {
  gsi_pale: {
    url: 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png',
    options: {
      attribution: '&copy; 国土地理院',
      maxNativeZoom: 18,
      maxZoom: 21,
      minZoom: 5,
    },
  },
  gsi_photo: {
    url: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
    options: {
      attribution: '&copy; 国土地理院',
      maxNativeZoom: 18,
      maxZoom: 21,
      minZoom: 5,
    },
  },
  osm: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      attribution: '&copy; OpenStreetMap contributors',
      maxNativeZoom: 19,
      maxZoom: 21,
      minZoom: 5,
    },
  },
  dark: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    options: {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      subdomains: 'abcd',
      maxNativeZoom: 20,
      maxZoom: 21,
      minZoom: 5,
    },
  },
};

const DEFAULT_CENTER: [number, number] = [34.9122, 137.2963];
const DEFAULT_ZOOM = 15;
const MIN_BBOX_DELTA = 0.0002;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createCornerIcon(corner: DetectedCorner, isSelected: boolean): L.DivIcon {
  const color = getColorForRadius(corner.rMin);
  const className = isSelected ? 'cl-corner-badge cl-corner-badge--selected' : 'cl-corner-badge';
  return L.divIcon({
    className,
    html: `<span style="--badge-color:${color};border-color:${color};color:${isSelected ? '#0B0C0E' : '#F4F5F7'};background:${isSelected ? color : '#13151A'};">${corner.id}</span>`,
    iconSize: isSelected ? [28, 28] : [22, 22],
    iconAnchor: isSelected ? [14, 14] : [11, 11],
  });
}

function createTraceVertexIcon(index: number): L.DivIcon {
  return L.divIcon({
    className: 'cl-trace-vertex',
    html: `<span data-idx="${index}" title="ドラッグで移動"></span>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

export class MapController {
  private readonly map: L.Map;
  private readonly container: HTMLElement;
  private readonly callbacks: MapControllerCallbacks;

  private activeBasemap: L.TileLayer | null = null;
  private readonly presetPinLayer: L.LayerGroup;
  private readonly roadHeatmapLayer: L.LayerGroup;
  private readonly cornerMarkerLayer: L.LayerGroup;
  private readonly traceLayer: L.LayerGroup;

  private readonly cornerMarkers = new Map<number, L.Marker>();
  private tracePoints: [number, number][] = [];
  private tracePreviewCasing: L.Polyline | null = null;
  private tracePreviewLine: L.Polyline | null = null;

  private mode: MapMode = 'normal';
  private bboxStartLatLng: L.LatLng | null = null;
  private bboxRect: L.Rectangle | null = null;
  private bboxActive = false;

  private readonly handleMapClick = (e: L.LeafletMouseEvent): void => {
    if (this.mode !== 'trace') return;
    this.tracePoints.push([e.latlng.lat, e.latlng.lng]);
    this.rebuildTraceLayer();
    this.callbacks.onTracePointsChange?.(this.tracePoints.length);
  };

  private readonly handleZoomEnd = (): void => {
    this.callbacks.onZoomChange?.(this.map.getZoom());
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    if (this.mode !== 'bbox' || e.button !== 0) return;
    e.preventDefault();
    this.startBbox(e.clientX, e.clientY);
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.bboxActive) return;
    e.preventDefault();
    this.updateBbox(e.clientX, e.clientY);
  };

  private readonly handleMouseUp = (e: MouseEvent): void => {
    if (!this.bboxActive) return;
    e.preventDefault();
    this.finishBbox(e.clientX, e.clientY);
  };

  private readonly handleTouchStart = (e: TouchEvent): void => {
    if (this.mode !== 'bbox' || e.touches.length !== 1) return;
    e.preventDefault();
    const touch = e.touches[0];
    this.startBbox(touch.clientX, touch.clientY);
  };

  private readonly handleTouchMove = (e: TouchEvent): void => {
    if (!this.bboxActive || e.touches.length !== 1) return;
    e.preventDefault();
    const touch = e.touches[0];
    this.updateBbox(touch.clientX, touch.clientY);
  };

  private readonly handleTouchEnd = (e: TouchEvent): void => {
    if (!this.bboxActive) return;
    e.preventDefault();
    const touch = e.changedTouches[0];
    if (touch) {
      this.finishBbox(touch.clientX, touch.clientY);
    } else {
      this.cancelBbox();
    }
  };

  private readonly handleTouchCancel = (): void => {
    if (!this.bboxActive) return;
    this.cancelBbox();
  };

  constructor(
    container: HTMLElement | string,
    callbacks: MapControllerCallbacks = {},
    options: MapControllerOptions = {},
  ) {
    this.callbacks = callbacks;

    this.map = L.map(container, {
      center: options.center ?? DEFAULT_CENTER,
      zoom: options.zoom ?? DEFAULT_ZOOM,
      maxZoom: 21,
      minZoom: 5,
      zoomControl: false,
      preferCanvas: false,
    });

    this.container = this.map.getContainer();

    this.presetPinLayer = L.layerGroup().addTo(this.map);
    this.roadHeatmapLayer = L.layerGroup().addTo(this.map);
    this.cornerMarkerLayer = L.layerGroup().addTo(this.map);
    this.traceLayer = L.layerGroup().addTo(this.map);

    this.setBasemap(options.basemap ?? 'gsi_pale');

    this.map.on('click', this.handleMapClick);
    this.map.on('zoomend', this.handleZoomEnd);

    this.container.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mouseup', this.handleMouseUp);

    this.container.addEventListener('touchstart', this.handleTouchStart, { passive: false });
    window.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    window.addEventListener('touchend', this.handleTouchEnd, { passive: false });
    window.addEventListener('touchcancel', this.handleTouchCancel);

    this.callbacks.onZoomChange?.(this.map.getZoom());
  }

  private clientToLatLng(clientX: number, clientY: number): L.LatLng {
    const rect = this.container.getBoundingClientRect();
    const point = L.point(clientX - rect.left, clientY - rect.top);
    return this.map.containerPointToLatLng(point);
  }

  private startBbox(clientX: number, clientY: number): void {
    this.cancelBbox();
    const start = this.clientToLatLng(clientX, clientY);
    this.bboxStartLatLng = start;
    this.bboxActive = true;
    this.bboxRect = L.rectangle(L.latLngBounds(start, start), {
      color: '#FF5A1F',
      weight: 2,
      dashArray: '6 4',
      fillColor: '#FF5A1F',
      fillOpacity: 0.14,
      interactive: false,
    }).addTo(this.map);
  }

  private updateBbox(clientX: number, clientY: number): void {
    if (!this.bboxStartLatLng || !this.bboxRect) return;
    const current = this.clientToLatLng(clientX, clientY);
    this.bboxRect.setBounds(L.latLngBounds(this.bboxStartLatLng, current));
  }

  private finishBbox(clientX: number, clientY: number): void {
    const start = this.bboxStartLatLng;
    const current = this.clientToLatLng(clientX, clientY);
    this.cancelBbox();
    if (!start) return;

    const south = Math.min(start.lat, current.lat);
    const north = Math.max(start.lat, current.lat);
    const west = Math.min(start.lng, current.lng);
    const east = Math.max(start.lng, current.lng);

    if (north - south < MIN_BBOX_DELTA || east - west < MIN_BBOX_DELTA) {
      return;
    }

    this.callbacks.onBboxComplete?.({ south, west, north, east });
  }

  private cancelBbox(): void {
    this.bboxActive = false;
    this.bboxStartLatLng = null;
    if (this.bboxRect) {
      this.map.removeLayer(this.bboxRect);
      this.bboxRect = null;
    }
  }

  private clearTracePreviewLines(): void {
    if (this.tracePreviewCasing) {
      this.traceLayer.removeLayer(this.tracePreviewCasing);
      this.tracePreviewCasing = null;
    }
    if (this.tracePreviewLine) {
      this.traceLayer.removeLayer(this.tracePreviewLine);
      this.tracePreviewLine = null;
    }
  }

  private updateTracePreview(): void {
    this.clearTracePreviewLines();
    if (this.tracePoints.length < 2) return;

    let displayCoords: [number, number][];
    if (this.tracePoints.length >= 3) {
      const localPts = latLngToLocalMeters(this.tracePoints);
      const splinePts = catmullRomSpline(localPts, 3);
      displayCoords = splinePts.length >= 2
        ? splinePts.map((p): [number, number] => [p.lat, p.lng])
        : this.tracePoints.map(([lat, lng]): [number, number] => [lat, lng]);
    } else {
      displayCoords = this.tracePoints.map(([lat, lng]): [number, number] => [lat, lng]);
    }

    this.tracePreviewCasing = L.polyline(displayCoords, {
      color: '#0B0C0E',
      weight: 6.5,
      opacity: 0.72,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
    }).addTo(this.traceLayer);

    this.tracePreviewLine = L.polyline(displayCoords, {
      color: '#FF5A1F',
      weight: 3.5,
      opacity: 0.96,
      lineCap: 'round',
      lineJoin: 'round',
      dashArray: this.tracePoints.length === 2 ? '6 5' : undefined,
      interactive: false,
    }).addTo(this.traceLayer);

    this.tracePreviewCasing.bringToFront();
    this.tracePreviewLine.bringToFront();
  }

  private rebuildTraceLayer(): void {
    this.traceLayer.clearLayers();
    this.tracePreviewCasing = null;
    this.tracePreviewLine = null;

    this.updateTracePreview();

    this.tracePoints.forEach(([lat, lng], index) => {
      const marker = L.marker([lat, lng], {
        draggable: true,
        icon: createTraceVertexIcon(index),
        zIndexOffset: 600 + index,
      });

      marker.on('click', (evt: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(evt);
      });

      marker.on('drag', (evt: L.LeafletEvent) => {
        const target = evt.target as L.Marker;
        const pos = target.getLatLng();
        this.tracePoints[index] = [pos.lat, pos.lng];
        this.updateTracePreview();
      });

      marker.on('dragend', (evt: L.DragEndEvent) => {
        const target = evt.target as L.Marker;
        const pos = target.getLatLng();
        this.tracePoints[index] = [pos.lat, pos.lng];
        this.updateTracePreview();
      });

      marker.addTo(this.traceLayer);
    });
  }

  private renderCornerMarkers(corners: DetectedCorner[], selectedCornerId: number | null): void {
    this.cornerMarkerLayer.clearLayers();
    this.cornerMarkers.clear();

    for (const corner of corners) {
      const isSelected = corner.id === selectedCornerId;
      const marker = L.marker([corner.apexLat, corner.apexLng], {
        icon: createCornerIcon(corner, isSelected),
        zIndexOffset: isSelected ? 1000 : 100 + Math.max(0, 300 - Math.round(corner.rMin)),
      });

      const rLabel = Math.round(corner.rMin);
      marker.bindTooltip(`#${corner.id} R${rLabel}m ${corner.direction}`, {
        direction: 'top',
        offset: [0, -12],
        className: 'cl-map-tooltip',
      });

      marker.on('click', (evt: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(evt);
        this.callbacks.onCornerSelect?.(corner.id);
      });

      marker.addTo(this.cornerMarkerLayer);
      this.cornerMarkers.set(corner.id, marker);
    }
  }

  getZoom(): number {
    return this.map.getZoom();
  }

  getCenter(): [number, number] {
    const c = this.map.getCenter();
    return [c.lat, c.lng];
  }

  getBounds(): MapBounds {
    const b = this.map.getBounds();
    return {
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    };
  }

  setView(latlng: [number, number], zoom?: number): void {
    this.map.setView(latlng, zoom ?? this.map.getZoom(), { animate: true });
  }

  panTo(latlng: [number, number], animate = true): void {
    this.map.panTo(latlng, { animate });
  }

  setBasemap(id: BasemapId): void {
    if (this.activeBasemap) {
      this.map.removeLayer(this.activeBasemap);
    }
    const cfg = BASEMAP_CONFIGS[id];
    this.activeBasemap = L.tileLayer(cfg.url, cfg.options).addTo(this.map);
    this.activeBasemap.bringToBack();
  }

  setMode(mode: MapMode): void {
    if (this.mode === mode) return;
    this.cancelBbox();
    this.mode = mode;

    this.container.classList.toggle('cl-mode-bbox', mode === 'bbox');
    this.container.classList.toggle('cl-mode-trace', mode === 'trace');

    if (mode === 'bbox') {
      this.map.dragging.disable();
      this.map.doubleClickZoom.disable();
      this.container.style.cursor = 'crosshair';
      this.container.style.touchAction = 'none';
    } else if (mode === 'trace') {
      this.map.dragging.enable();
      this.map.doubleClickZoom.disable();
      this.container.style.cursor = 'crosshair';
      this.container.style.touchAction = '';
    } else {
      this.map.dragging.enable();
      this.map.doubleClickZoom.enable();
      this.container.style.cursor = '';
      this.container.style.touchAction = '';
    }
  }

  renderPresetPins(presets: Record<string, LocationPreset>): void {
    this.presetPinLayer.clearLayers();
    for (const preset of Object.values(presets)) {
      const safeName = escapeHtml(preset.shortName);
      const safeColor = escapeHtml(preset.color);
      const icon = L.divIcon({
        className: 'cl-preset-pin',
        html: `<span style="border-color:${safeColor};color:${safeColor};"><i style="background:${safeColor};"></i>${safeName}</span>`,
        iconSize: [56, 22],
        iconAnchor: [28, 11],
      });

      const marker = L.marker([preset.lat, preset.lng], {
        icon,
        zIndexOffset: 50,
      });

      marker.bindTooltip(preset.name, {
        direction: 'top',
        offset: [0, -12],
        className: 'cl-map-tooltip',
      });

      marker.on('click', (evt: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(evt);
        this.setView([preset.lat, preset.lng], preset.zoom);
      });

      marker.addTo(this.presetPinLayer);
    }
  }

  renderAnalysis(
    segments: HeatmapSegment[],
    corners: DetectedCorner[],
    selectedCornerId: number | null,
  ): void {
    this.roadHeatmapLayer.clearLayers();

    for (const seg of segments) {
      L.polyline([seg.start, seg.end], {
        color: '#0B0C0E',
        weight: 6.5,
        opacity: 0.55,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(this.roadHeatmapLayer);
    }

    for (const seg of segments) {
      L.polyline([seg.start, seg.end], {
        color: seg.color || getColorForRadius(seg.r),
        weight: 4,
        opacity: 0.92,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(this.roadHeatmapLayer);
    }

    this.renderCornerMarkers(corners, selectedCornerId);
  }

  updateSelectedCorner(corners: DetectedCorner[], selectedCornerId: number | null): void {
    if (this.cornerMarkers.size !== corners.length) {
      this.renderCornerMarkers(corners, selectedCornerId);
      return;
    }

    for (const corner of corners) {
      const marker = this.cornerMarkers.get(corner.id);
      if (!marker) {
        this.renderCornerMarkers(corners, selectedCornerId);
        return;
      }
      const isSelected = corner.id === selectedCornerId;
      marker.setIcon(createCornerIcon(corner, isSelected));
      marker.setZIndexOffset(isSelected ? 1000 : 100 + Math.max(0, 300 - Math.round(corner.rMin)));
    }
  }

  getTracePoints(): [number, number][] {
    return this.tracePoints.map(([lat, lng]) => [lat, lng]);
  }

  undoTracePoint(): void {
    if (this.tracePoints.length === 0) return;
    this.tracePoints.pop();
    this.rebuildTraceLayer();
    this.callbacks.onTracePointsChange?.(this.tracePoints.length);
  }

  clearTrace(): void {
    if (this.tracePoints.length === 0 && this.traceLayer.getLayers().length === 0) return;
    this.tracePoints = [];
    this.rebuildTraceLayer();
    this.callbacks.onTracePointsChange?.(0);
  }

  zoomIn(): void {
    this.map.zoomIn();
  }

  invalidateSize(): void {
    this.map.invalidateSize({ animate: false });
  }

  destroy(): void {
    this.cancelBbox();
    this.map.off('click', this.handleMapClick);
    this.map.off('zoomend', this.handleZoomEnd);

    this.container.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mouseup', this.handleMouseUp);

    this.container.removeEventListener('touchstart', this.handleTouchStart);
    window.removeEventListener('touchmove', this.handleTouchMove);
    window.removeEventListener('touchend', this.handleTouchEnd);
    window.removeEventListener('touchcancel', this.handleTouchCancel);

    this.cornerMarkers.clear();
    this.tracePoints = [];
    this.map.remove();
  }
}
