import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { catmullRomSpline, latLngToLocalMeters } from '../engine/geometry';
import { getColorForRadius } from '../engine/physics';
import { getSelectionCentroid, vertexKey, type VertexRef } from '../engine/routeEditor';
import type { DetectedCorner, HeatmapSegment, LocationPreset, RawWay } from '../engine/types';

export type BasemapId = 'gsi_pale' | 'gsi_photo' | 'osm' | 'dark';
export type MapMode = 'normal' | 'bbox' | 'trace' | 'edit';
export type EditSubMode = 'point' | 'add' | 'range';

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
  onEditVertexClick?: (ref: VertexRef) => void;
  onEditVertexMove?: (ref: VertexRef, lat: number, lng: number, isEnd: boolean) => void;
  onEditRouteInsert?: (lat: number, lng: number) => void;
  onEditRangeSelect?: (bounds: MapBounds) => void;
  onEditRangeMove?: (dLat: number, dLng: number, isEnd: boolean) => void;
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
    url: 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png',
    options: {
      attribution: '&copy; 国土地理院',
      className: 'cl-dark-tiles',
      maxNativeZoom: 18,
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

function createEditVertexIcon(isSelected: boolean, isEndPoint: boolean): L.DivIcon {
  const cls = isSelected
    ? 'cl-edit-vertex cl-edit-vertex--selected'
    : isEndPoint
      ? 'cl-edit-vertex cl-edit-vertex--endpoint'
      : 'cl-edit-vertex';
  const sz = isSelected ? 18 : 14;
  return L.divIcon({
    className: cls,
    html: '<span></span>',
    iconSize: [sz, sz],
    iconAnchor: [sz / 2, sz / 2],
  });
}

function createRangeHandleIcon(count: number): L.DivIcon {
  return L.divIcon({
    className: 'cl-range-handle',
    html: `<span>${count}点 移動</span>`,
    iconSize: [78, 24],
    iconAnchor: [39, 32],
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
  private readonly editLayer: L.LayerGroup;

  private readonly cornerMarkers = new Map<number, L.Marker>();
  private tracePoints: [number, number][] = [];
  private tracePreviewCasing: L.Polyline | null = null;
  private tracePreviewLine: L.Polyline | null = null;

  private mode: MapMode = 'normal';
  private editSubMode: EditSubMode = 'point';
  private editWays: RawWay[] = [];
  private editSelection: VertexRef[] = [];
  private rangeDragOrigin: L.LatLng | null = null;
  private editDraggingMarker = false;
  private bboxStartLatLng: L.LatLng | null = null;
  private bboxRect: L.Rectangle | null = null;
  private bboxActive = false;

  private readonly handleMapClick = (e: L.LeafletMouseEvent): void => {
    if (this.mode === 'trace') {
      this.tracePoints.push([e.latlng.lat, e.latlng.lng]);
      this.rebuildTraceLayer();
      this.callbacks.onTracePointsChange?.(this.tracePoints.length);
      return;
    }
    if (this.mode === 'edit' && this.editSubMode === 'add') {
      this.callbacks.onEditRouteInsert?.(e.latlng.lat, e.latlng.lng);
    }
  };

  private readonly handleZoomEnd = (): void => {
    this.callbacks.onZoomChange?.(this.map.getZoom());
  };

  private isBboxGestureActive(): boolean {
    return this.mode === 'bbox' || (this.mode === 'edit' && this.editSubMode === 'range');
  }

  private isInsideEditHandle(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('.cl-edit-vertex, .cl-range-handle'));
  }

  private readonly handleMouseDown = (e: MouseEvent): void => {
    if (!this.isBboxGestureActive() || e.button !== 0 || this.isInsideEditHandle(e.target)) return;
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
    if (!this.isBboxGestureActive() || e.touches.length !== 1 || this.isInsideEditHandle(e.target)) return;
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
    this.editLayer = L.layerGroup().addTo(this.map);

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

    if (this.mode === 'edit' && this.editSubMode === 'range') {
      if (north - south < MIN_BBOX_DELTA * 0.25 && east - west < MIN_BBOX_DELTA * 0.25) {
        return;
      }
      this.callbacks.onEditRangeSelect?.({ south, west, north, east });
      return;
    }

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
    this.container.classList.toggle('cl-mode-edit', mode === 'edit');

    if (mode !== 'edit') {
      this.editLayer.clearLayers();
      this.editWays = [];
      this.editSelection = [];
    }

    this.applyModeInteractions();
  }

  setEditSubMode(subMode: EditSubMode): void {
    this.cancelBbox();
    this.editSubMode = subMode;
    this.applyModeInteractions();
    if (this.mode === 'edit') {
      this.rebuildEditLayer();
    }
  }

  private applyModeInteractions(): void {
    if (this.mode === 'bbox' || (this.mode === 'edit' && this.editSubMode === 'range')) {
      this.map.dragging.disable();
      this.map.doubleClickZoom.disable();
      this.container.style.cursor = 'crosshair';
      this.container.style.touchAction = 'none';
    } else if (this.mode === 'trace') {
      this.map.dragging.enable();
      this.map.doubleClickZoom.disable();
      this.container.style.cursor = 'crosshair';
      this.container.style.touchAction = '';
    } else if (this.mode === 'edit' && this.editSubMode === 'add') {
      this.map.dragging.enable();
      this.map.doubleClickZoom.disable();
      this.container.style.cursor = 'copy';
      this.container.style.touchAction = '';
    } else if (this.mode === 'edit') {
      this.map.dragging.enable();
      this.map.doubleClickZoom.disable();
      this.container.style.cursor = '';
      this.container.style.touchAction = '';
    } else {
      this.map.dragging.enable();
      this.map.doubleClickZoom.enable();
      this.container.style.cursor = '';
      this.container.style.touchAction = '';
    }
  }

  renderEditState(ways: RawWay[], selection: VertexRef[], subMode: EditSubMode): void {
    this.editWays = ways;
    this.editSelection = selection;
    this.editSubMode = subMode;
    if (this.editDraggingMarker) return;
    if (this.mode === 'edit') {
      this.applyModeInteractions();
      this.rebuildEditLayer();
    }
  }

  private rebuildEditLayer(): void {
    this.editLayer.clearLayers();
    if (this.mode !== 'edit') return;

    const selectedSet = new Set(this.editSelection.map(vertexKey));

    // Base editable polylines + wide invisible hit layer for 'add' sub-mode
    this.editWays.forEach((way) => {
      if (way.coords.length < 2) return;
      L.polyline(way.coords, {
        color: '#0B0C0E',
        weight: 6.5,
        opacity: 0.72,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(this.editLayer);

      L.polyline(way.coords, {
        color: this.editSubMode === 'add' ? '#A3E635' : '#FF5A1F',
        weight: 2.5,
        opacity: 0.9,
        dashArray: this.editSubMode === 'add' ? '5 4' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(this.editLayer);

      if (this.editSubMode === 'add') {
        const hitLine = L.polyline(way.coords, {
          color: '#FFFFFF',
          weight: 22,
          opacity: 0.01,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: true,
        });
        hitLine.on('click', (evt: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(evt);
          this.callbacks.onEditRouteInsert?.(evt.latlng.lat, evt.latlng.lng);
        });
        hitLine.addTo(this.editLayer);
      }
    });

    // Vertex markers for point & range editing
    const showVertices = this.editSubMode !== 'add';
    if (showVertices) {
      this.editWays.forEach((way, wayIdx) => {
        way.coords.forEach(([lat, lng], ptIdx) => {
          const ref: VertexRef = { wayIdx, ptIdx };
          const isSelected = selectedSet.has(vertexKey(ref));
          const isEndPoint = ptIdx === 0 || ptIdx === way.coords.length - 1;
          const marker = L.marker([lat, lng], {
            draggable: this.editSubMode === 'point' || isSelected,
            icon: createEditVertexIcon(isSelected, isEndPoint),
            zIndexOffset: isSelected ? 900 : 400 + (isEndPoint ? 40 : 0),
          });

          marker.on('click', (evt: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(evt);
            this.callbacks.onEditVertexClick?.(ref);
          });

          if (this.editSubMode === 'point') {
            marker.on('dragstart', () => {
              this.editDraggingMarker = true;
            });
            marker.on('drag', (evt: L.LeafletEvent) => {
              const pos = (evt.target as L.Marker).getLatLng();
              this.callbacks.onEditVertexMove?.(ref, pos.lat, pos.lng, false);
            });
            marker.on('dragend', (evt: L.DragEndEvent) => {
              const pos = (evt.target as L.Marker).getLatLng();
              this.editDraggingMarker = false;
              this.callbacks.onEditVertexMove?.(ref, pos.lat, pos.lng, true);
            });
          } else if (isSelected) {
            marker.on('dragstart', (evt: L.LeafletEvent) => {
              this.editDraggingMarker = true;
              this.rangeDragOrigin = (evt.target as L.Marker).getLatLng();
            });
            marker.on('drag', (evt: L.LeafletEvent) => {
              if (!this.rangeDragOrigin) return;
              const pos = (evt.target as L.Marker).getLatLng();
              this.callbacks.onEditRangeMove?.(
                pos.lat - this.rangeDragOrigin.lat,
                pos.lng - this.rangeDragOrigin.lng,
                false
              );
            });
            marker.on('dragend', (evt: L.DragEndEvent) => {
              const origin = this.rangeDragOrigin;
              const pos = (evt.target as L.Marker).getLatLng();
              this.rangeDragOrigin = null;
              this.editDraggingMarker = false;
              if (!origin) return;
              this.callbacks.onEditRangeMove?.(
                pos.lat - origin.lat,
                pos.lng - origin.lng,
                true
              );
            });
          }

          marker.addTo(this.editLayer);
        });
      });
    }

    // Group move handle at centroid when >= 1 vertices selected in range mode
    if (this.editSubMode === 'range' && this.editSelection.length > 0) {
      const centroid = getSelectionCentroid(this.editWays, this.editSelection);
      if (centroid) {
        const handle = L.marker(centroid, {
          draggable: true,
          icon: createRangeHandleIcon(this.editSelection.length),
          zIndexOffset: 1100,
        });
        handle.on('dragstart', (evt: L.LeafletEvent) => {
          this.editDraggingMarker = true;
          this.rangeDragOrigin = (evt.target as L.Marker).getLatLng();
        });
        handle.on('drag', (evt: L.LeafletEvent) => {
          if (!this.rangeDragOrigin) return;
          const pos = (evt.target as L.Marker).getLatLng();
          this.callbacks.onEditRangeMove?.(
            pos.lat - this.rangeDragOrigin.lat,
            pos.lng - this.rangeDragOrigin.lng,
            false
          );
        });
        handle.on('dragend', (evt: L.DragEndEvent) => {
          const origin = this.rangeDragOrigin;
          const pos = (evt.target as L.Marker).getLatLng();
          this.rangeDragOrigin = null;
          this.editDraggingMarker = false;
          if (!origin) return;
          this.callbacks.onEditRangeMove?.(
            pos.lat - origin.lat,
            pos.lng - origin.lng,
            true
          );
        });
        handle.addTo(this.editLayer);
      }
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
