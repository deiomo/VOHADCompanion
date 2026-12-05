export const DEFAULT_VISUAL_THEME = 'undertale';
export const VISUAL_THEMES = {
    [DEFAULT_VISUAL_THEME]: 'Undertale (default)',
    starfall: 'Starfall',
};

let overlayRoot = null;
let flashTimeout = null;
let shakeTimeout = null;

export function resolveVisualTheme(theme) {
    return typeof theme === 'string' && Object.hasOwn(VISUAL_THEMES, theme) ? theme : DEFAULT_VISUAL_THEME;
}

function ensureOverlayRoot() {
    if (overlayRoot) return overlayRoot;

    overlayRoot = document.createElement('div');
    overlayRoot.id = 'vohad-fx-overlay';
    overlayRoot.setAttribute('aria-hidden', 'true');
    overlayRoot.innerHTML = `
        <div class="vohad-fx-ambient"></div>
        <div class="vohad-fx-encounter">
            <div class="vohad-fx-soul">❤</div>
        </div>
    `;
    document.body.appendChild(overlayRoot);
    return overlayRoot;
}

function triggerEncounterFlash() {
    const root = ensureOverlayRoot();
    const flashEl = root.querySelector('.vohad-fx-encounter');
    if (!flashEl) return;

    flashEl.classList.remove('active');
    void flashEl.offsetWidth; // Force reflow
    flashEl.classList.add('active');

    if (flashTimeout) clearTimeout(flashTimeout);
    flashTimeout = setTimeout(() => {
        flashEl.classList.remove('active');
    }, 650);
}

function triggerDefenseShake() {
    const chatEl = document.getElementById('chat') || document.body;
    chatEl.classList.remove('vohad-defense-shake');
    void chatEl.offsetWidth;
    chatEl.classList.add('vohad-defense-shake');

    if (shakeTimeout) clearTimeout(shakeTimeout);
    shakeTimeout = setTimeout(() => {
        chatEl.classList.remove('vohad-defense-shake');
    }, 450);
}

export function updateVisualFxForState(state, prevState, settings) {
    if (!settings.enabled || !settings.visualFx.enabled) {
        clearVisualFx();
        return;
    }

    ensureOverlayRoot();
    document.body.dataset.vohadTheme = resolveVisualTheme(settings.visualFx.theme);

    if (state.inCombat) {
        document.body.classList.add('vohad-combat-active');
        document.body.dataset.vohadClass = state.battleClass || 'NORMAL BATTLE';
        document.body.classList.toggle('vohad-ambient-enabled', Boolean(settings.visualFx.ambientOverlays));
        document.body.classList.remove('vohad-gameover-dim');

        if (!prevState.inCombat && settings.visualFx.encounterFlash) {
            triggerEncounterFlash();
        }

        if (state.isDefense && !prevState.isDefense && settings.visualFx.defenseShake) {
            triggerDefenseShake();
        }
    } else {
        document.body.classList.remove('vohad-combat-active', 'vohad-ambient-enabled');
        delete document.body.dataset.vohadClass;
        document.body.classList.toggle('vohad-gameover-dim', Boolean(state.isGameOver));
    }
}

export function clearVisualFx() {
    clearTimeout(flashTimeout);
    clearTimeout(shakeTimeout);
    overlayRoot?.querySelector('.vohad-fx-encounter')?.classList.remove('active');
    document.body.classList.remove('vohad-combat-active', 'vohad-ambient-enabled', 'vohad-gameover-dim');
    delete document.body.dataset.vohadClass;
    delete document.body.dataset.vohadTheme;
    const chatEl = document.getElementById('chat') || document.body;
    chatEl.classList.remove('vohad-defense-shake');
}
