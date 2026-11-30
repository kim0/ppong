import type {ControlScheme, GameMode, PlaySubMode} from '../types';

export interface TouchOverlayCallbacks {
  onSplitZone: (zone: 'jet' | 'suction', active: boolean, cancelled?: boolean) => void;
}

/**
 * Manages optional Split-Thumb mobile touch zones and soft non-blocking portrait
 * orientation prompt with graceful Fullscreen + landscape lock attempt on tap.
 */
export class TouchOverlay {
  private root: HTMLElement;
  private cb: TouchOverlayCallbacks;
  private splitContainer: HTMLDivElement;
  private rotateBanner: HTMLDivElement;
  private dismissedRotate = false;

  constructor(host: HTMLElement, callbacks: TouchOverlayCallbacks) {
    this.cb = callbacks;
    this.root = document.createElement('div');
    this.root.className = 'fixed inset-0 pointer-events-none z-20';
    host.appendChild(this.root);

    // Split-Thumb right-edge zones (hidden unless split-thumb scheme + playing 1P)
    this.splitContainer = document.createElement('div');
    this.splitContainer.className =
      'hidden fixed right-3 top-1/2 -translate-y-1/2 flex flex-col gap-3 pointer-events-auto';

    const jetBtn = document.createElement('button');
    jetBtn.type = 'button';
    jetBtn.setAttribute('aria-label', 'Plasma Jet');
    jetBtn.className =
      'w-20 h-24 rounded-xl border border-white/25 bg-black/45 text-white/85 text-xs font-semibold tracking-wider uppercase active:bg-white/20 transition-colors';
    jetBtn.textContent = 'Jet';
    jetBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onSplitZone('jet', true);
    });
    const endJet = (): void => this.cb.onSplitZone('jet', false);
    jetBtn.addEventListener('pointerup', endJet);
    jetBtn.addEventListener('pointercancel', endJet);
    jetBtn.addEventListener('pointerleave', endJet);

    const sucBtn = document.createElement('button');
    sucBtn.type = 'button';
    sucBtn.setAttribute('aria-label', 'Hold to pull, release to blast');
    sucBtn.className =
      'w-20 h-24 rounded-xl border border-white/25 bg-black/45 text-white/85 text-xs font-semibold tracking-wider uppercase active:bg-white/20 transition-colors';
    sucBtn.textContent = 'Hold to pull';
    sucBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sucBtn.setPointerCapture(e.pointerId);
      this.cb.onSplitZone('suction', true);
    });
    sucBtn.addEventListener('pointerup', () => this.cb.onSplitZone('suction', false));
    sucBtn.addEventListener('lostpointercapture', () => this.cb.onSplitZone('suction', false, true));

    this.splitContainer.append(jetBtn, sucBtn);

    // Soft non-blocking portrait rotate hint (narrow portrait mobile only)
    this.rotateBanner = document.createElement('div');
    this.rotateBanner.className =
      'hidden fixed bottom-12 left-1/2 -translate-x-1/2 pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-lg bg-black/85 border border-white/20 text-xs text-white/90 whitespace-nowrap';
    const label = document.createElement('span');
    label.textContent = 'Rotate to landscape for widest arena';
    const lockBtn = document.createElement('button');
    lockBtn.type = 'button';
    lockBtn.className = 'text-white font-semibold underline underline-offset-2';
    lockBtn.textContent = 'Fullscreen';
    lockBtn.addEventListener('click', () => {
      this.requestLandscapeFullscreen();
    });
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.setAttribute('aria-label', 'Dismiss orientation hint');
    dismissBtn.className = 'text-white/60 hover:text-white px-1';
    dismissBtn.textContent = '×';
    dismissBtn.addEventListener('click', () => {
      this.dismissedRotate = true;
      this.rotateBanner.classList.add('hidden');
    });
    this.rotateBanner.append(label, lockBtn, dismissBtn);

    this.root.append(this.splitContainer, this.rotateBanner);
  }

  private requestLandscapeFullscreen(): void {
    const docEl = document.documentElement;
    if (docEl.requestFullscreen) {
      void docEl.requestFullscreen().catch(() => {});
    }
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (orientation?.lock) {
      void orientation.lock('landscape').catch(() => {});
    }
  }

  update(mode: GameMode, subMode: PlaySubMode, scheme: ControlScheme): void {
    const showSplit = mode === 'playing' && subMode === '1p' && scheme === 'split-thumb';
    this.splitContainer.classList.toggle('hidden', !showSplit);

    const isNarrowPortrait =
      !this.dismissedRotate &&
      typeof window !== 'undefined' &&
      window.innerWidth < 560 &&
      window.innerHeight > window.innerWidth * 1.15;
    this.rotateBanner.classList.toggle('hidden', !isNarrowPortrait);
  }

  destroy(): void {
    this.root.remove();
  }
}
