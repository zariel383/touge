export type BottomSheetSnap = 'peek' | 'half' | 'full';

export interface BottomSheetOptions {
  sheetEl: HTMLElement;
  handleEl: HTMLElement;
  headerEl?: HTMLElement;
  onSnapChange?: (snap: BottomSheetSnap) => void;
}

const SNAP_ORDER: BottomSheetSnap[] = ['peek', 'half', 'full'];

/**
 * Manages a 3-snap draggable bottom sheet on viewports < 1024px.
 * On desktop (>= 1024px) the dock sits fixed on the right and this controller is a noop.
 */
export class BottomSheetController {
  private readonly sheetEl: HTMLElement;
  private readonly handleEl: HTMLElement;
  private readonly headerEl?: HTMLElement;
  private readonly onSnapChange?: (snap: BottomSheetSnap) => void;
  private readonly mobileMq: MediaQueryList;
  private dragCaptureEl: HTMLElement | null = null;

  private snap: BottomSheetSnap = 'peek';
  private dragging = false;
  private activePointerId: number | null = null;
  private startY = 0;
  private lastY = 0;
  private lastTime = 0;
  private velocityY = 0;
  private baseTranslateY = 0;
  private currentTranslateY = 0;
  private movedPx = 0;

  constructor(opts: BottomSheetOptions) {
    this.sheetEl = opts.sheetEl;
    this.handleEl = opts.handleEl;
    this.headerEl = opts.headerEl;
    this.onSnapChange = opts.onSnapChange;
    this.mobileMq = window.matchMedia('(max-width: 1023px)');

    this.bindDragTarget(this.handleEl);
    if (this.headerEl) {
      this.bindDragTarget(this.headerEl);
    }
    this.mobileMq.addEventListener('change', this.onMediaChange);
    window.addEventListener('resize', this.onResize);

    this.applySnap(this.snap, false);
  }

  private bindDragTarget(el: HTMLElement): void {
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerUp);
  }

  private unbindDragTarget(el: HTMLElement): void {
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointercancel', this.onPointerUp);
  }

  public isMobile(): boolean {
    return this.mobileMq.matches;
  }

  public getSnap(): BottomSheetSnap {
    return this.snap;
  }

  public setSnap(snap: BottomSheetSnap, notify = true): void {
    this.snap = snap;
    this.applySnap(snap, notify);
  }

  public cycleSnap(): void {
    const idx = SNAP_ORDER.indexOf(this.snap);
    const next = SNAP_ORDER[(idx + 1) % SNAP_ORDER.length];
    this.setSnap(next, true);
  }

  public destroy(): void {
    this.unbindDragTarget(this.handleEl);
    if (this.headerEl) {
      this.unbindDragTarget(this.headerEl);
    }
    this.mobileMq.removeEventListener('change', this.onMediaChange);
    window.removeEventListener('resize', this.onResize);
  }

  private getSnapTranslateY(snap: BottomSheetSnap): number {
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const sheetH = this.sheetEl.getBoundingClientRect().height || vh * 0.9;
    const peekVisible = 148;
    const halfVisible = Math.max(peekVisible + 80, vh * 0.54);

    if (snap === 'full') return 0;
    if (snap === 'half') return Math.max(0, sheetH - halfVisible);
    return Math.max(0, sheetH - peekVisible);
  }

  private applySnap(snap: BottomSheetSnap, notify: boolean): void {
    this.sheetEl.dataset.snap = snap;
    if (!this.isMobile()) {
      this.sheetEl.style.transform = '';
      this.sheetEl.classList.remove('is-dragging');
      return;
    }

    const ty = this.getSnapTranslateY(snap);
    this.currentTranslateY = ty;
    this.sheetEl.classList.remove('is-dragging');
    this.sheetEl.style.transform = `translate3d(0, ${ty}px, 0)`;

    if (notify) {
      this.onSnapChange?.(snap);
    }
  }

  private readonly onMediaChange = (): void => {
    this.applySnap(this.snap, true);
  };

  private readonly onResize = (): void => {
    if (!this.dragging) {
      this.applySnap(this.snap, false);
    }
  };

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (!this.isMobile()) return;
    // Allow interactive buttons inside header bar (e.g., quick expand or reverse) to work normally
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) return;

    this.dragging = true;
    this.activePointerId = ev.pointerId;
    this.startY = ev.clientY;
    this.lastY = ev.clientY;
    this.lastTime = performance.now();
    this.velocityY = 0;
    this.movedPx = 0;
    this.baseTranslateY = this.getSnapTranslateY(this.snap);
    this.currentTranslateY = this.baseTranslateY;

    const captureEl = (ev.currentTarget as HTMLElement | null) ?? this.handleEl;
    this.dragCaptureEl = captureEl;
    this.sheetEl.classList.add('is-dragging');
    try {
      captureEl.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    if (!this.dragging || ev.pointerId !== this.activePointerId) return;

    const dy = ev.clientY - this.startY;
    this.movedPx = Math.max(this.movedPx, Math.abs(dy));

    const now = performance.now();
    const dt = Math.max(1, now - this.lastTime);
    this.velocityY = (ev.clientY - this.lastY) / dt; // px/ms
    this.lastY = ev.clientY;
    this.lastTime = now;

    const maxTy = this.getSnapTranslateY('peek');
    const nextTy = Math.max(0, Math.min(maxTy + 24, this.baseTranslateY + dy));
    this.currentTranslateY = nextTy;
    this.sheetEl.style.transform = `translate3d(0, ${nextTy}px, 0)`;
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (!this.dragging || ev.pointerId !== this.activePointerId) return;
    this.dragging = false;
    this.activePointerId = null;

    const captureEl = this.dragCaptureEl ?? this.handleEl;
    this.dragCaptureEl = null;
    try {
      captureEl.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore
    }

    // Tap on handle cycles snap state
    if (this.movedPx < 8) {
      this.cycleSnap();
      return;
    }

    // Velocity-assisted snap selection
    if (this.velocityY < -0.45) {
      const idx = SNAP_ORDER.indexOf(this.snap);
      this.setSnap(SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, idx + 1)], true);
      return;
    }
    if (this.velocityY > 0.45) {
      const idx = SNAP_ORDER.indexOf(this.snap);
      this.setSnap(SNAP_ORDER[Math.max(0, idx - 1)], true);
      return;
    }

    // Nearest snap distance
    let bestSnap: BottomSheetSnap = 'peek';
    let bestDist = Infinity;
    for (const candidate of SNAP_ORDER) {
      const dist = Math.abs(this.currentTranslateY - this.getSnapTranslateY(candidate));
      if (dist < bestDist) {
        bestDist = dist;
        bestSnap = candidate;
      }
    }
    this.setSnap(bestSnap, true);
  };
}
