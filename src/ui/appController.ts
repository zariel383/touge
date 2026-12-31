import {
  DEFAULT_ALGO_PARAMS,
  DEFAULT_GLOBAL_PARAMS,
  LOCATION_PRESETS,
  SAMPLE_WINDING_WAY,
  SURFACE_MU_PRESETS,
  VEHICLE_PRESET_ORDER,
  VEHICLE_PRESETS,
} from '../engine/presets';
import { analyzeWays } from '../engine/geometry';
import {
  calculateCornerPhysics,
  getColorForRadius,
  getCornerTactics,
} from '../engine/physics';
import {
  cloneRawWays,
  deleteVertices,
  findNearestPointOnWays,
  insertVertexOnSegment,
  moveVertex,
  moveVerticesByDelta,
  prepareEditableWays,
  selectVerticesInBounds,
  vertexKey,
  type VertexRef,
} from '../engine/routeEditor';
import type {
  AlgoParams,
  CornerPhysicsInput,
  CornerPhysicsResult,
  CornerProfile,
  DetectedCorner,
  HeatmapSegment,
  RawWay,
  RiderPosture,
  SavedSession,
} from '../engine/types';
import { MapController, type BasemapId, type EditSubMode, type MapMode } from '../map/mapController';
import { enrichCornersWithElevation } from '../services/elevation';
import {
  detectDeviceLabel,
  GoogleDriveSyncClient,
  isValidGoogleClientId,
  loadDriveConfig,
  recordTombstone,
  saveDriveAutoSync,
  saveDriveClientId,
  saveDrivePendingSync,
  saveDriveSyncMeta,
  type DriveConfig,
  type DriveSyncPayload,
  type DriveSyncStatus,
} from '../services/driveSync';
import { searchPlace, type GeocoderResult } from '../services/geocoder';
import { fetchOverpassByBounds } from '../services/overpass';
import {
  clearPinnedAlgo,
  clearPinnedPhysics,
  copyTextToClipboard,
  loadPinnedAlgo,
  loadPinnedPhysics,
  loadSavedSessionsWithReport,
  normalizeImportedBackup,
  persistSavedSessions,
  savePinnedAlgo,
  savePinnedPhysics,
} from '../services/storage';
import { BottomSheetController } from './bottomSheet';
import { GlossaryPopoverController, termHintButton, termLabel } from './glossary';
import { icon } from './icons';
import { renderGCircle, renderLeanCrossSection } from './visualizer';

type SectorTab = 'telemetry' | 'corners' | 'setup' | 'logs';
type CornerSortKey = 'r_asc' | 'id_asc' | 'angle_desc' | 'vref_asc';

const ROAD_FILTER_OPTIONS = [
  {
    value: 'trunk|trunk_link|primary|primary_link',
    label: '国道・主要幹線 (trunk / primary)',
  },
  {
    value: 'secondary|secondary_link|tertiary|tertiary_link',
    label: '県道・主要地方道 (secondary / tertiary)',
  },
  {
    value: 'unclassified',
    label: '一般道・林道クラス (unclassified)',
  },
  {
    value: 'residential',
    label: '生活道路 (residential)',
  },
];

const HANGOFF_PRESETS = [0, 8, 15, 25] as const;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(val: number, digits = 1): string {
  return Number.isFinite(val) ? val.toFixed(digits) : '--';
}

function profileLabel(profile: CornerProfile): string {
  if (profile === 'decreasing') return '複合・奥でキツい';
  if (profile === 'opening') return '開放・出口が緩い';
  return '一定R';
}

function sourceTypeLabel(sourceType: SavedSession['sourceType']): string {
  if (sourceType === 'overpass') return 'OSM';
  if (sourceType === 'trace') return 'TRACE';
  return 'SAMPLE';
}

function bottleneckLabel(b: CornerPhysicsResult['bottleneck']): string {
  if (b === 'friction') return 'FRICTION';
  if (b === 'bank') return 'BANK';
  return 'SIGHT';
}

export class CornerLabApp {
  private readonly root: HTMLElement;
  private map: MapController | null = null;
  private sheet: BottomSheetController | null = null;
  private glossary: GlossaryPopoverController | null = null;

  // Core data & analysis state
  private rawWays: RawWay[] = [];
  private segments: HeatmapSegment[] = [];
  private corners: DetectedCorner[] = [];
  private selectedCornerId: number | null = null;
  private sourceType: SavedSession['sourceType'] = 'sample';
  private overridesMap: Record<number, Partial<CornerPhysicsInput>> = {};

  // Parameters & persistence state
  private globalParams: CornerPhysicsInput = { ...DEFAULT_GLOBAL_PARAMS };
  private algo: AlgoParams = {
    ...DEFAULT_ALGO_PARAMS,
    roadFilters: [...DEFAULT_ALGO_PARAMS.roadFilters],
  };
  private physicsLocked = false;
  private physicsPinned = false;
  private algoLocked = false;
  private algoPinned = false;
  private savedSessions: SavedSession[] = [];
  private migratedFromV1Count = 0;
  private driveClient = new GoogleDriveSyncClient();
  private driveConfig: DriveConfig = loadDriveConfig();
  private driveStatus: DriveSyncStatus = 'disconnected';
  private driveErrorMsg = '';
  private driveSetupOpen = false;
  private driveAutoSyncTimer: number | null = null;

  // UI state
  private activeTab: SectorTab = 'telemetry';
  private showCenterRadius = false;
  private isReversed = false;
  private sortKey: CornerSortKey = 'r_asc';
  private vehicleDetailOpen = false;
  private basemap: BasemapId = 'dark';
  private mapMode: MapMode = 'normal';
  private traceCount = 0;
  private editSubMode: EditSubMode = 'point';
  private editSelection: VertexRef[] = [];
  private editUndoStack: RawWay[][] = [];
  private editRedoStack: RawWay[][] = [];
  private editBaseWays: RawWay[] | null = null;
  private editOriginalWays: RawWay[] | null = null;
  private editOriginalSourceType: SavedSession['sourceType'] | null = null;
  private pendingDeleteSessionId: string | null = null;
  private deleteConfirmTimer: number | null = null;
  private elevJobToken = 0;
  private searchTimer: number | null = null;
  private searchResults: GeocoderResult[] = [];
  private searchOpen = false;
  private modalOpen = false;
  private isOverpassLoading = false;

  // Frequently updated DOM references
  private mapEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private tabsEl!: HTMLElement;
  private modeBarEl!: HTMLElement;
  private zoomReadoutEl!: HTMLElement;
  private loadingEl!: HTMLElement;
  private loadingTitleEl!: HTMLElement;
  private loadingSubEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private searchClearEl!: HTMLButtonElement;
  private searchDropdownEl!: HTMLElement;
  private modalBackdropEl!: HTMLElement;
  private toastContainerEl!: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.restorePersistedState();
  }

  public mount(): void {
    this.buildShell();
    this.initMap();
    this.initBottomSheet();
    this.glossary = new GlossaryPopoverController(this.root);
    this.bindGlobalEvents();
    this.loadSampleData(true);
    this.renderModeBar();
    this.renderAll();
    if (this.migratedFromV1Count > 0) {
      this.toast(`旧v1データから ${this.migratedFromV1Count} 件のセッションを自動統合しました`, 'success');
    }
  }

  private restorePersistedState(): void {
    const pinnedPhys = loadPinnedPhysics();
    if (pinnedPhys) {
      this.globalParams = { ...DEFAULT_GLOBAL_PARAMS, ...pinnedPhys.params };
      this.physicsLocked = pinnedPhys.locked;
      this.physicsPinned = true;
    }

    const pinnedAlgo = loadPinnedAlgo();
    if (pinnedAlgo) {
      this.algo = {
        ...DEFAULT_ALGO_PARAMS,
        ...pinnedAlgo.algo,
        roadFilters: [...pinnedAlgo.algo.roadFilters],
      };
      this.algoLocked = pinnedAlgo.locked;
      this.algoPinned = true;
    }

    this.driveConfig = loadDriveConfig();
    const sessionReport = loadSavedSessionsWithReport();
    this.savedSessions = sessionReport.sessions;
    this.migratedFromV1Count = sessionReport.migratedFromV1Count;
    if (this.migratedFromV1Count > 0 && this.driveConfig.clientId) {
      this.driveConfig.pendingSync = true;
      saveDrivePendingSync(true);
    }
  }

  private buildShell(): void {
    const defaultPreset = LOCATION_PRESETS.okazaki;
    this.root.innerHTML = `
      <div class="cl-map-stage">
        <div id="cl-map" class="cl-map-canvas"></div>

        <!-- Floating Top Telemetry Stack (prevents mode bar overlap on wrap) -->
        <div class="cl-top-stack">
          <header class="cl-topbar">
            <div class="cl-bar-cluster cl-bar-cluster--primary">
              <div class="cl-brand">
                <span class="cl-brand-mark">${icon('brandLogo', 15)}</span>
                <span class="cl-brand-title">CORNERLAB</span>
                <span class="cl-brand-ver">v2</span>
              </div>

              <div class="cl-search-wrap">
                <span class="cl-search-icon">${icon('search', 14)}</span>
                <input
                  id="cl-search-input"
                  class="cl-search-input"
                  type="text"
                  placeholder="地名・峠名・座標 / Maps URL"
                  autocomplete="off"
                  aria-label="地名または座標を検索"
                />
                <button
                  id="cl-search-clear"
                  class="cl-search-clear cl-hidden"
                  type="button"
                  aria-label="検索をクリア"
                >${icon('close', 13)}</button>
                <div id="cl-search-dropdown" class="cl-search-dropdown cl-hidden" role="listbox"></div>
              </div>

              <button
                type="button"
                class="cl-tool-btn cl-tool-btn--icon"
                data-action="open-modal"
                title="計算式・前提条件・安全指針"
                aria-label="計算式・前提条件"
              >${icon('info', 15)}</button>
            </div>

            <div class="cl-bar-cluster cl-bar-cluster--modes">
              <button type="button" class="cl-tool-btn cl-tool-btn--primary" data-action="analyze-view">
                ${icon('target', 14)}<span>範囲解析</span>
              </button>
              <button type="button" class="cl-tool-btn" data-action="toggle-bbox" data-mode-btn="bbox">
                ${icon('boxSelect', 14)}<span>囲み選択</span>
              </button>
              <button type="button" class="cl-tool-btn" data-action="toggle-trace" data-mode-btn="trace">
                ${icon('penTrace', 14)}<span>手動解析</span>
              </button>
              <button type="button" class="cl-tool-btn" data-action="toggle-edit" data-mode-btn="edit">
                ${icon('edit', 14)}<span>ルート編集</span>
              </button>

              <select id="cl-basemap-select" class="cl-basemap-select" aria-label="背景地図">
                <option value="dark" selected>Dark</option>
                <option value="gsi_pale">地理院 淡色</option>
                <option value="gsi_photo">航空写真</option>
                <option value="osm">OSM</option>
              </select>

              <button type="button" class="cl-tool-btn cl-desktop-only" data-action="jump-preset" data-preset="toyohashi">
                ${icon('mapPin', 13)}<span>豊橋</span>
              </button>
              <button type="button" class="cl-tool-btn cl-desktop-only" data-action="jump-preset" data-preset="okazaki">
                ${icon('mapPin', 13)}<span>岡崎</span>
              </button>
            </div>
          </header>

          <!-- Mode Toolbar (BBox / Manual Trace) flows cleanly below topbar -->
          <div id="cl-mode-bar" class="cl-mode-bar cl-hidden"></div>
        </div>

        <!-- Bottom-left R Legend & Zoom Readout -->
        <div class="cl-map-legend" aria-label="曲率半径凡例">
          <span class="cl-legend-item"><span class="cl-legend-dot" style="background:#EF4444"></span>&lt;30m</span>
          <span class="cl-legend-item"><span class="cl-legend-dot" style="background:#FF5A1F"></span>30-59</span>
          <span class="cl-legend-item"><span class="cl-legend-dot" style="background:#F59E0B"></span>60-119</span>
          <span class="cl-legend-item"><span class="cl-legend-dot" style="background:#A3E635"></span>120+</span>
          <span id="cl-zoom-readout" class="cl-legend-zoom">Z${defaultPreset.zoom}</span>
        </div>

        <!-- Loading Overlay (Overpass only) -->
        <div id="cl-loading-overlay" class="cl-loading-overlay cl-hidden" role="status" aria-live="polite">
          <div class="cl-loading-box">
            <div class="cl-spinner"></div>
            <div id="cl-loading-title" class="cl-loading-title">道路データ取得中...</div>
            <div id="cl-loading-sub" class="cl-loading-sub">Overpass API</div>
          </div>
        </div>
      </div>

      <!-- Right Fixed Dock (Desktop) / 3-Snap Draggable Bottom Sheet (Mobile) -->
      <aside id="cl-dock" class="cl-dock" data-snap="peek" aria-label="テレメトリパネル">
        <div id="cl-sheet-handle" class="cl-sheet-handle" role="button" tabindex="0" aria-label="パネルの高さを切り替え">
          <span class="cl-sheet-grip"></span>
        </div>

        <section id="cl-hud" class="cl-hud"></section>

        <nav id="cl-tabs" class="cl-tabs" aria-label="セクションタブ"></nav>

        <div id="cl-dock-body" class="cl-dock-body"></div>
      </aside>

      <!-- Formula & Safety Modal -->
      <div id="cl-modal-backdrop" class="cl-modal-backdrop cl-hidden" role="dialog" aria-modal="true" aria-label="計算式と安全前提">
        ${this.buildFormulaModalHtml()}
      </div>

      <!-- Toast Stack -->
      <div id="cl-toast-container" class="cl-toast-container" aria-live="polite"></div>
    `;

    this.mapEl = this.q('#cl-map');
    this.hudEl = this.q('#cl-hud');
    this.bodyEl = this.q('#cl-dock-body');
    this.tabsEl = this.q('#cl-tabs');
    this.modeBarEl = this.q('#cl-mode-bar');
    this.zoomReadoutEl = this.q('#cl-zoom-readout');
    this.loadingEl = this.q('#cl-loading-overlay');
    this.loadingTitleEl = this.q('#cl-loading-title');
    this.loadingSubEl = this.q('#cl-loading-sub');
    this.searchInputEl = this.q('#cl-search-input') as HTMLInputElement;
    this.searchClearEl = this.q('#cl-search-clear') as HTMLButtonElement;
    this.searchDropdownEl = this.q('#cl-search-dropdown');
    this.modalBackdropEl = this.q('#cl-modal-backdrop');
    this.toastContainerEl = this.q('#cl-toast-container');
  }

  private q(selector: string): HTMLElement {
    const el = this.root.querySelector(selector);
    if (!el) throw new Error(`Missing required element: ${selector}`);
    return el as HTMLElement;
  }

  private initMap(): void {
    const preset = LOCATION_PRESETS.okazaki;
    this.map = new MapController(this.mapEl, {
      onCornerSelect: (id) => this.selectCorner(id, true),
      onBboxComplete: (bounds) => {
        this.setMapMode('normal');
        void this.fetchAndAnalyzeBounds(bounds);
      },
      onTracePointsChange: (count) => {
        this.traceCount = count;
        this.renderModeBar();
      },
      onZoomChange: (zoom) => {
        this.zoomReadoutEl.textContent = `Z${Math.round(zoom)}`;
      },
      onEditVertexClick: (ref) => this.handleEditVertexClick(ref),
      onEditVertexMove: (ref, lat, lng, isEnd) => this.handleEditVertexMove(ref, lat, lng, isEnd),
      onEditRouteInsert: (lat, lng) => this.handleEditRouteInsert(lat, lng),
      onEditRangeSelect: (bounds) => this.handleEditRangeSelect(bounds),
      onEditRangeMove: (dLat, dLng, isEnd) => this.handleEditRangeMove(dLat, dLng, isEnd),
    });
    this.map.setBasemap(this.basemap);
    this.map.setView([preset.lat, preset.lng], preset.zoom);
    this.map.renderPresetPins(LOCATION_PRESETS);
    this.zoomReadoutEl.textContent = `Z${Math.round(this.map.getZoom())}`;
  }

  private initBottomSheet(): void {
    const dockEl = this.q('#cl-dock');
    const handleEl = this.q('#cl-sheet-handle');
    this.sheet = new BottomSheetController({
      sheetEl: dockEl,
      handleEl,
      headerEl: this.hudEl,
      onSnapChange: () => {
        window.setTimeout(() => {
          this.map?.invalidateSize();
        }, 260);
      },
    });
  }

  private bindGlobalEvents(): void {
    // Delegated click handler
    this.root.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      // Close search dropdown on outside click
      if (!target.closest('.cl-search-wrap')) {
        this.closeSearchDropdown();
      }

      // Close modal on backdrop click
      if (target === this.modalBackdropEl) {
        this.setModalOpen(false);
        return;
      }

      const btn = target.closest('[data-action]') as HTMLElement | null;
      if (!btn) return;
      const action = btn.dataset.action;
      if (!action) return;
      this.handleAction(action, btn);
    });

    // Basemap switch
    const basemapSelect = this.q('#cl-basemap-select') as HTMLSelectElement;
    basemapSelect.addEventListener('change', () => {
      this.basemap = basemapSelect.value as BasemapId;
      this.map?.setBasemap(this.basemap);
    });

    // Search input debounced + Enter
    this.searchInputEl.addEventListener('input', () => {
      const q = this.searchInputEl.value.trim();
      this.searchClearEl.classList.toggle('cl-hidden', q.length === 0);
      if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
      if (q.length < 2) {
        this.closeSearchDropdown();
        return;
      }
      this.searchTimer = window.setTimeout(() => {
        void this.runSearch(q, false);
      }, 320);
    });

    this.searchInputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const q = this.searchInputEl.value.trim();
        if (q.length > 0) void this.runSearch(q, true);
      } else if (ev.key === 'Escape') {
        this.closeSearchDropdown();
      }
    });

    this.searchClearEl.addEventListener('click', () => {
      this.searchInputEl.value = '';
      this.searchClearEl.classList.add('cl-hidden');
      this.closeSearchDropdown();
      this.searchInputEl.focus();
    });

    // Delegated input handlers for sliders & textareas inside dock body
    this.bodyEl.addEventListener('input', (ev) => {
      const target = ev.target as HTMLInputElement | HTMLTextAreaElement | null;
      if (!target) return;

      if (target.dataset.paramKey) {
        this.handleParamInput(target);
      } else if (target.dataset.algoKey) {
        this.handleAlgoInput(target as HTMLInputElement);
      } else if (target.id === 'cl-corner-memo') {
        this.updateActiveParam('memo', target.value, false);
      }
    });

    this.bodyEl.addEventListener('change', (ev) => {
      const target = ev.target as HTMLInputElement | HTMLSelectElement | null;
      if (!target) return;

      if (target.id === 'cl-sort-select') {
        this.sortKey = target.value as CornerSortKey;
        this.renderActiveTab();
      } else if (target.id === 'cl-vehicle-preset') {
        this.applyVehiclePreset(target.value);
      } else if (target.dataset.toggleKey) {
        this.handleToggleChange(target as HTMLInputElement);
      } else if (target.id === 'cl-drive-autosync') {
        const checked = (target as HTMLInputElement).checked;
        this.driveConfig.autoSync = checked;
        saveDriveAutoSync(checked);
        this.toast(checked ? '自動同期を有効にしました' : '自動同期をオフにしました', 'info');
      } else if (target.dataset.roadFilter) {
        this.handleRoadFilterChange(target as HTMLInputElement);
      } else if (target.id === 'cl-import-file') {
        const input = target as HTMLInputElement;
        const file = input.files?.[0];
        if (file) void this.importBackupFile(file);
        input.value = '';
      }
    });

    this.bodyEl.addEventListener('submit', (ev) => {
      const form = ev.target as HTMLFormElement | null;
      if (form?.id === 'cl-save-session-form') {
        ev.preventDefault();
        const input = form.querySelector('#cl-session-name-input') as HTMLInputElement | null;
        this.saveCurrentSession(input?.value.trim() ?? '');
      } else if (form?.id === 'cl-drive-config-form') {
        ev.preventDefault();
        const input = form.querySelector('#cl-drive-client-id') as HTMLInputElement | null;
        const clientId = input?.value.trim() ?? '';
        this.driveConfig.clientId = clientId;
        saveDriveClientId(clientId);
        void this.connectAndSyncDrive();
      }
    });

    // Keyboard shortcuts (Escape / Undo / Redo / Delete in edit mode)
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && this.modalOpen) {
        this.setModalOpen(false);
        return;
      }
      const target = ev.target as HTMLElement | null;
      const isTextField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;
      if (this.mapMode === 'edit' && !isTextField) {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
          ev.preventDefault();
          this.undoEdit();
        } else if (
          (ev.ctrlKey || ev.metaKey) &&
          (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase() === 'z'))
        ) {
          ev.preventDefault();
          this.redoEdit();
        } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
          if (this.editSelection.length > 0) {
            ev.preventDefault();
            this.deleteSelectedEditVertices();
          }
        }
      }
    });
  }

  private handleAction(action: string, el: HTMLElement): void {
    switch (action) {
      case 'open-modal':
        this.setModalOpen(true);
        break;
      case 'close-modal':
        this.setModalOpen(false);
        break;
      case 'analyze-view': {
        if (!this.map) return;
        const b = this.map.getBounds();
        void this.fetchAndAnalyzeBounds(b);
        break;
      }
      case 'toggle-bbox':
        this.setMapMode(this.mapMode === 'bbox' ? 'normal' : 'bbox');
        break;
      case 'toggle-trace':
        this.setMapMode(this.mapMode === 'trace' ? 'normal' : 'trace');
        break;
      case 'toggle-edit':
        if (this.mapMode === 'edit') {
          this.finishRouteEdit();
        } else {
          this.enterRouteEdit();
        }
        break;
      case 'edit-submode': {
        const sub = el.dataset.submode as EditSubMode | undefined;
        if (sub && this.mapMode === 'edit') {
          this.editSubMode = sub;
          this.editSelection = [];
          this.map?.setEditSubMode(sub);
          this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
          this.renderModeBar();
        }
        break;
      }
      case 'edit-delete-selected':
        this.deleteSelectedEditVertices();
        break;
      case 'edit-undo':
        this.undoEdit();
        break;
      case 'edit-redo':
        this.redoEdit();
        break;
      case 'edit-cancel':
        this.cancelRouteEdit();
        break;
      case 'edit-done':
        this.finishRouteEdit();
        break;
      case 'cancel-mode':
        if (this.mapMode === 'edit') {
          this.cancelRouteEdit();
        } else {
          this.setMapMode('normal');
        }
        break;
      case 'trace-zoom':
        this.map?.zoomIn();
        break;
      case 'trace-undo':
        this.map?.undoTracePoint();
        break;
      case 'trace-calc':
        this.calculateManualTrace();
        break;
      case 'jump-preset': {
        const presetId = el.dataset.preset;
        const p = presetId ? LOCATION_PRESETS[presetId] : undefined;
        if (p && this.map) {
          this.map.setView([p.lat, p.lng], p.zoom);
          this.toast(`${p.shortName} エリアへ移動しました`, 'info');
        }
        break;
      }
      case 'select-search-result': {
        const idx = Number(el.dataset.idx);
        const r = this.searchResults[idx];
        if (r && this.map) {
          this.map.setView([r.lat, r.lng], Math.max(this.map.getZoom(), 15));
          this.closeSearchDropdown();
          this.searchInputEl.value = r.title;
          this.searchClearEl.classList.remove('cl-hidden');
          this.toast(`移動: ${r.title}`, 'info');
        }
        break;
      }
      case 'switch-tab': {
        const tab = el.dataset.tab as SectorTab | undefined;
        if (tab) {
          this.activeTab = tab;
          if (this.sheet?.isMobile() && this.sheet.getSnap() === 'peek') {
            this.sheet.setSnap('half');
          }
          this.renderTabs();
          this.renderActiveTab();
        }
        break;
      }
      case 'toggle-r-mode':
        this.showCenterRadius = !this.showCenterRadius;
        this.renderHud();
        break;
      case 'toggle-reverse':
        this.isReversed = !this.isReversed;
        this.refreshLiveTelemetry();
        this.renderActiveTab();
        this.toast(this.isReversed ? '進行方向を反転しました' : '通常の進行方向に戻しました', 'info');
        break;
      case 'select-corner': {
        const id = Number(el.dataset.cornerId);
        if (Number.isFinite(id)) this.selectCorner(id, true);
        break;
      }
      case 'reset-grade-dem': {
        const c = this.getSelectedCorner();
        if (c && c.autoGradePct !== null) {
          const demForward = c.autoGradePct;
          const demDisplay = this.isReversed ? -demForward : demForward;
          if (this.physicsLocked) {
            this.globalParams.gradePct = demForward;
            if (this.physicsPinned) {
              savePinnedPhysics(this.globalParams, this.physicsLocked);
            }
          }
          if (c.override && 'gradePct' in c.override) {
            const nextOverride = { ...c.override };
            delete nextOverride.gradePct;
            c.override = Object.keys(nextOverride).length > 0 ? nextOverride : null;
            if (c.override) this.overridesMap[c.id] = c.override;
            else delete this.overridesMap[c.id];
          }
          this.syncSliderElement('gradePct', demDisplay);
          this.refreshLiveTelemetry();
          this.toast(
            `DEM勾配 ${demDisplay >= 0 ? '+' : ''}${demDisplay.toFixed(1)}% に戻しました`,
            'info'
          );
        }
        break;
      }
      case 'toggle-physics-lock':
        this.physicsLocked = !this.physicsLocked;
        if (this.physicsPinned) savePinnedPhysics(this.globalParams, this.physicsLocked);
        this.renderActiveTab();
        this.toast(this.physicsLocked ? '物理パラメータを固定しました' : '物理パラメータ固定を解除しました', 'info');
        break;
      case 'pin-physics':
        this.physicsPinned = true;
        savePinnedPhysics(this.globalParams, this.physicsLocked);
        this.handleLocalSyncMutation(false);
        this.renderTabs();
        this.renderActiveTab();
        this.toast('現在の車両・ライダー設定を規定値として保存しました', 'success');
        break;
      case 'reset-physics':
        this.physicsPinned = false;
        this.physicsLocked = false;
        clearPinnedPhysics();
        this.globalParams = { ...DEFAULT_GLOBAL_PARAMS };
        this.overridesMap = {};
        for (const c of this.corners) c.override = null;
        this.renderHud();
        this.renderActiveTab();
        this.toast('物理設定を初期値にリセットしました', 'info');
        break;
      case 'toggle-algo-lock':
        this.algoLocked = !this.algoLocked;
        if (this.algoPinned) savePinnedAlgo(this.algo, this.algoLocked);
        this.renderActiveTab();
        break;
      case 'pin-algo':
        this.algoPinned = true;
        savePinnedAlgo(this.algo, this.algoLocked);
        this.handleLocalSyncMutation(false);
        this.renderTabs();
        this.renderActiveTab();
        this.toast('解析設定を規定値として保存しました', 'success');
        break;
      case 'reset-algo':
        this.algoPinned = false;
        this.algoLocked = false;
        clearPinnedAlgo();
        this.algo = {
          ...DEFAULT_ALGO_PARAMS,
          roadFilters: [...DEFAULT_ALGO_PARAMS.roadFilters],
        };
        this.runAnalysisAndRender();
        this.toast('解析設定を初期値にリセットしました', 'info');
        break;
      case 'set-posture': {
        const posture = el.dataset.posture as RiderPosture | undefined;
        if (posture) {
          this.updateActiveParam('posture', posture, true);
          this.renderActiveTab();
        }
        break;
      }
      case 'set-hangoff': {
        const val = Number(el.dataset.value);
        if (Number.isFinite(val)) {
          this.updateActiveParam('hangOffCm', val, true);
          this.renderActiveTab();
        }
        break;
      }
      case 'set-mu-preset': {
        const val = Number(el.dataset.value);
        if (Number.isFinite(val)) {
          this.updateActiveParam('mu', val, false);
          this.syncSliderElement('mu', val);
          this.syncMuPresetPills(val);
        }
        break;
      }
      case 'toggle-vehicle-detail':
        this.vehicleDetailOpen = !this.vehicleDetailOpen;
        this.renderActiveTab();
        break;
      case 'load-sample':
        this.loadSampleData(false);
        break;
      case 'copy-corners-json':
        void this.copyCornersJson();
        break;
      case 'load-session': {
        const id = el.dataset.sessionId;
        if (id) this.loadSessionById(id);
        break;
      }
      case 'delete-session': {
        const id = el.dataset.sessionId;
        if (id) this.handleTwoTapDeleteSession(id);
        break;
      }
      case 'export-sessions':
        this.exportSessionsJson();
        break;
      case 'trigger-import': {
        const fileInput = this.bodyEl.querySelector('#cl-import-file') as HTMLInputElement | null;
        fileInput?.click();
        break;
      }
      case 'drive-sync-now':
        void this.syncDriveNow(false);
        break;
      case 'drive-reconnect-sync':
        void this.connectAndSyncDrive();
        break;
      case 'drive-disconnect':
        this.driveClient.disconnect();
        this.driveStatus = 'disconnected';
        this.driveErrorMsg = '';
        this.renderTabs();
        if (this.activeTab === 'logs') this.renderActiveTab();
        this.toast('Google ドライブから切断しました', 'info');
        break;
      case 'toggle-drive-setup':
        this.driveSetupOpen = !this.driveSetupOpen;
        if (this.activeTab === 'logs') this.renderActiveTab();
        break;
      default:
        break;
    }
  }

  private enterRouteEdit(): void {
    if (this.rawWays.length === 0) {
      this.toast('先に道路を解析するかテスト峠データを読み込んでください', 'warn');
      return;
    }
    this.editOriginalWays = cloneRawWays(this.rawWays);
    this.editOriginalSourceType = this.sourceType;
    this.rawWays = prepareEditableWays(this.rawWays, this.sourceType === 'trace');
    this.editBaseWays = null;
    this.editUndoStack = [];
    this.editRedoStack = [];
    this.editSelection = [];
    this.editSubMode = 'point';
    this.setMapMode('edit');
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.toast('ルート編集モード: ポイント移動・消去 / 追加 / 範囲一括操作', 'info');
  }

  private pushEditUndo(snapshot: RawWay[]): void {
    this.editUndoStack.push(cloneRawWays(snapshot));
    if (this.editUndoStack.length > 40) {
      this.editUndoStack.shift();
    }
    this.editRedoStack = [];
  }

  private handleEditVertexClick(ref: VertexRef): void {
    const key = vertexKey(ref);
    const exists = this.editSelection.some((s) => vertexKey(s) === key);
    if (exists) {
      this.editSelection = this.editSelection.filter((s) => vertexKey(s) !== key);
    } else {
      this.editSelection = [...this.editSelection, ref];
    }
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.renderModeBar();
  }

  private handleEditVertexMove(ref: VertexRef, lat: number, lng: number, isEnd: boolean): void {
    if (!this.editBaseWays) {
      this.editBaseWays = cloneRawWays(this.rawWays);
    }
    const nextWays = moveVertex(this.editBaseWays, ref, lat, lng);
    this.rawWays = nextWays;
    this.runAnalysisAndRender();
    if (isEnd) {
      this.pushEditUndo(this.editBaseWays);
      this.editBaseWays = null;
      this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
      this.renderModeBar();
    }
  }

  private handleEditRouteInsert(lat: number, lng: number): void {
    const hit = findNearestPointOnWays(this.rawWays, lat, lng, 60);
    if (!hit) {
      this.toast('ルート線上の近くをタップして頂点を追加してください', 'warn');
      return;
    }
    this.pushEditUndo(this.rawWays);
    this.rawWays = insertVertexOnSegment(this.rawWays, hit.wayIdx, hit.segIdx, hit.lat, hit.lng);
    this.editSelection = [{ wayIdx: hit.wayIdx, ptIdx: hit.segIdx + 1 }];
    this.runAnalysisAndRender();
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.renderModeBar();
    this.toast('ルート上に頂点を追加しました', 'success');
  }

  private handleEditRangeSelect(bounds: {
    south: number;
    west: number;
    north: number;
    east: number;
  }): void {
    this.editSelection = selectVerticesInBounds(this.rawWays, bounds);
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.renderModeBar();
    if (this.editSelection.length > 0) {
      this.toast(`${this.editSelection.length} 点を範囲選択しました（ハンドルで移動 / 削除可）`, 'info');
    } else {
      this.toast('選択範囲内にポイントが見つかりませんでした', 'warn');
    }
  }

  private handleEditRangeMove(dLat: number, dLng: number, isEnd: boolean): void {
    if (this.editSelection.length === 0) return;
    if (!this.editBaseWays) {
      this.editBaseWays = cloneRawWays(this.rawWays);
    }
    const nextWays = moveVerticesByDelta(this.editBaseWays, this.editSelection, dLat, dLng);
    this.rawWays = nextWays;
    this.runAnalysisAndRender();
    if (isEnd) {
      this.pushEditUndo(this.editBaseWays);
      this.editBaseWays = null;
      this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
      this.renderModeBar();
    }
  }

  private deleteSelectedEditVertices(): void {
    if (this.editSelection.length === 0) {
      this.toast('削除するポイントを選択してください', 'warn');
      return;
    }
    const count = this.editSelection.length;
    this.pushEditUndo(this.rawWays);
    this.rawWays = deleteVertices(this.rawWays, this.editSelection);
    this.editSelection = [];
    this.runAnalysisAndRender();
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.renderModeBar();
    this.toast(`${count} 点を削除しました`, 'info');
  }

  private undoEdit(): void {
    const prev = this.editUndoStack.pop();
    if (!prev) return;
    this.editRedoStack.push(cloneRawWays(this.rawWays));
    this.rawWays = prev;
    this.editSelection = [];
    this.editBaseWays = null;
    this.runAnalysisAndRender();
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.renderModeBar();
  }

  private redoEdit(): void {
    const next = this.editRedoStack.pop();
    if (!next) return;
    this.editUndoStack.push(cloneRawWays(this.rawWays));
    this.rawWays = next;
    this.editSelection = [];
    this.editBaseWays = null;
    this.runAnalysisAndRender();
    this.map?.renderEditState(this.rawWays, this.editSelection, this.editSubMode);
    this.renderModeBar();
  }

  private cancelRouteEdit(): void {
    if (this.editOriginalWays) {
      this.rawWays = this.editOriginalWays;
    }
    if (this.editOriginalSourceType) {
      this.sourceType = this.editOriginalSourceType;
    }
    this.editOriginalWays = null;
    this.editOriginalSourceType = null;
    this.editBaseWays = null;
    this.editUndoStack = [];
    this.editRedoStack = [];
    this.editSelection = [];
    this.setMapMode('normal');
    this.runAnalysisAndRender();
    this.toast('ルート編集をキャンセルしました', 'info');
  }

  private finishRouteEdit(): void {
    this.editOriginalWays = null;
    this.editOriginalSourceType = null;
    this.editBaseWays = null;
    this.editUndoStack = [];
    this.editRedoStack = [];
    this.editSelection = [];
    this.setMapMode('normal');
    this.runAnalysisAndRender();
    void this.runElevationEnrichment();
    this.toast(`ルート編集を確定しました（${this.corners.length} コーナー）`, 'success');
  }

  private setMapMode(mode: MapMode): void {
    this.glossary?.hide();
    this.mapMode = mode;
    this.map?.setMode(mode);
    this.mapEl.classList.toggle('is-bbox-mode', mode === 'bbox');
    this.mapEl.classList.toggle('is-trace-mode', mode === 'trace');
    this.mapEl.classList.toggle('is-edit-mode', mode === 'edit');

    this.root.querySelectorAll('[data-mode-btn]').forEach((btn) => {
      const targetMode = (btn as HTMLElement).dataset.modeBtn;
      btn.classList.toggle('cl-tool-btn--active', targetMode === mode);
    });

    if (mode !== 'trace') {
      this.map?.clearTrace();
      this.traceCount = 0;
    }
    this.renderModeBar();
  }

  private renderModeBar(): void {
    if (this.mapMode === 'normal') {
      this.modeBarEl.classList.add('cl-hidden');
      this.modeBarEl.innerHTML = '';
      return;
    }

    this.modeBarEl.classList.remove('cl-hidden');
    if (this.mapMode === 'bbox') {
      this.modeBarEl.innerHTML = `
        <span class="cl-mode-badge">${icon('boxSelect', 14)}囲み選択</span>
        <span class="cl-mode-count">地図上をドラッグして解析範囲を指定</span>
        <button type="button" class="cl-tool-btn" data-action="cancel-mode">
          ${icon('close', 13)}<span>キャンセル</span>
        </button>
      `;
      return;
    }

    if (this.mapMode === 'edit') {
      const selCount = this.editSelection.length;
      const canUndo = this.editUndoStack.length > 0;
      const canRedo = this.editRedoStack.length > 0;
      this.modeBarEl.innerHTML = `
        <span class="cl-mode-badge">${icon('edit', 14)}ルート編集</span>
        <div class="cl-mode-seg">
          <button type="button" class="cl-tool-btn ${this.editSubMode === 'point' ? 'cl-tool-btn--active' : ''}" data-action="edit-submode" data-submode="point">
            ${icon('cursor', 13)}<span>ポイント</span>
          </button>
          <button type="button" class="cl-tool-btn ${this.editSubMode === 'add' ? 'cl-tool-btn--active' : ''}" data-action="edit-submode" data-submode="add">
            ${icon('plus', 13)}<span>追加</span>
          </button>
          <button type="button" class="cl-tool-btn ${this.editSubMode === 'range' ? 'cl-tool-btn--active' : ''}" data-action="edit-submode" data-submode="range">
            ${icon('boxSelect', 13)}<span>範囲</span>
          </button>
        </div>
        <span class="cl-mode-count">${selCount > 0 ? `選択 ${selCount}点` : this.editSubMode === 'add' ? '線上タップで追加' : this.editSubMode === 'range' ? 'ドラッグで範囲選択' : 'ドラッグで移動'}</span>
        <button type="button" class="cl-tool-btn ${selCount > 0 ? 'cl-tool-btn--danger' : ''}" data-action="edit-delete-selected" ${selCount === 0 ? 'disabled' : ''}>
          ${icon('trash', 13)}<span>削除</span>
        </button>
        <button type="button" class="cl-tool-btn cl-tool-btn--icon" data-action="edit-undo" title="元に戻す (Ctrl+Z)" ${!canUndo ? 'disabled' : ''}>
          ${icon('undo', 13)}
        </button>
        <button type="button" class="cl-tool-btn cl-tool-btn--icon" data-action="edit-redo" title="やり直す (Ctrl+Y)" ${!canRedo ? 'disabled' : ''}>
          ${icon('redo', 13)}
        </button>
        <button type="button" class="cl-tool-btn cl-tool-btn--primary" data-action="edit-done">
          ${icon('check', 13)}<span>完了</span>
        </button>
        <button type="button" class="cl-tool-btn" data-action="edit-cancel">
          ${icon('close', 13)}<span>破棄</span>
        </button>
      `;
      return;
    }

    this.modeBarEl.innerHTML = `
      <span class="cl-mode-badge">${icon('penTrace', 14)}手動解析</span>
      <span class="cl-mode-count">${this.traceCount} 点</span>
      <button type="button" class="cl-tool-btn" data-action="trace-zoom" title="ズーム拡大 (最大Z21)">
        ${icon('zoomIn', 13)}<span>Z+</span>
      </button>
      <button type="button" class="cl-tool-btn cl-tool-btn--primary" data-action="trace-calc">
        ${icon('check', 13)}<span>計算</span>
      </button>
      <button type="button" class="cl-tool-btn" data-action="trace-undo">
        ${icon('undo', 13)}<span>戻す</span>
      </button>
      <button type="button" class="cl-tool-btn" data-action="cancel-mode">
        ${icon('close', 13)}<span>終了</span>
      </button>
    `;
  }

  private setModalOpen(open: boolean): void {
    if (open) this.glossary?.hide();
    this.modalOpen = open;
    this.modalBackdropEl.classList.toggle('cl-hidden', !open);
  }

  private setLoading(visible: boolean, title = '道路データ取得中...', sub = 'Overpass API'): void {
    this.isOverpassLoading = visible;
    this.loadingEl.classList.toggle('cl-hidden', !visible);
    this.loadingTitleEl.textContent = title;
    this.loadingSubEl.textContent = sub;
  }

  private async runSearch(query: string, autoJumpIfSingle: boolean): Promise<void> {
    try {
      const results = await searchPlace(query);
      this.searchResults = results;
      this.searchOpen = true;
      if (autoJumpIfSingle && results.length > 0 && results[0].source === 'coord') {
        const r = results[0];
        this.map?.setView([r.lat, r.lng], Math.max(this.map.getZoom(), 16));
        this.closeSearchDropdown();
        this.toast(`座標へ移動: ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`, 'info');
        return;
      }
      this.renderSearchDropdown();
    } catch {
      this.searchResults = [];
      this.renderSearchDropdown();
    }
  }

  private renderSearchDropdown(): void {
    if (!this.searchOpen) {
      this.searchDropdownEl.classList.add('cl-hidden');
      return;
    }
    this.searchDropdownEl.classList.remove('cl-hidden');
    if (this.searchResults.length === 0) {
      this.searchDropdownEl.innerHTML = `<div class="cl-search-empty">該当する地点が見つかりません</div>`;
      return;
    }
    this.searchDropdownEl.innerHTML = this.searchResults
      .map(
        (r, i) => `
        <button type="button" class="cl-search-item" data-action="select-search-result" data-idx="${i}">
          <span class="cl-search-item-title">${escapeHtml(r.title)}</span>
          <span class="cl-search-item-src">${escapeHtml(r.source)}</span>
        </button>
      `
      )
      .join('');
  }

  private closeSearchDropdown(): void {
    this.searchOpen = false;
    this.searchDropdownEl.classList.add('cl-hidden');
  }

  private async fetchAndAnalyzeBounds(bounds: {
    south: number;
    west: number;
    north: number;
    east: number;
  }): Promise<void> {
    if (this.isOverpassLoading) return;
    if (this.algo.roadFilters.length === 0) {
      this.toast('道路種別を1つ以上選択してください', 'warn');
      return;
    }

    this.setLoading(true, 'Overpass APIから道路を取得中...', '最大16秒 / 3ミラー自動切替');
    try {
      const ways = await fetchOverpassByBounds(bounds, this.algo.roadFilters, (title, sub) => {
        this.loadingTitleEl.textContent = title;
        this.loadingSubEl.textContent = sub;
      });
      if (ways.length === 0) {
        this.toast('指定範囲に対象道路が見つかりませんでした', 'warn');
        return;
      }
      this.rawWays = ways;
      this.sourceType = 'overpass';
      this.overridesMap = {};
      this.runAnalysisAndRender();
      this.toast(`${ways.length} 本の道路から ${this.corners.length} コーナーを検出`, 'success');
      void this.runElevationEnrichment();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '道路取得に失敗しました';
      this.toast(msg, 'error');
    } finally {
      this.setLoading(false);
    }
  }

  private calculateManualTrace(): void {
    const pts = this.map?.getTracePoints() ?? [];
    if (pts.length < 3) {
      this.toast('3点以上打ってから計算してください', 'warn');
      return;
    }
    const traceWay: RawWay = {
      id: `manual-${Date.now()}`,
      name: `手動トレース (${pts.length}点)`,
      highway: 'manual',
      coords: pts,
    };
    this.rawWays = [traceWay];
    this.sourceType = 'trace';
    this.overridesMap = {};
    this.runAnalysisAndRender();
    this.setMapMode('normal');
    if (this.corners.length === 0) {
      this.toast('曲率閾値を超えるコーナーが検出されませんでした', 'warn');
    } else {
      this.toast(`手動トレースから ${this.corners.length} コーナーを検出`, 'success');
      void this.runElevationEnrichment();
    }
  }

  private loadSampleData(silent: boolean): void {
    this.rawWays = [SAMPLE_WINDING_WAY];
    this.sourceType = 'sample';
    this.overridesMap = {};
    this.runAnalysisAndRender();
    if (this.map && SAMPLE_WINDING_WAY.coords.length > 0) {
      const mid = SAMPLE_WINDING_WAY.coords[Math.floor(SAMPLE_WINDING_WAY.coords.length / 2)];
      this.map.setView([mid[0], mid[1]], 15);
    }
    if (!silent) {
      this.toast('テスト峠データ（額田模擬）を読み込みました', 'success');
    }
    void this.runElevationEnrichment();
  }

  private runAnalysisAndRender(): void {
    const result = analyzeWays(
      this.rawWays,
      this.algo,
      this.sourceType === 'trace',
      this.overridesMap
    );
    this.segments = result.segments;
    this.corners = result.corners;

    if (this.corners.length > 0) {
      const stillExists = this.corners.some((c) => c.id === this.selectedCornerId);
      if (!stillExists) this.selectedCornerId = this.corners[0].id;
    } else {
      this.selectedCornerId = null;
    }

    this.map?.renderAnalysis(this.segments, this.corners, this.selectedCornerId);
    this.renderAll();
  }

  private async runElevationEnrichment(): Promise<void> {
    if (this.corners.length === 0) return;
    const token = ++this.elevJobToken;
    try {
      const enriched = await enrichCornersWithElevation(
        this.corners,
        () => token !== this.elevJobToken
      );
      if (token !== this.elevJobToken) return;
      if (enriched > 0) {
        this.renderHud();
        this.renderActiveTab();
      }
    } catch {
      // Elevation enrichment is non-fatal
    }
  }

  private getSelectedCorner(): DetectedCorner | null {
    if (this.selectedCornerId === null) return null;
    return this.corners.find((c) => c.id === this.selectedCornerId) ?? null;
  }

  private getEffectiveParams(corner: DetectedCorner | null): CornerPhysicsInput {
    const base: CornerPhysicsInput = { ...this.globalParams };
    if (!corner) return base;

    // Apply OSM laneWidth / mu hints only when not overridden manually and not physics-locked
    if (!this.physicsLocked && corner.osmAttrs) {
      if (corner.osmAttrs.estimatedLaneWidthM !== undefined) {
        base.laneWidthM = corner.osmAttrs.estimatedLaneWidthM;
      }
      if (corner.osmAttrs.estimatedMuHint !== undefined) {
        base.mu = corner.osmAttrs.estimatedMuHint;
      }
    }

    // Apply DEM auto grade unless physics-locked or manually overridden
    if (!this.physicsLocked && corner.autoGradePct !== null) {
      base.gradePct = corner.autoGradePct;
    }

    if (corner.override) {
      Object.assign(base, corner.override);
    }

    // Apply direction reversal to road grade sign
    if (this.isReversed) {
      base.gradePct = -base.gradePct;
    }

    return base;
  }

  private getActiveProfile(corner: DetectedCorner): CornerProfile {
    return this.isReversed ? corner.profileReverse : corner.profileForward;
  }

  private getActiveDirection(corner: DetectedCorner): '左' | '右' {
    if (!this.isReversed) return corner.direction;
    return corner.direction === '左' ? '右' : '左';
  }

  private computeCornerResult(corner: DetectedCorner): {
    params: CornerPhysicsInput;
    result: CornerPhysicsResult;
  } {
    const params = this.getEffectiveParams(corner);
    const result = calculateCornerPhysics(corner.rRep, params, corner.totalAngleDeg);
    return { params, result };
  }

  private selectCorner(id: number, panToCorner: boolean): void {
    this.selectedCornerId = id;
    const corner = this.getSelectedCorner();
    this.map?.updateSelectedCorner(this.corners, id);
    if (panToCorner && corner && this.map) {
      this.map.panTo([corner.apexLat, corner.apexLng], true);
    }
    this.renderHud();
    if (this.activeTab === 'telemetry' || this.activeTab === 'corners') {
      this.renderActiveTab();
    }
  }

  private updateActiveParam<K extends keyof CornerPhysicsInput>(
    key: K,
    value: CornerPhysicsInput[K],
    applyToGlobal: boolean
  ): void {
    // Store reverse-unflipped grade when editing gradePct
    const corner = this.getSelectedCorner();
    const isGlobalKey = applyToGlobal || this.physicsLocked || !corner;
    const storeVal =
      key === 'gradePct' && this.isReversed && typeof value === 'number'
        ? (-value as CornerPhysicsInput[K])
        : value;

    if (isGlobalKey) {
      this.globalParams[key] = storeVal;
      if (this.physicsPinned) {
        savePinnedPhysics(this.globalParams, this.physicsLocked);
      }
      // Clear corner override for this key so global/locked edits always take effect
      if (corner && corner.override && key in corner.override) {
        const nextOverride = { ...corner.override };
        delete nextOverride[key];
        corner.override = Object.keys(nextOverride).length > 0 ? nextOverride : null;
        if (corner.override) this.overridesMap[corner.id] = corner.override;
        else delete this.overridesMap[corner.id];
      }
    } else if (corner) {
      const nextOverride: Partial<CornerPhysicsInput> = {
        ...(corner.override ?? {}),
        [key]: storeVal,
      };
      corner.override = nextOverride;
      this.overridesMap[corner.id] = nextOverride;
    }

    this.refreshLiveTelemetry();
  }

  private handleParamInput(el: HTMLInputElement | HTMLTextAreaElement): void {
    const key = el.dataset.paramKey as keyof CornerPhysicsInput | undefined;
    if (!key) return;
    const raw = Number(el.value);
    if (!Number.isFinite(raw)) return;
    const isGlobal = el.dataset.scope === 'global';

    this.updateActiveParam(key, raw as CornerPhysicsInput[typeof key], isGlobal);

    const readout = this.bodyEl.querySelector(`[data-readout="${key}"]`);
    if (readout) {
      readout.textContent = this.formatParamReadout(key, raw);
    }
    if (key === 'mu') {
      this.syncMuPresetPills(raw);
    }
  }

  private syncMuPresetPills(val: number): void {
    this.bodyEl.querySelectorAll('[data-action="set-mu-preset"]').forEach((btn) => {
      const bVal = Number((btn as HTMLElement).dataset.value);
      btn.classList.toggle('is-active', Number.isFinite(bVal) && Math.abs(bVal - val) < 0.005);
    });
  }

  private handleToggleChange(el: HTMLInputElement): void {
    const key = el.dataset.toggleKey as 'useOutInOutLine' | 'applySightCap' | undefined;
    if (!key) return;
    const isGlobal = el.dataset.scope === 'global';
    this.updateActiveParam(key, el.checked, isGlobal);
  }

  private handleAlgoInput(el: HTMLInputElement): void {
    const key = el.dataset.algoKey as 'resampleStepM' | 'smoothWindow' | 'maxCornerR' | undefined;
    if (!key) return;
    const raw = Number(el.value);
    if (!Number.isFinite(raw)) return;
    this.algo[key] = raw;
    if (this.algoPinned) savePinnedAlgo(this.algo, this.algoLocked);

    const readout = this.bodyEl.querySelector(`[data-algo-readout="${key}"]`);
    if (readout) {
      readout.textContent =
        key === 'smoothWindow' ? `${Math.round(raw)} pt` : `${Math.round(raw)} m`;
    }
    this.runAnalysisAndRender();
  }

  private handleRoadFilterChange(el: HTMLInputElement): void {
    const val = el.dataset.roadFilter;
    if (!val) return;
    if (el.checked) {
      if (!this.algo.roadFilters.includes(val)) this.algo.roadFilters.push(val);
    } else {
      this.algo.roadFilters = this.algo.roadFilters.filter((f) => f !== val);
    }
    if (this.algoPinned) savePinnedAlgo(this.algo, this.algoLocked);
  }

  private applyVehiclePreset(presetId: string): void {
    const preset = VEHICLE_PRESETS[presetId];
    if (!preset) return;
    this.globalParams = {
      ...this.globalParams,
      ...preset,
    };
    if (this.physicsPinned) savePinnedPhysics(this.globalParams, this.physicsLocked);
    this.renderHud();
    this.renderActiveTab();
    this.toast(`車両プリセット適用: ${preset.label}`, 'info');
  }

  private syncSliderElement(key: keyof CornerPhysicsInput, val: number): void {
    const slider = this.bodyEl.querySelector(`[data-param-key="${key}"]`) as HTMLInputElement | null;
    if (slider) slider.value = String(val);
    const readout = this.bodyEl.querySelector(`[data-readout="${key}"]`);
    if (readout) readout.textContent = this.formatParamReadout(key, val);
  }

  private formatParamReadout(key: keyof CornerPhysicsInput, val: number): string {
    switch (key) {
      case 'cantDeg':
        return `${val >= 0 ? '+' : ''}${val.toFixed(1)}°`;
      case 'gradePct':
        return `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
      case 'mu':
        return val.toFixed(2);
      case 'sightDistanceM':
        return `${Math.round(val)} m`;
      case 'laneWidthM':
        return `${val.toFixed(1)} m`;
      case 'safetyFactor':
        return `${Math.round(val * 100)}%`;
      case 'heightCm':
      case 'hangOffCm':
        return `${Math.round(val)} cm`;
      case 'weightKg':
      case 'gearWeightKg':
      case 'bikeWeightKg':
        return `${Math.round(val)} kg`;
      case 'bikeCgHeightM':
      case 'seatHeightM':
        return `${val.toFixed(2)} m`;
      case 'wheelbaseM':
        return `${val.toFixed(3)} m`;
      case 'frontWeightRatio':
        return `${Math.round(val * 100)}%`;
      case 'rearTireWidthMm':
        return `${Math.round(val)} mm`;
      case 'bankLimitDeg':
        return `${Math.round(val)}°`;
      case 'approachSpeedKmh':
        return `${Math.round(val)} km/h`;
      case 'reactionTimeSec':
        return `${val.toFixed(2)} s`;
      default:
        return String(val);
    }
  }

  private refreshLiveTelemetry(): void {
    this.renderHud();
    const corner = this.getSelectedCorner();
    if (!corner) return;
    const { params, result } = this.computeCornerResult(corner);

    const leanSvg = this.bodyEl.querySelector('#cl-viz-lean') as SVGSVGElement | null;
    const gSvg = this.bodyEl.querySelector('#cl-viz-gcircle') as SVGSVGElement | null;
    if (leanSvg) renderLeanCrossSection(leanSvg, params, result);
    if (gSvg) renderGCircle(gSvg, params, result);

    const tacticsEl = this.bodyEl.querySelector('#cl-tactics-box');
    if (tacticsEl) {
      tacticsEl.innerHTML = this.buildTacticsHtml(corner, params, result);
    }

    const derivedEl = this.bodyEl.querySelector('#cl-rider-derived');
    if (derivedEl) {
      derivedEl.innerHTML = this.buildDerivedRiderCells(result);
    }
  }

  private renderAll(): void {
    this.renderHud();
    this.renderTabs();
    this.renderActiveTab();
  }

  private renderHud(): void {
    const corner = this.getSelectedCorner();
    if (!corner) {
      this.hudEl.innerHTML = `
        <div class="cl-hud-top">
          <div class="cl-hud-id-group">
            <span class="cl-corner-pill cl-corner-pill--empty">NO CORNER</span>
            <div class="cl-hud-road">
              <div class="cl-hud-road-name">コーナー未検出</div>
              <div class="cl-hud-road-meta">範囲解析・手動解析・テストデータ読込を実行</div>
            </div>
          </div>
        </div>
        <div class="cl-hud-metrics">
          <div class="cl-metric-cell"><div class="cl-metric-label">R</div><div class="cl-metric-val">--</div></div>
          <div class="cl-metric-cell"><div class="cl-metric-label">v_ref</div><div class="cl-metric-val">--</div></div>
          <div class="cl-metric-cell"><div class="cl-metric-label">v_lim</div><div class="cl-metric-val">--</div></div>
          <div class="cl-metric-cell"><div class="cl-metric-label">v_sight</div><div class="cl-metric-val">--</div></div>
        </div>
      `;
      return;
    }

    const { params, result } = this.computeCornerResult(corner);
    const displayR = this.showCenterRadius ? corner.rRep : result.effectiveRadiusM;
    const rColor = getColorForRadius(corner.rMin);
    const dir = this.getActiveDirection(corner);
    const prof = this.getActiveProfile(corner);

    const gradePct = params.gradePct;
    const gradeChipClass =
      gradePct <= -2.5 ? 'cl-chip--red' : gradePct >= 2.5 ? 'cl-chip--lime' : '';
    const gradeText =
      Math.abs(gradePct) < 0.25
        ? '平坦 0.0%'
        : gradePct > 0
          ? `上り +${gradePct.toFixed(1)}%`
          : `下り ${gradePct.toFixed(1)}%`;

    const maxAxisSpeed = Math.max(1, result.vMuKmh, result.vBankKmh, result.vSightKmh);
    const muPct = Math.min(100, (result.vMuKmh / maxAxisSpeed) * 100);
    const bankPct = Math.min(100, (result.vBankKmh / maxAxisSpeed) * 100);
    const sightPct = Math.min(100, (result.vSightKmh / maxAxisSpeed) * 100);

    const vRefColor =
      result.bottleneck === 'friction'
        ? 'cl-metric-val--red'
        : result.bottleneck === 'bank'
          ? 'cl-metric-val--amber'
          : 'cl-metric-val--orange';

    this.hudEl.innerHTML = `
      <div class="cl-hud-top">
        <div class="cl-hud-id-group">
          <span class="cl-corner-pill" style="border-color:${rColor};color:${rColor}">C-${String(corner.id).padStart(2, '0')}</span>
          <div class="cl-hud-road">
            <div class="cl-hud-road-name">${escapeHtml(corner.wayName || '無名の道路')}</div>
            <div class="cl-hud-road-meta">
              <span>${dir} ${Math.round(corner.totalAngleDeg)}°</span>
              <span>${profileLabel(prof)}</span>
              <span class="cl-chip ${gradeChipClass}" style="padding:0 4px;font-size:9px">${gradeText}</span>
            </div>
          </div>
        </div>
        <div class="cl-hud-actions">
          <span class="cl-bottleneck-chip cl-bottleneck-chip--${result.bottleneck}">${bottleneckLabel(result.bottleneck)}</span>
          <button
            type="button"
            class="cl-mini-btn ${this.isReversed ? 'is-active' : ''}"
            data-action="toggle-reverse"
            title="進行方向を反転"
          >${icon('swap', 12)}<span>反転</span></button>
        </div>
      </div>

      <div class="cl-hud-metrics">
        <div class="cl-metric-cell">
          <div class="cl-metric-label">
            <span>${termLabel(this.showCenterRadius ? 'r_rep' : 'r_eff', this.showCenterRadius ? 'R_rep' : 'R_eff')}</span>
            <button type="button" class="cl-r-toggle" data-action="toggle-r-mode" title="代表R / 有効R切替">
              ${this.showCenterRadius ? 'CTR' : 'EFF'}
            </button>
          </div>
          <div class="cl-metric-val" style="color:${rColor}">${fmt(displayR, 0)}<span class="cl-metric-unit">m</span></div>
        </div>

        <div class="cl-metric-cell cl-metric-cell--primary">
          <div class="cl-metric-label"><span>${termLabel('v_ref', 'v_ref')}</span><span>${Math.round(params.safetyFactor * 100)}%</span></div>
          <div class="cl-metric-val ${vRefColor}">${fmt(result.vRefKmh, 0)}<span class="cl-metric-unit">km/h</span></div>
        </div>

        <div class="cl-metric-cell">
          <div class="cl-metric-label"><span>${termLabel('v_lim', 'v_lim')}</span><span>PHYS</span></div>
          <div class="cl-metric-val">${fmt(result.vLimKmh, 0)}<span class="cl-metric-unit">km/h</span></div>
        </div>

        <div class="cl-metric-cell">
          <div class="cl-metric-label"><span>${termLabel('d_brk', 'd_brk')}</span><span>${fmt(result.vSightKmh, 0)}k</span></div>
          <div class="cl-metric-val ${result.brakingStartDistM > 35 ? 'cl-metric-val--amber' : ''}">${fmt(result.brakingStartDistM, 0)}<span class="cl-metric-unit">m</span></div>
        </div>
      </div>

      <div class="cl-axis-bars">
        <div class="cl-axis-bar ${result.bottleneck === 'friction' ? 'is-bottleneck' : ''}">
          <div class="cl-axis-bar-top"><span>${termLabel('bottleneck_friction', 'FRICTION')}</span><span>${fmt(result.vMuKmh, 0)}</span></div>
          <div class="cl-axis-track"><div class="cl-axis-fill" style="width:${muPct.toFixed(1)}%;background:#EF4444"></div></div>
        </div>
        <div class="cl-axis-bar ${result.bottleneck === 'bank' ? 'is-bottleneck' : ''}">
          <div class="cl-axis-bar-top"><span>${termLabel('bottleneck_bank', 'BANK')}</span><span>${fmt(result.vBankKmh, 0)}</span></div>
          <div class="cl-axis-track"><div class="cl-axis-fill" style="width:${bankPct.toFixed(1)}%;background:#F59E0B"></div></div>
        </div>
        <div class="cl-axis-bar ${result.bottleneck === 'sight' ? 'is-bottleneck' : ''}">
          <div class="cl-axis-bar-top"><span>${termLabel('bottleneck_sight', 'SIGHT')}</span><span>${fmt(result.vSightKmh, 0)}</span></div>
          <div class="cl-axis-track"><div class="cl-axis-fill" style="width:${sightPct.toFixed(1)}%;background:#FF5A1F"></div></div>
        </div>
      </div>
    `;
  }

  private renderTabs(): void {
    const showUnsynced = this.driveConfig.pendingSync && !this.driveClient.isConnected();
    const tabs: { id: SectorTab; label: string; iconName: Parameters<typeof icon>[0]; count?: number; unsynced?: boolean }[] = [
      { id: 'telemetry', label: 'TELEMETRY', iconName: 'gauge' },
      { id: 'corners', label: 'CORNERS', iconName: 'list', count: this.corners.length },
      { id: 'setup', label: 'SETUP', iconName: 'sliders' },
      { id: 'logs', label: 'LOGS', iconName: 'database', count: this.savedSessions.length, unsynced: showUnsynced },
    ];

    this.tabsEl.innerHTML = tabs
      .map(
        (t) => `
        <button
          type="button"
          class="cl-tab-btn ${this.activeTab === t.id ? 'is-active' : ''}"
          data-action="switch-tab"
          data-tab="${t.id}"
        >
          ${icon(t.iconName, 13)}
          <span>${t.label}</span>
          ${t.count !== undefined ? `<span class="cl-tab-count">${t.count}</span>` : ''}
          ${t.unsynced ? `<span class="cl-tab-unsynced">未同期</span>` : ''}
        </button>
      `
      )
      .join('');
  }

  private renderActiveTab(): void {
    switch (this.activeTab) {
      case 'telemetry':
        this.renderTelemetryTab();
        break;
      case 'corners':
        this.renderCornersTab();
        break;
      case 'setup':
        this.renderSetupTab();
        break;
      case 'logs':
        this.renderLogsTab();
        break;
    }
  }

  private renderTelemetryTab(): void {
    const corner = this.getSelectedCorner();
    if (!corner) {
      this.bodyEl.innerHTML = `
        <div class="cl-empty-state">
          <strong>コーナーが選択されていません</strong>
          地図上で「範囲解析」「囲み選択」「手動解析」を実行するか、SETUPタブからテスト峠データを読み込んでください。
          <div style="margin-top:10px">
            <button type="button" class="cl-btn cl-btn--primary" data-action="load-sample">
              ${icon('route', 14)}<span>テスト峠データ読込</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    const { params, result } = this.computeCornerResult(corner);
    const osmChips: string[] = [];
    if (corner.osmAttrs) {
      if (corner.osmAttrs.lanes !== undefined) osmChips.push(`${corner.osmAttrs.lanes}車線`);
      if (corner.osmAttrs.widthM !== undefined) osmChips.push(`幅${corner.osmAttrs.widthM}m`);
      if (corner.osmAttrs.surface) osmChips.push(corner.osmAttrs.surface);
      if (corner.osmAttrs.maxspeedKmh !== undefined) osmChips.push(`制限${corner.osmAttrs.maxspeedKmh}km/h`);
      if (corner.osmAttrs.oneway) osmChips.push('一通');
    }

    const elevText =
      corner.elevationM !== null ? `標高 ${Math.round(corner.elevationM)}m` : '標高 未取得';
    const demBadge = corner.demSource ? `(${corner.demSource})` : '';
    const gmUrl = `https://www.google.com/maps?q=${corner.apexLat.toFixed(6)},${corner.apexLng.toFixed(6)}`;
    const svUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${corner.apexLat.toFixed(6)},${corner.apexLng.toFixed(6)}`;

    this.bodyEl.innerHTML = `
      <!-- Corner meta & OSM attributes -->
      <section class="cl-section">
        <div class="cl-chip-row">
          <span class="cl-chip">${termLabel('arc_span', `弧長 ${fmt(corner.arcSpanM, 0)}m`)}</span>
          <span class="cl-chip">${termLabel('dem', `${elevText} ${demBadge}`.trim())}</span>
          <span class="cl-chip">${termLabel('r_min', `R_min ${fmt(corner.rMin, 1)}m`)}</span>
          <span class="cl-chip">${termLabel('r_rep', `R_rep ${fmt(corner.rRep, 1)}m`)}</span>
          <span class="cl-chip">${termLabel('r_avg', `R_avg ${fmt(corner.rAvg, 1)}m`)}</span>
          <span class="cl-chip">${termLabel('r_eff', `R_eff ${fmt(result.effectiveRadiusM, 1)}m`)}</span>
          ${osmChips.map((c) => `<span class="cl-chip cl-chip--orange">${escapeHtml(c)}</span>`).join('')}
        </div>
      </section>

      <!-- Tactical Guidance -->
      <div id="cl-tactics-box">
        ${this.buildTacticsHtml(corner, params, result)}
      </div>

      <!-- Dual SVG Telemetry Instruments -->
      <div class="cl-viz-grid">
        <div class="cl-viz-box">
          <svg id="cl-viz-lean" class="cl-viz-svg" role="img" aria-label="バンク角クロスセクション計器"></svg>
        </div>
        <div class="cl-viz-box">
          <svg id="cl-viz-gcircle" class="cl-viz-svg" role="img" aria-label="摩擦円G-Circle計器"></svg>
        </div>
      </div>

      <!-- Quick Field Sliders -->
      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('sliders', 14)}<span>${termLabel('sight_telemetry', '現地路面・視界テレメトリ')}</span></span>
          <span class="cl-chip ${this.physicsLocked ? 'cl-chip--amber' : ''}">
            ${this.physicsLocked ? '全体固定中' : corner.override ? '個別調整中' : '標準'}
          </span>
        </div>

        <div class="cl-field-list">
          ${this.sliderRow('cantDeg', 'カント / バンク角', params.cantDeg, -12, 12, 0.5, 'local', 'cant_deg')}

          <div class="cl-slider-row">
            <div class="cl-slider-head">
              <span class="cl-slider-label">${termLabel('grade_pct', '縦断勾配')}</span>
              <span class="cl-slider-val-group">
                ${
                  corner.autoGradePct !== null
                    ? (() => {
                        const demDisplay = this.isReversed ? -corner.autoGradePct : corner.autoGradePct;
                        return `<button type="button" class="cl-mini-btn" data-action="reset-grade-dem" title="DEM自動推定値へ戻す">DEM ${demDisplay >= 0 ? '+' : ''}${demDisplay.toFixed(1)}%</button>`;
                      })()
                    : ''
                }
                <span class="cl-slider-val" data-readout="gradePct">${this.formatParamReadout('gradePct', params.gradePct)}</span>
              </span>
            </div>
            <input type="range" class="cl-range" data-param-key="gradePct" data-scope="local" min="-15" max="15" step="0.5" value="${params.gradePct}" />
          </div>

          ${this.sliderRow('mu', '路面摩擦係数 mu', params.mu, 0.35, 1.15, 0.01, 'local', 'mu')}
          <div class="cl-preset-pills cl-preset-pills--5" style="margin-top:-4px">
            ${SURFACE_MU_PRESETS.map(
              (p) =>
                `<button type="button" class="cl-pill-btn cl-pill-btn--mu ${Math.abs(params.mu - p.mu) < 0.005 ? 'is-active' : ''}" data-action="set-mu-preset" data-value="${p.mu}" title="${escapeHtml(p.label)} (μ=${p.mu.toFixed(2)})">${escapeHtml(p.label)}<span>${p.mu.toFixed(2)}</span></button>`
            ).join('')}
          </div>
          ${this.sliderRow('sightDistanceM', '見通し距離', params.sightDistanceM, 10, 150, 1, 'local', 'sight_distance')}
          ${this.sliderRow('laneWidthM', '車線幅', params.laneWidthM, 1.8, 4.5, 0.1, 'local', 'lane_width')}
          ${this.sliderRow('safetyFactor', '安全係数', params.safetyFactor, 0.5, 0.95, 0.01, 'local', 'safety_factor')}

          <div class="cl-toggle-row">
            <span>${termLabel('out_in_out', 'アウト・イン・アウト有効R補正を使用')}</span>
            <input type="checkbox" class="cl-checkbox" data-toggle-key="useOutInOutLine" data-scope="local" aria-label="アウト・イン・アウト有効R補正を使用" ${params.useOutInOutLine ? 'checked' : ''} />
          </div>
        </div>
        <div class="cl-meter-note">
          ${icon('info', 12)}
          <span>算出速度は実測GPS真値相当です。機械式メーターの${termLabel('meter_error', '速度計誤差')}により実車の速度表示は +5〜12% 高めに出ます。</span>
        </div>
      </section>

      <!-- Memo & External Links -->
      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('compass', 14)}<span>現地メモ・地図リンク</span></span>
        </div>
        <textarea
          id="cl-corner-memo"
          class="cl-textarea"
          placeholder="ギャップ、落ち葉、砂、ブラインド箇所など..."
        >${escapeHtml(params.memo ?? '')}</textarea>
        <div class="cl-btn-row" style="margin-top:8px">
          <a class="cl-link-btn" href="${gmUrl}" target="_blank" rel="noopener noreferrer">
            ${icon('mapPin', 13)}<span>Google Maps</span>${icon('externalLink', 12)}
          </a>
          <a class="cl-link-btn" href="${svUrl}" target="_blank" rel="noopener noreferrer">
            ${icon('eye', 13)}<span>Street View</span>${icon('externalLink', 12)}
          </a>
        </div>
      </section>

      <!-- Lock / Pin / Reset Bar -->
      <div class="cl-btn-row">
        <button type="button" class="cl-btn ${this.physicsLocked ? 'cl-btn--active' : ''}" data-action="toggle-physics-lock">
          ${icon(this.physicsLocked ? 'lock' : 'unlock', 13)}<span>${this.physicsLocked ? '固定中' : 'ロック'}</span>
        </button>
        <button type="button" class="cl-btn ${this.physicsPinned ? 'cl-btn--lime' : ''}" data-action="pin-physics">
          ${icon('pin', 13)}<span>規定保存</span>
        </button>
        <button type="button" class="cl-btn" data-action="reset-physics">
          ${icon('reset', 13)}<span>リセット</span>
        </button>
      </div>
    `;

    const leanSvg = this.bodyEl.querySelector('#cl-viz-lean') as SVGSVGElement | null;
    const gSvg = this.bodyEl.querySelector('#cl-viz-gcircle') as SVGSVGElement | null;
    if (leanSvg) renderLeanCrossSection(leanSvg, params, result);
    if (gSvg) renderGCircle(gSvg, params, result);
  }

  private renderCornersTab(): void {
    const items = this.corners.map((corner) => {
      const { params, result } = this.computeCornerResult(corner);
      return { corner, params, result };
    });

    items.sort((a, b) => {
      switch (this.sortKey) {
        case 'id_asc':
          return a.corner.id - b.corner.id;
        case 'angle_desc':
          return b.corner.totalAngleDeg - a.corner.totalAngleDeg;
        case 'vref_asc':
          return a.result.vRefKmh - b.result.vRefKmh;
        case 'r_asc':
        default:
          return a.corner.rMin - b.corner.rMin;
      }
    });

    this.bodyEl.innerHTML = `
      <section class="cl-section">
        <div class="cl-btn-row">
          <select id="cl-sort-select" class="cl-select" style="flex:1 1 auto" aria-label="ソート順">
            <option value="r_asc" ${this.sortKey === 'r_asc' ? 'selected' : ''}>最小Rが小さい順（タイト）</option>
            <option value="vref_asc" ${this.sortKey === 'vref_asc' ? 'selected' : ''}>推奨速度が低い順</option>
            <option value="angle_desc" ${this.sortKey === 'angle_desc' ? 'selected' : ''}>総旋回角が大きい順</option>
            <option value="id_asc" ${this.sortKey === 'id_asc' ? 'selected' : ''}>ID昇順</option>
          </select>
          <button type="button" class="cl-btn" data-action="copy-corners-json">
            ${icon('copy', 13)}<span>JSON</span>
          </button>
        </div>
      </section>

      ${
        items.length === 0
          ? `<div class="cl-empty-state"><strong>コーナーデータがありません</strong>範囲解析またはテスト峠データの読込を行ってください。</div>`
          : `<div class="cl-corner-list">
              ${items
                .map(({ corner, params, result }) => {
                  const color = getColorForRadius(corner.rMin);
                  const dir = this.getActiveDirection(corner);
                  const isSel = corner.id === this.selectedCornerId;
                  return `
                    <button
                      type="button"
                      class="cl-corner-row ${isSel ? 'is-selected' : ''}"
                      data-action="select-corner"
                      data-corner-id="${corner.id}"
                    >
                      <span class="cl-corner-row-id" style="border-color:${color};color:${color}">C${corner.id}</span>
                      <span class="cl-corner-row-main">
                        <span class="cl-corner-row-title">${escapeHtml(corner.wayName || '無名の道路')}</span>
                        <span class="cl-corner-row-sub">
                          <span>${dir} ${Math.round(corner.totalAngleDeg)}°</span>
                          <span>弧長${Math.round(corner.arcSpanM)}m</span>
                          <span>勾配${params.gradePct >= 0 ? '+' : ''}${params.gradePct.toFixed(1)}%</span>
                          <span>${bottleneckLabel(result.bottleneck)}</span>
                        </span>
                      </span>
                      <span class="cl-corner-row-speed">
                        <div class="cl-corner-row-vref">${fmt(result.vRefKmh, 0)}<span class="cl-metric-unit">k</span></div>
                        <div class="cl-corner-row-r">R${fmt(corner.rMin, 0)}m</div>
                      </span>
                    </button>
                  `;
                })
                .join('')}
            </div>`
      }
    `;
  }

  private renderSetupTab(): void {
    const corner = this.getSelectedCorner();
    const previewR = corner?.rRep ?? 45;
    const previewAngle = corner?.totalAngleDeg ?? 60;
    const derived = calculateCornerPhysics(previewR, this.globalParams, previewAngle);

    this.bodyEl.innerHTML = `
      <!-- Rider Profile Section -->
      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('user', 14)}<span>ライダープロファイル</span></span>
        </div>

        <div class="cl-field-list">
          ${this.sliderRow('heightCm', '身長', this.globalParams.heightCm, 145, 200, 1, 'global', 'height_cm')}
          <div class="cl-field-grid-2">
            ${this.sliderRow('weightKg', '体重', this.globalParams.weightKg, 40, 120, 1, 'global', 'weight_kg')}
            ${this.sliderRow('gearWeightKg', '装備重量', this.globalParams.gearWeightKg, 0, 20, 1, 'global', 'gear_weight')}
          </div>

          <div class="cl-slider-row">
            <span class="cl-slider-label">${termLabel('posture', '乗車姿勢')}</span>
            <div class="cl-seg">
              ${(
                [
                  { id: 'upright', label: 'Upright' },
                  { id: 'sport', label: 'Sport' },
                  { id: 'tuck', label: 'Tuck' },
                ] as const
              )
                .map(
                  (p) =>
                    `<button type="button" class="cl-seg-btn ${this.globalParams.posture === p.id ? 'is-active' : ''}" data-action="set-posture" data-posture="${p.id}">${p.label}</button>`
                )
                .join('')}
            </div>
          </div>

          <div class="cl-slider-row">
            <div class="cl-slider-head">
              <span class="cl-slider-label">${termLabel('hang_off', 'ハングオフ腰移動')}</span>
              <span class="cl-slider-val" data-readout="hangOffCm">${this.formatParamReadout('hangOffCm', this.globalParams.hangOffCm)}</span>
            </div>
            <input type="range" class="cl-range" data-param-key="hangOffCm" data-scope="global" min="0" max="35" step="1" value="${this.globalParams.hangOffCm}" />
            <div class="cl-preset-pills">
              ${HANGOFF_PRESETS.map(
                (v) =>
                  `<button type="button" class="cl-pill-btn ${Math.round(this.globalParams.hangOffCm) === v ? 'is-active' : ''}" data-action="set-hangoff" data-value="${v}">${v}cm</button>`
              ).join('')}
            </div>
          </div>
        </div>

        <div id="cl-rider-derived" class="cl-derived-strip">
          ${this.buildDerivedRiderCells(derived)}
        </div>
      </section>

      <!-- Vehicle Spec Section -->
      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('bike', 14)}<span>車両スペック</span></span>
        </div>

        <select id="cl-vehicle-preset" class="cl-select" aria-label="車両プリセット">
          ${VEHICLE_PRESET_ORDER.map((id) => {
            const p = VEHICLE_PRESETS[id];
            return `<option value="${id}" ${this.globalParams.presetId === id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`;
          }).join('')}
        </select>

        <div class="cl-details-header-row">
          <button
            type="button"
            class="cl-details-summary ${this.vehicleDetailOpen ? 'is-open' : ''}"
            data-action="toggle-vehicle-detail"
          >
            <span>詳細スペック・制動前提を開閉</span>
            <span class="cl-chevron">${icon('chevronDown', 14)}</span>
          </button>
          ${termHintButton('braking_assumptions', '制動前提の解説を表示')}
        </div>

        ${
          this.vehicleDetailOpen
            ? `<div class="cl-details-body">
                <div class="cl-field-grid-2">
                  ${this.sliderRow('bikeWeightKg', '車重', this.globalParams.bikeWeightKg, 70, 320, 1, 'global', 'bike_weight')}
                  ${this.sliderRow('bikeCgHeightM', '車両重心高', this.globalParams.bikeCgHeightM, 0.4, 0.72, 0.01, 'global', 'bike_cg_height')}
                  ${this.sliderRow('seatHeightM', 'シート高', this.globalParams.seatHeightM, 0.68, 0.92, 0.005, 'global', 'seat_height')}
                  ${this.sliderRow('wheelbaseM', 'ホイールベース', this.globalParams.wheelbaseM, 1.1, 1.65, 0.005, 'global', 'wheelbase')}
                  ${this.sliderRow('frontWeightRatio', '前軸荷重比', this.globalParams.frontWeightRatio, 0.4, 0.58, 0.01, 'global', 'front_weight_ratio')}
                  ${this.sliderRow('rearTireWidthMm', 'リアタイヤ幅', this.globalParams.rearTireWidthMm, 60, 210, 5, 'global', 'rear_tire_width')}
                  ${this.sliderRow('bankLimitDeg', 'バンク限界角', this.globalParams.bankLimitDeg, 22, 58, 1, 'global', 'bank_limit')}
                  ${this.sliderRow('approachSpeedKmh', '進入速度', this.globalParams.approachSpeedKmh, 30, 160, 5, 'global', 'approach_speed')}
                  ${this.sliderRow('reactionTimeSec', '反応時間', this.globalParams.reactionTimeSec, 0.3, 1.5, 0.05, 'global', 'reaction_time')}
                </div>
                <div class="cl-toggle-row" style="margin-top:8px">
                  <span>${termLabel('apply_sight_cap', '見通し距離による速度制限を適用')}</span>
                  <input type="checkbox" class="cl-checkbox" data-toggle-key="applySightCap" data-scope="global" aria-label="見通し距離による速度制限を適用" ${this.globalParams.applySightCap ? 'checked' : ''} />
                </div>
              </div>`
            : ''
        }
      </section>

      <!-- Area & Curvature Tuning -->
      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('route', 14)}<span>エリア・曲率解析チューニング</span></span>
        </div>

        <div class="cl-btn-row" style="margin-bottom:8px">
          <button type="button" class="cl-btn" data-action="jump-preset" data-preset="toyohashi">
            ${icon('mapPin', 13)}<span>豊橋</span>
          </button>
          <button type="button" class="cl-btn" data-action="jump-preset" data-preset="okazaki">
            ${icon('mapPin', 13)}<span>岡崎</span>
          </button>
          <button type="button" class="cl-btn cl-btn--primary" data-action="load-sample">
            ${icon('route', 13)}<span>テスト峠データ読込</span>
          </button>
        </div>

        <div class="cl-field-list">
          ${this.algoSliderRow('resampleStepM', 'リサンプリング間隔', this.algo.resampleStepM, 5, 20, 1, 'resample_step')}
          ${this.algoSliderRow('smoothWindow', '平滑化ウィンドウ', this.algo.smoothWindow, 1, 7, 2, 'smooth_window')}
          ${this.algoSliderRow('maxCornerR', 'コーナー検出最大R', this.algo.maxCornerR, 60, 320, 10, 'max_corner_r')}
        </div>

        <div style="margin-top:10px;display:flex;flex-direction:column;gap:5px">
          <span class="cl-slider-label">抽出する道路種別 (OSM highway)</span>
          ${ROAD_FILTER_OPTIONS.map(
            (opt) => `
            <label class="cl-toggle-row">
              <span>${escapeHtml(opt.label)}</span>
              <input type="checkbox" class="cl-checkbox" data-road-filter="${opt.value}" ${this.algo.roadFilters.includes(opt.value) ? 'checked' : ''} />
            </label>
          `
          ).join('')}
        </div>

        <div class="cl-btn-row" style="margin-top:10px">
          <button type="button" class="cl-btn ${this.algoLocked ? 'cl-btn--active' : ''}" data-action="toggle-algo-lock">
            ${icon(this.algoLocked ? 'lock' : 'unlock', 13)}<span>${this.algoLocked ? '固定中' : 'ロック'}</span>
          </button>
          <button type="button" class="cl-btn ${this.algoPinned ? 'cl-btn--lime' : ''}" data-action="pin-algo">
            ${icon('pin', 13)}<span>規定保存</span>
          </button>
          <button type="button" class="cl-btn" data-action="reset-algo">
            ${icon('reset', 13)}<span>リセット</span>
          </button>
        </div>
      </section>
    `;
  }

  private renderLogsTab(): void {
    const defaultName = `走行ログ ${new Date().toLocaleDateString('ja-JP')} (${this.corners.length}C)`;
    const connected = this.driveClient.isConnected();
    const hasUnsynced = this.driveConfig.pendingSync && !connected;
    const statusMap: Record<DriveSyncStatus, { label: string; cls: string }> = {
      disconnected: hasUnsynced ? { label: '未同期', cls: 'cl-chip--amber' } : { label: '未接続', cls: '' },
      signing_in: { label: '認証中', cls: 'cl-chip--amber' },
      syncing: { label: '同期中', cls: 'cl-chip--amber' },
      synced: { label: '同期済み', cls: 'cl-chip--lime' },
      error: { label: 'エラー', cls: 'cl-chip--red' },
    };
    const st = statusMap[this.driveStatus];
    const lastSyncText = this.driveConfig.lastSyncedAt
      ? this.driveConfig.lastSyncedAt.slice(0, 16).replace('T', ' ')
      : '未同期';
    const isBusy = this.driveStatus === 'signing_in' || this.driveStatus === 'syncing';
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

    this.bodyEl.innerHTML = `
      <section class="cl-section cl-drive-section">
        <div class="cl-section-header">
          <span class="cl-section-title">
            ${icon('cloud', 14)}
            <span>${termLabel('gdrive_sync', 'Google ドライブ同期')}</span>
          </span>
          <span class="cl-chip ${st.cls}">${st.label}</span>
        </div>

        <div class="cl-drive-meta">
          <span>保存先: <code>cornerlab_sync_v2.json</code></span>
          <span>最終同期: ${escapeHtml(lastSyncText)}</span>
        </div>

        ${
          hasUnsynced
            ? `<div class="cl-drive-pending">
                <span class="cl-drive-pending-text">${icon('warning', 13)}<span>ローカルに未同期の変更があります</span></span>
                ${
                  this.driveConfig.clientId
                    ? `<button type="button" class="cl-btn cl-btn--active" data-action="drive-reconnect-sync" ${isBusy ? 'disabled' : ''}>
                        ${icon('refresh', 12)}<span>${isBusy ? '接続中...' : '再接続して同期'}</span>
                      </button>`
                    : ''
                }
              </div>`
            : ''
        }

        ${
          this.driveErrorMsg
            ? `<div class="cl-drive-error">${icon('warning', 13)}<span>${escapeHtml(this.driveErrorMsg)}</span></div>`
            : ''
        }

        ${
          !connected
            ? `<form id="cl-drive-config-form" class="cl-drive-form">
                <label class="cl-slider-label" for="cl-drive-client-id">Google OAuth Web Client ID</label>
                <div style="display:flex;gap:6px">
                  <input
                    id="cl-drive-client-id"
                    class="cl-input cl-mono"
                    type="text"
                    placeholder="xxxx.apps.googleusercontent.com"
                    value="${escapeHtml(this.driveConfig.clientId)}"
                    style="flex:1 1 auto;font-size:11px"
                  />
                  <button type="submit" class="cl-btn cl-btn--primary" ${isBusy ? 'disabled' : ''}>
                    ${icon('cloud', 13)}<span>${isBusy ? '接続中' : 'Googleで接続'}</span>
                  </button>
                </div>
              </form>`
            : `<div class="cl-btn-row" style="margin-top:8px">
                <button type="button" class="cl-btn cl-btn--primary" data-action="drive-sync-now" ${isBusy ? 'disabled' : ''}>
                  ${icon('refresh', 13)}<span>${isBusy ? '同期中...' : '今すぐ同期'}</span>
                </button>
                <button type="button" class="cl-btn" data-action="drive-disconnect" ${isBusy ? 'disabled' : ''}>
                  ${icon('logOut', 13)}<span>切断</span>
                </button>
              </div>`
        }

        <label class="cl-toggle-row" style="margin-top:8px">
          <span>保存・削除・規定変更時に自動同期</span>
          <input id="cl-drive-autosync" type="checkbox" class="cl-checkbox" ${this.driveConfig.autoSync ? 'checked' : ''} />
        </label>

        <button
          type="button"
          class="cl-details-summary ${this.driveSetupOpen ? 'is-open' : ''}"
          data-action="toggle-drive-setup"
        >
          <span>初回セットアップ手順（PC / スマホ共通）</span>
          <span class="cl-chevron">${icon('chevronDown', 14)}</span>
        </button>

        ${
          this.driveSetupOpen
            ? `<div class="cl-details-body cl-drive-guide">
                <ol>
                  <li>Google Cloud Console で <strong>Google Drive API</strong> を有効化</li>
                  <li>OAuth 同意画面（外部）でスコープ <code>drive.file</code> と自分のGoogleアカウントをテストユーザー登録</li>
                  <li>「ウェブ アプリケーション」の OAuth クライアント ID を作成し、承認済みの JavaScript 生成元へ以下を登録:
                    <div class="cl-formula-block" style="margin-top:4px">${escapeHtml(currentOrigin || 'http://127.0.0.1:5179')}
https://&lt;ユーザー名&gt;.github.io</div>
                  </li>
                  <li>スマホからも使う場合は GitHub Pages（同梱 <code>.github/workflows/deploy-pages.yml</code>）へ HTTPS 公開して開く（LAN IP は Google OAuth 非対応）</li>
                </ol>
              </div>`
            : ''
        }
      </section>

      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('save', 14)}<span>現在の解析を保存</span></span>
        </div>
        <form id="cl-save-session-form" style="display:flex;gap:6px">
          <input
            id="cl-session-name-input"
            class="cl-input"
            type="text"
            placeholder="セッション名"
            value="${escapeHtml(defaultName)}"
            style="flex:1 1 auto"
          />
          <button type="submit" class="cl-btn cl-btn--primary">
            ${icon('save', 13)}<span>保存</span>
          </button>
        </form>
        <div class="cl-btn-row" style="margin-top:8px">
          <button type="button" class="cl-btn" data-action="export-sessions">
            ${icon('download', 13)}<span>JSON書出</span>
          </button>
          <button type="button" class="cl-btn" data-action="trigger-import">
            ${icon('upload', 13)}<span>JSON読込 (v1/v2)</span>
          </button>
          <input id="cl-import-file" type="file" accept=".json,application/json" class="cl-hidden" />
        </div>
      </section>

      <section class="cl-section">
        <div class="cl-section-header">
          <span class="cl-section-title">${icon('database', 14)}<span>保存済みセッション</span></span>
          <span class="cl-chip">${this.savedSessions.length} 件</span>
        </div>

        ${
          this.savedSessions.length === 0
            ? `<div class="cl-empty-state"><strong>保存済みセッションはありません</strong>解析結果を保存すると、設定とオーバーライドをいつでも復元できます。</div>`
            : `<div class="cl-field-list">
                ${this.savedSessions
                  .map((s) => {
                    const confirmDel = this.pendingDeleteSessionId === s.id;
                    return `
                      <div class="cl-session-card">
                        <div class="cl-session-head">
                          <div>
                            <div class="cl-session-name">${escapeHtml(s.name)}</div>
                            <div class="cl-session-meta">
                              ${sourceTypeLabel(s.sourceType)} / ${s.wayCount}本 / ${s.cornerCount}コーナー / ${escapeHtml(s.savedAt.slice(0, 16).replace('T', ' '))}
                            </div>
                          </div>
                        </div>
                        <div class="cl-btn-row">
                          <button type="button" class="cl-btn cl-btn--lime" data-action="load-session" data-session-id="${escapeHtml(s.id)}">
                            ${icon('upload', 12)}<span>読込</span>
                          </button>
                          <button type="button" class="cl-btn ${confirmDel ? 'cl-btn--danger' : ''}" data-action="delete-session" data-session-id="${escapeHtml(s.id)}">
                            ${icon(confirmDel ? 'warning' : 'trash', 12)}<span>${confirmDel ? '確認して削除' : '削除'}</span>
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
    `;
  }

  private sliderRow(
    key: keyof CornerPhysicsInput,
    label: string,
    val: number,
    min: number,
    max: number,
    step: number,
    scope: 'local' | 'global',
    glossaryKey?: string
  ): string {
    const labelHtml = glossaryKey ? termLabel(glossaryKey, label) : escapeHtml(label);
    return `
      <div class="cl-slider-row">
        <div class="cl-slider-head">
          <span class="cl-slider-label">${labelHtml}</span>
          <span class="cl-slider-val" data-readout="${key}">${this.formatParamReadout(key, val)}</span>
        </div>
        <input
          type="range"
          class="cl-range"
          data-param-key="${key}"
          data-scope="${scope}"
          min="${min}"
          max="${max}"
          step="${step}"
          value="${val}"
        />
      </div>
    `;
  }

  private algoSliderRow(
    key: 'resampleStepM' | 'smoothWindow' | 'maxCornerR',
    label: string,
    val: number,
    min: number,
    max: number,
    step: number,
    glossaryKey?: string
  ): string {
    const unit = key === 'smoothWindow' ? 'pt' : 'm';
    const labelHtml = glossaryKey ? termLabel(glossaryKey, label) : escapeHtml(label);
    return `
      <div class="cl-slider-row">
        <div class="cl-slider-head">
          <span class="cl-slider-label">${labelHtml}</span>
          <span class="cl-slider-val" data-algo-readout="${key}">${Math.round(val)} ${unit}</span>
        </div>
        <input
          type="range"
          class="cl-range"
          data-algo-key="${key}"
          min="${min}"
          max="${max}"
          step="${step}"
          value="${val}"
        />
      </div>
    `;
  }

  private buildDerivedRiderCells(r: CornerPhysicsResult): string {
    return `
      <div class="cl-derived-cell">
        <div class="cl-derived-k">${termLabel('total_mass', '総質量 M')}</div>
        <div class="cl-derived-v">${fmt(r.totalMassKg, 0)} kg</div>
      </div>
      <div class="cl-derived-cell">
        <div class="cl-derived-k">${termLabel('combined_cg', '合成重心高 h_CG')}</div>
        <div class="cl-derived-v">${fmt(r.combinedCgHeightM, 2)} m</div>
      </div>
      <div class="cl-derived-cell">
        <div class="cl-derived-k">${termLabel('hang_off_eff', '実効Δθ')}</div>
        <div class="cl-derived-v" style="color:var(--accent-lime)">-${fmt(r.hangOffEffectiveDeg, 1)}°</div>
      </div>
      <div class="cl-derived-cell">
        <div class="cl-derived-k">${termLabel('stoppie_limit', 'ストッピー上限')}</div>
        <div class="cl-derived-v">${fmt(r.stoppieLimitMs2, 1)} m/s²</div>
      </div>
    `;
  }

  private buildTacticsHtml(
    corner: DetectedCorner,
    params: CornerPhysicsInput,
    result: CornerPhysicsResult
  ): string {
    const tactics = getCornerTactics(
      params,
      result,
      this.getActiveProfile(corner),
      this.getActiveDirection(corner)
    );
    return `
      <div class="cl-tactics cl-tactics--${tactics.severity}">
        <div class="cl-tactics-head">
          <span class="cl-tactics-title">${escapeHtml(tactics.title)}</span>
          <span class="cl-tactics-tag">${escapeHtml(tactics.tag)}</span>
        </div>
        <p class="cl-tactics-summary">${escapeHtml(tactics.summary)}</p>
        <ul class="cl-tactics-list">
          ${tactics.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}
        </ul>
      </div>
    `;
  }

  private async copyCornersJson(): Promise<void> {
    const payload = this.corners.map((c) => {
      const { params, result } = this.computeCornerResult(c);
      return {
        id: c.id,
        wayName: c.wayName,
        rMinM: Number(c.rMin.toFixed(1)),
        rRepM: Number(c.rRep.toFixed(1)),
        rAvgM: Number(c.rAvg.toFixed(1)),
        effectiveRM: Number(result.effectiveRadiusM.toFixed(1)),
        arcSpanM: Number(c.arcSpanM.toFixed(1)),
        direction: this.getActiveDirection(c),
        profile: this.getActiveProfile(c),
        gradePct: Number(params.gradePct.toFixed(1)),
        vRefKmh: Number(result.vRefKmh.toFixed(1)),
        vLimKmh: Number(result.vLimKmh.toFixed(1)),
        vSightKmh: Number(result.vSightKmh.toFixed(1)),
        bottleneck: result.bottleneck,
        bikeRoadDeg: Number(result.bikeRoadDeg.toFixed(1)),
        gripUsagePct: Number(result.gripUsagePct.toFixed(1)),
        apex: [c.apexLat, c.apexLng],
      };
    });
    const ok = await copyTextToClipboard(JSON.stringify(payload, null, 2));
    this.toast(ok ? 'コーナーJSONをコピーしました' : 'クリップボードコピーに失敗しました', ok ? 'success' : 'error');
  }

  private saveCurrentSession(nameInput: string): void {
    if (this.rawWays.length === 0) {
      this.toast('保存する解析データがありません', 'warn');
      return;
    }
    const center = this.map?.getCenter() ?? [34.9122, 137.2963];
    const zoom = Math.round(this.map?.getZoom() ?? 15);
    const session: SavedSession = {
      version: 2,
      id: `sess-${Date.now()}`,
      name: nameInput || `Session ${new Date().toLocaleTimeString('ja-JP')}`,
      savedAt: new Date().toISOString(),
      sourceType: this.sourceType,
      wayCount: this.rawWays.length,
      cornerCount: this.corners.length,
      mapCenter: [center[0], center[1]],
      mapZoom: zoom,
      globalParams: { ...this.globalParams },
      algo: { ...this.algo, roadFilters: [...this.algo.roadFilters] },
      rawWays: this.rawWays,
      overridesMap: { ...this.overridesMap },
    };

    const next = [session, ...this.savedSessions];
    if (!persistSavedSessions(next)) {
      this.toast('保存容量が不足しています。古いログを削除してください', 'error');
      return;
    }
    this.savedSessions = next;
    this.handleLocalSyncMutation(true);
    this.renderTabs();
    this.renderActiveTab();
    this.toast(`セッション「${session.name}」を保存しました`, 'success');
  }

  private loadSessionById(id: string): void {
    const s = this.savedSessions.find((item) => item.id === id);
    if (!s) return;
    this.rawWays = s.rawWays;
    this.sourceType = s.sourceType;
    this.globalParams = { ...DEFAULT_GLOBAL_PARAMS, ...s.globalParams };
    this.algo = { ...DEFAULT_ALGO_PARAMS, ...s.algo, roadFilters: [...s.algo.roadFilters] };
    this.overridesMap = { ...s.overridesMap };
    if (this.map) {
      this.map.setView(s.mapCenter, s.mapZoom);
    }
    this.runAnalysisAndRender();
    this.activeTab = 'telemetry';
    this.renderTabs();
    this.renderActiveTab();
    this.toast(`セッション「${s.name}」を復元しました`, 'success');
  }

  private handleTwoTapDeleteSession(id: string): void {
    if (this.pendingDeleteSessionId !== id) {
      this.pendingDeleteSessionId = id;
      if (this.deleteConfirmTimer !== null) window.clearTimeout(this.deleteConfirmTimer);
      this.deleteConfirmTimer = window.setTimeout(() => {
        this.pendingDeleteSessionId = null;
        if (this.activeTab === 'logs') this.renderActiveTab();
      }, 3500);
      this.renderActiveTab();
      this.toast('もう一度タップすると削除します', 'warn');
      return;
    }

    this.pendingDeleteSessionId = null;
    if (this.deleteConfirmTimer !== null) {
      window.clearTimeout(this.deleteConfirmTimer);
      this.deleteConfirmTimer = null;
    }
    const next = this.savedSessions.filter((s) => s.id !== id);
    this.savedSessions = next;
    this.driveConfig.tombstones = recordTombstone(this.driveConfig.tombstones, id);
    saveDriveSyncMeta(
      this.driveConfig.lastSyncedAt ?? '',
      this.driveConfig.fileId,
      this.driveConfig.tombstones
    );
    persistSavedSessions(next);
    this.handleLocalSyncMutation(false);
    this.renderTabs();
    this.renderActiveTab();
    this.toast('セッションを削除しました', 'info');
  }

  private handleLocalSyncMutation(notifyUnsyncedToast: boolean): void {
    if (this.driveClient.isConnected() && this.driveConfig.autoSync) {
      this.scheduleDriveAutoSync();
      return;
    }
    if (this.driveConfig.clientId) {
      this.driveConfig.pendingSync = true;
      saveDrivePendingSync(true);
      if (notifyUnsyncedToast && !this.driveClient.isConnected()) {
        this.toast('端末に保存しました（Google ドライブ未接続のため LOGS から再接続で同期できます）', 'info');
      }
    }
  }

  private buildLocalDrivePayload(): DriveSyncPayload {
    return {
      version: 2,
      updatedAt: new Date().toISOString(),
      deviceLabel: detectDeviceLabel(),
      sessions: this.savedSessions,
      deletedSessions: this.driveConfig.tombstones,
      pinnedPhysics: this.physicsPinned
        ? { params: { ...this.globalParams }, locked: this.physicsLocked }
        : null,
      pinnedAlgo: this.algoPinned
        ? { algo: { ...this.algo, roadFilters: [...this.algo.roadFilters] }, locked: this.algoLocked }
        : null,
    };
  }

  private scheduleDriveAutoSync(): void {
    if (!this.driveConfig.autoSync || !this.driveClient.isConnected()) return;
    if (this.driveAutoSyncTimer !== null) {
      window.clearTimeout(this.driveAutoSyncTimer);
    }
    this.driveAutoSyncTimer = window.setTimeout(() => {
      this.driveAutoSyncTimer = null;
      void this.syncDriveNow(true);
    }, 1500);
  }

  private async connectAndSyncDrive(): Promise<void> {
    const clientId = this.driveConfig.clientId.trim();
    if (!isValidGoogleClientId(clientId)) {
      this.driveStatus = 'error';
      this.driveErrorMsg = '有効な Client ID (*.apps.googleusercontent.com) を入力してください';
      if (this.activeTab === 'logs') this.renderActiveTab();
      return;
    }

    this.driveStatus = 'signing_in';
    this.driveErrorMsg = '';
    if (this.activeTab === 'logs') this.renderActiveTab();

    try {
      await this.driveClient.connect(clientId, '');
      await this.syncDriveNow(false);
    } catch (err) {
      this.driveStatus = 'error';
      this.driveErrorMsg = err instanceof Error ? err.message : 'Google認証に失敗しました';
      if (this.activeTab === 'logs') this.renderActiveTab();
      this.toast(this.driveErrorMsg, 'error');
    }
  }

  private async syncDriveNow(silent: boolean): Promise<void> {
    const clientId = this.driveConfig.clientId.trim();
    if (!isValidGoogleClientId(clientId)) {
      this.driveStatus = 'error';
      this.driveErrorMsg = 'Client ID が未設定です';
      if (this.activeTab === 'logs') this.renderActiveTab();
      return;
    }

    this.driveStatus = 'syncing';
    this.driveErrorMsg = '';
    if (this.activeTab === 'logs') this.renderActiveTab();

    try {
      const { fileId, result } = await this.driveClient.sync(
        this.buildLocalDrivePayload(),
        this.driveConfig.fileId,
        clientId
      );

      this.savedSessions = result.merged.sessions;
      persistSavedSessions(this.savedSessions);

      if (result.merged.pinnedPhysics) {
        this.globalParams = { ...DEFAULT_GLOBAL_PARAMS, ...result.merged.pinnedPhysics.params };
        this.physicsLocked = result.merged.pinnedPhysics.locked;
        this.physicsPinned = true;
        savePinnedPhysics(this.globalParams, this.physicsLocked);
      }
      if (result.merged.pinnedAlgo) {
        this.algo = {
          ...DEFAULT_ALGO_PARAMS,
          ...result.merged.pinnedAlgo.algo,
          roadFilters: [...result.merged.pinnedAlgo.algo.roadFilters],
        };
        this.algoLocked = result.merged.pinnedAlgo.locked;
        this.algoPinned = true;
        savePinnedAlgo(this.algo, this.algoLocked);
      }

      const syncedAt = result.merged.updatedAt;
      this.driveConfig.fileId = fileId;
      this.driveConfig.lastSyncedAt = syncedAt;
      this.driveConfig.tombstones = result.merged.deletedSessions;
      this.driveConfig.pendingSync = false;
      saveDrivePendingSync(false);
      saveDriveSyncMeta(syncedAt, fileId, result.merged.deletedSessions);

      this.driveStatus = 'synced';
      this.renderHud();
      this.renderTabs();
      if (this.activeTab === 'logs') this.renderActiveTab();

      if (!silent) {
        const diffMsg =
          result.addedFromRemote > 0 || result.updatedFromRemote > 0 || result.removedByTombstone > 0
            ? `（追加${result.addedFromRemote} / 更新${result.updatedFromRemote} / 削除反映${result.removedByTombstone}）`
            : '';
        this.toast(`Google ドライブ同期完了${diffMsg}`, 'success');
      }
    } catch (err) {
      this.driveStatus = 'error';
      this.driveErrorMsg = err instanceof Error ? err.message : 'Google ドライブ同期に失敗しました';
      if (this.activeTab === 'logs') this.renderActiveTab();
      if (!silent) {
        this.toast(this.driveErrorMsg, 'error');
      }
    }
  }

  private exportSessionsJson(): void {
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      sessions: this.savedSessions,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cornerlab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.toast('バックアップJSONを書き出しました', 'success');
  }

  private async importBackupFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const imported = normalizeImportedBackup(parsed);
      if (imported.length === 0) {
        this.toast('有効なセッションが見つかりませんでした', 'warn');
        return;
      }
      const existingIds = new Set(this.savedSessions.map((s) => s.id));
      const merged = [
        ...imported.filter((s) => !existingIds.has(s.id)),
        ...this.savedSessions,
      ];
      if (!persistSavedSessions(merged)) {
        this.toast('保存容量の上限を超えました', 'error');
        return;
      }
      this.savedSessions = merged;
      this.handleLocalSyncMutation(true);
      this.renderTabs();
      this.renderActiveTab();
      this.toast(`${imported.length} 件のセッションを取り込みました`, 'success');
    } catch {
      this.toast('JSONファイルの読み込みに失敗しました', 'error');
    }
  }

  private buildFormulaModalHtml(): string {
    return `
      <div class="cl-modal">
        <div class="cl-modal-header">
          <span class="cl-modal-title">${icon('info', 16)}<span>物理モデル・計算式・安全前提</span></span>
          <button type="button" class="cl-tool-btn cl-tool-btn--icon" data-action="close-modal" aria-label="閉じる">
            ${icon('close', 15)}
          </button>
        </div>
        <div class="cl-modal-body">
          <div class="cl-disclaimer-box">
            <strong>安全免責事項:</strong> 本ツールの算出値は地図座標・DEM標高・簡易剛体モデルに基づく理論参考値です。実際の路面では砂・落ち葉・濡れ・わだち・対向車・ブラインド等により限界速度が大きく低下します。公道走行時は法定制限速度および視界内の安全余力を最優先してください。
          </div>

          <div>
            <strong>1. 代表半径 (14m弧長窓 R_rep) と有効旋回半径 (接線円弧 R_eff)</strong>
            <div class="cl-formula-block">R_avg = arcSpanM / max(0.05, totalAngleRad)
R_window = 1 / max( |sum(dTheta)| / span )   (14m 弧長窓)
R_rep = clamp(R_window, R_min, R_avg)

dw = max(0, W_lane - 0.8)
geomDelta = max(0, dw / max(0.05, 1 - cos(phi/2)) - 0.5 * dw)
R_eff = R_rep + min(geomDelta, min(25, max(0.85 * R_rep, 3.0 * dw)))</div>
            <div style="margin-top:4px;font-size:11px;color:var(--text-secondary)">※ 単一点ノイズによる R_min の過小評価を抑えつつ複合コーナーの安全性を維持します。算出速度は実測GPS真値相当であり、機械式メーター表示は保安基準の傾向により実速度より +5〜12% 高めに出ます。</div>
          </div>

          <div>
            <strong>2. 合成重心高とハングオフ実効角</strong>
            <div class="cl-formula-block">M = m_bike + m_rider + m_gear
h_CG = (m_bike * h_bike + (m_rider + m_gear) * h_rider) / M
dy_CG = ((m_rider + m_gear) / M) * hangOffM
delta_theta_HO = atan(dy_CG / h_CG)</div>
          </div>

          <div>
            <strong>3. 連成摩擦円 (バンク角 beta &amp; 勾配 g_eff, f_long)</strong>
            <div class="cl-formula-block">u = v^2 / R_eff,  g_eff = g * cos(gamma),  f_long = g * sin(gamma)
(u*cos(beta) - g_eff*sin(beta))^2 + f_long^2 &lt;= mu_eff^2 * (g_eff*cos(beta) + u*sin(beta))^2
解なし（急勾配等で摩擦上限超過）の場合は v_mu = 0</div>
          </div>

          <div>
            <strong>4. タイヤクラウン幅とバンク角限界</strong>
            <div class="cl-formula-block">t = 0.48 * rearTireWidthMm / 1000
v_bank = sqrt( max(0, g_eff * R_eff * tan(phi_cg_road_max + beta)) )</div>
          </div>

          <div>
            <strong>5. 見通し停止距離・ストッピー上限</strong>
            <div class="cl-formula-block">a_stoppie = g_eff * (b_front / h_CG) + g * sin(gamma)
a_max = min(0.85 * mu_eff * g_eff + g * sin(gamma), a_stoppie)
v_sight = -a_max * t_r + sqrt((a_max * t_r)^2 + 2 * a_max * d_sight)
v_ref = min( min(v_mu, v_bank) * SF, v_sight )</div>
          </div>
        </div>
      </div>
    `;
  }

  private toast(message: string, kind: 'info' | 'success' | 'warn' | 'error' = 'info'): void {
    const el = document.createElement('div');
    el.className = `cl-toast cl-toast--${kind}`;
    const iconName =
      kind === 'success' ? 'check' : kind === 'warn' || kind === 'error' ? 'warning' : 'info';
    el.innerHTML = `${icon(iconName, 14)}<span>${escapeHtml(message)}</span>`;
    this.toastContainerEl.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 3200);
  }
}
