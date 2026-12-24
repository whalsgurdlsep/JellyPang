type ScreenOrientationWithLock = ScreenOrientation & {
  lock?: (orientation: string) => Promise<void>;
};

export interface MobileInputSnapshot {
  axisX: number;
  axisY: number;
  jumpPressed: boolean;
}

const SECTOR_THRESHOLD = Math.sin(Math.PI / 8); // 22.5 deg for equal 45-deg 8-way sectors

function safeSetPointerCapture(el: HTMLElement, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Ignore when pointerId is synthetic or not capture-eligible
  }
}

export class MobileControls {
  private readonly rotateOverlay: HTMLDivElement;
  private readonly rotateHint: HTMLDivElement | null;
  private readonly rotateLandscapeBtn: HTMLButtonElement | null;
  private readonly rotateDismissBtn: HTMLButtonElement | null;
  private readonly root: HTMLDivElement;
  private readonly dpad: HTMLDivElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly fullscreenBtn: HTMLButtonElement | null;
  private readonly keyUp: HTMLElement | null;
  private readonly keyDown: HTMLElement | null;
  private readonly keyLeft: HTMLElement | null;
  private readonly keyRight: HTMLElement | null;
  private readonly onInteract: () => void;

  private mobileMode: boolean;
  private gameplayActive = false;
  private portraitDismissed = false;
  private orientationTimer: number | null = null;

  private movePointerId: number | null = null;
  private jumpPointerId: number | null = null;
  private axisX = 0;
  private axisY = 0;
  private jumpQueued = false;

  constructor(onInteract: () => void) {
    this.onInteract = onInteract;
    this.rotateOverlay = document.getElementById('rotate-overlay') as HTMLDivElement;
    this.rotateHint = document.getElementById('rotate-hint') as HTMLDivElement | null;
    this.rotateLandscapeBtn = document.getElementById('rotate-landscape-btn') as HTMLButtonElement | null;
    this.rotateDismissBtn = document.getElementById('rotate-dismiss-btn') as HTMLButtonElement | null;
    this.root = document.getElementById('mobile-controls') as HTMLDivElement;
    this.dpad = document.getElementById('mobile-dpad') as HTMLDivElement;
    this.jumpBtn = document.getElementById('mobile-jump') as HTMLButtonElement;
    this.fullscreenBtn = document.getElementById('mobile-fullscreen-btn') as HTMLButtonElement | null;

    this.keyUp = this.dpad.querySelector('[data-dir="up"]');
    this.keyDown = this.dpad.querySelector('[data-dir="down"]');
    this.keyLeft = this.dpad.querySelector('[data-dir="left"]');
    this.keyRight = this.dpad.querySelector('[data-dir="right"]');

    const params = new URLSearchParams(window.location.search);
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    this.mobileMode = coarse || (navigator.maxTouchPoints ?? 0) > 0 || params.get('mobile') === '1';

    this.bindEvents();
    this.updateOrientation();
    this.syncVisibility();
  }

  isMobileMode(): boolean {
    return this.mobileMode;
  }

  enableTouchMode(): void {
    if (this.mobileMode) return;
    this.mobileMode = true;
    this.updateOrientation();
    this.syncVisibility();
  }

  setGameplayActive(active: boolean): void {
    if (this.gameplayActive === active) return;
    this.gameplayActive = active;
    if (!active) {
      this.reset();
    }
    this.syncVisibility();
  }

  consumeInput(): MobileInputSnapshot {
    const jumpPressed = this.jumpQueued;
    this.jumpQueued = false;
    return {
      axisX: this.axisX,
      axisY: this.axisY,
      jumpPressed,
    };
  }

  reset(): void {
    this.movePointerId = null;
    this.jumpPointerId = null;
    this.setAxes(0, 0);
    this.jumpQueued = false;
    this.jumpBtn.classList.remove('active');
  }

  private syncVisibility(): void {
    const showControls = this.mobileMode && this.gameplayActive;
    this.root.classList.toggle('hidden', !showControls);
    if (this.fullscreenBtn) {
      const canFs = Boolean(document.documentElement.requestFullscreen) && !document.fullscreenElement;
      this.fullscreenBtn.classList.toggle('hidden', !(showControls && canFs));
    }
  }

  private setAxes(x: number, y: number): void {
    this.axisX = x;
    this.axisY = y;
    this.keyRight?.classList.toggle('active', x > 0);
    this.keyLeft?.classList.toggle('active', x < 0);
    this.keyUp?.classList.toggle('active', y > 0);
    this.keyDown?.classList.toggle('active', y < 0);
  }

  private updateDpadFromPoint(clientX: number, clientY: number): void {
    const rect = this.dpad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const radius = Math.max(1, Math.min(rect.width, rect.height) * 0.5);
    const dist = Math.hypot(dx, dy);
    if (dist < radius * 0.16) {
      this.setAxes(0, 0);
      return;
    }
    const angle = Math.atan2(-dy, dx);
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);
    const ax = nx > SECTOR_THRESHOLD ? 1 : nx < -SECTOR_THRESHOLD ? -1 : 0;
    const ay = ny > SECTOR_THRESHOLD ? 1 : ny < -SECTOR_THRESHOLD ? -1 : 0;
    this.setAxes(ax, ay);
  }

  private updateOrientation = (): void => {
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const isPortrait = vh > vw;
    if (!isPortrait) {
      this.portraitDismissed = false;
    }
    const showRotate = this.mobileMode && isPortrait && !this.portraitDismissed;
    this.rotateOverlay.classList.toggle('hidden', !showRotate);
    this.syncVisibility();
  };

  private scheduleOrientationUpdate = (): void => {
    this.updateOrientation();
    if (this.orientationTimer !== null) {
      window.clearTimeout(this.orientationTimer);
    }
    this.orientationTimer = window.setTimeout(() => {
      this.orientationTimer = null;
      this.updateOrientation();
    }, 150);
  };

  private async requestLandscapeFullscreen(): Promise<void> {
    this.onInteract();
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection on browsers without support
    }
    try {
      const orientation = screen.orientation as ScreenOrientationWithLock | undefined;
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      if (this.rotateHint) {
        this.rotateHint.textContent = '기기 자동 회전을 켠 뒤 휴대폰을 가로로 눕혀 주세요.';
      }
    }
    this.scheduleOrientationUpdate();
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.updateOrientation);
    window.addEventListener('orientationchange', this.scheduleOrientationUpdate);
    screen.orientation?.addEventListener('change', this.scheduleOrientationUpdate);
    window.visualViewport?.addEventListener('resize', this.updateOrientation);
    document.addEventListener('fullscreenchange', () => this.syncVisibility());

    this.rotateOverlay.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    this.rotateLandscapeBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.requestLandscapeFullscreen();
    });

    this.rotateDismissBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onInteract();
      this.portraitDismissed = true;
      this.rotateOverlay.classList.add('hidden');
    });

    this.fullscreenBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.requestLandscapeFullscreen();
    });

    // D-Pad pointer handling (independent left-thumb pointerId)
    this.dpad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enableTouchMode();
      this.onInteract();
      if (this.movePointerId !== null) return;
      this.movePointerId = e.pointerId;
      safeSetPointerCapture(this.dpad, e.pointerId);
      this.updateDpadFromPoint(e.clientX, e.clientY);
    });

    const onDpadMove = (e: PointerEvent) => {
      if (this.movePointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      this.updateDpadFromPoint(e.clientX, e.clientY);
    };

    const onDpadRelease = (e: PointerEvent) => {
      if (this.movePointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      this.movePointerId = null;
      this.setAxes(0, 0);
    };

    this.dpad.addEventListener('pointermove', onDpadMove);
    this.dpad.addEventListener('pointerup', onDpadRelease);
    this.dpad.addEventListener('pointercancel', onDpadRelease);
    this.dpad.addEventListener('lostpointercapture', onDpadRelease);

    // Jump button pointer handling (independent right-thumb pointerId)
    this.jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.enableTouchMode();
      this.onInteract();
      if (this.jumpPointerId === null) {
        this.jumpPointerId = e.pointerId;
        safeSetPointerCapture(this.jumpBtn, e.pointerId);
      }
      this.jumpQueued = true;
      this.jumpBtn.classList.add('active');
    });

    const onJumpRelease = (e: PointerEvent) => {
      if (this.jumpPointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      this.jumpPointerId = null;
      this.jumpBtn.classList.remove('active');
    };

    this.jumpBtn.addEventListener('pointerup', onJumpRelease);
    this.jumpBtn.addEventListener('pointercancel', onJumpRelease);
    this.jumpBtn.addEventListener('lostpointercapture', onJumpRelease);
  }
}
