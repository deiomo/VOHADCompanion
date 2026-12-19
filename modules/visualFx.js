export const DEFAULT_VISUAL_THEME = 'undertale';
export const VISUAL_THEMES = {
    [DEFAULT_VISUAL_THEME]: 'Undertale (default)',
    duskfall: 'Duskfall',
};
// Old theme ids that live on in saved settings.
const RENAMED_THEMES = { starfall: 'duskfall' };

const ENCOUNTER_MS = 1300;
const DEFENSE_MS = 650;
const RESULT_MS = 2300;

// Ambient particles per battle class: more and busier as the stakes rise.
const AMBIENT_PARTICLES = {
    'NORMAL BATTLE': 10,
    'MINI-BOSS': 14,
    'BOSS': 20,
    'CLIMAX BATTLE': 26,
    'BATTLE OF HOPES AND DREAMS': 30,
};

let overlayRoot = null;
let backdrop = null;
let ambientKey = null;
const timers = {};

export function resolveVisualTheme(theme) {
    if (typeof theme === 'string' && Object.hasOwn(RENAMED_THEMES, theme)) return RENAMED_THEMES[theme];
    return typeof theme === 'string' && Object.hasOwn(VISUAL_THEMES, theme) ? theme : DEFAULT_VISUAL_THEME;
}

function ensureOverlayRoot() {
    if (overlayRoot) return overlayRoot;

    overlayRoot = document.createElement('div');
    overlayRoot.id = 'vohad-fx-overlay';
    overlayRoot.setAttribute('aria-hidden', 'true');
    overlayRoot.innerHTML = `
        <div class="vohad-fx-ambient"></div>
        <div class="vohad-fx-particles"></div>
        <div class="vohad-fx-phase"></div>
        <div class="vohad-fx-impact"></div>
        <div class="vohad-fx-encounter">
            <div class="vohad-fx-rays"></div>
            <div class="vohad-fx-streaks"><i></i><i></i><i></i></div>
            <div class="vohad-fx-ring"></div>
            <div class="vohad-fx-burst"></div>
            <div class="vohad-fx-soul">❤&#xFE0E;</div>
        </div>
        <div class="vohad-fx-result">
            <div class="vohad-fx-result-burst"></div>
            <div class="vohad-fx-break"><span>❤&#xFE0E;</span><span>❤&#xFE0E;</span></div>
            <div class="vohad-fx-banner"></div>
        </div>
    `;
    document.body.appendChild(overlayRoot);
    return overlayRoot;
}

// Persistent Duskfall overlays are above the chat and floating HUD. Cut out the HUD's
// actual rectangle, even while it is being dragged, resized, docked or redrawn.
let hudCutoutFrame = null;
let lastHudCutout = '';

function updateHudCutout() {
    const hud = document.getElementById('vohad-hud');
    const rect = hud?.getBoundingClientRect();
    const viewport = overlayRoot.getBoundingClientRect();
    let cutout = '';
    if (rect?.width && rect.height) {
        const x1 = Math.max(0, Math.floor(rect.left - viewport.left));
        const y1 = Math.max(0, Math.floor(rect.top - viewport.top));
        const x2 = Math.min(Math.ceil(viewport.width), Math.ceil(rect.right - viewport.left));
        const y2 = Math.min(Math.ceil(viewport.height), Math.ceil(rect.bottom - viewport.top));
        if (x2 > x1 && y2 > y1) {
            // An even-odd polygon cuts a rectangular hole out of the full-screen overlay.
            cutout = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x1}px ${y1}px, ${x1}px ${y2}px, ${x2}px ${y2}px, ${x2}px ${y1}px, ${x1}px ${y1}px, 0 0)`;
        }
    }
    if (cutout !== lastHudCutout) {
        if (cutout) overlayRoot.style.setProperty('--vohad-hud-cutout', cutout);
        else overlayRoot.style.removeProperty('--vohad-hud-cutout');
        lastHudCutout = cutout;
    }
    hudCutoutFrame = requestAnimationFrame(updateHudCutout);
}

function syncHudCutout(enabled) {
    if (enabled) {
        if (hudCutoutFrame === null) updateHudCutout();
        return;
    }
    if (hudCutoutFrame !== null) cancelAnimationFrame(hudCutoutFrame);
    hudCutoutFrame = null;
    overlayRoot?.style.removeProperty('--vohad-hud-cutout');
    lastHudCutout = '';
}

function randomBetween(min, max) {
    return min + Math.random() * (max - min);
}

function fillParticles(container, count, makeVars) {
    const particles = [];
    for (let i = 0; i < count; i++) {
        const particle = document.createElement('i');
        for (const [name, value] of Object.entries(makeVars(i, count))) {
            particle.style.setProperty(name, value);
        }
        particles.push(particle);
    }
    container.replaceChildren(...particles);
}

function burstVars(minDist, maxDist) {
    return (i, count) => {
        const angle = (i / count) * Math.PI * 2 + randomBetween(-0.2, 0.2);
        const dist = randomBetween(minDist, maxDist);
        return {
            '--dx': `${(Math.cos(angle) * dist).toFixed(1)}vmin`,
            '--dy': `${(Math.sin(angle) * dist).toFixed(1)}vmin`,
            '--size': `${randomBetween(5, 12).toFixed(1)}px`,
            '--delay': `${randomBetween(0, 0.12).toFixed(2)}s`,
            '--spin': `${Math.round(randomBetween(-260, 260))}deg`,
        };
    };
}

// Restart a CSS animation class and remove it when the effect is over.
function playEffect(el, key, durationMs, className = 'active') {
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth; // Force reflow so the animation restarts
    el.classList.add(className);
    clearTimeout(timers[key]);
    timers[key] = setTimeout(() => el.classList.remove(className), durationMs);
}

function triggerEncounter() {
    const root = ensureOverlayRoot();
    fillParticles(root.querySelector('.vohad-fx-burst'), 14, burstVars(18, 34));
    playEffect(root.querySelector('.vohad-fx-encounter'), 'encounter', ENCOUNTER_MS);
}

function triggerDefense() {
    const root = ensureOverlayRoot();
    playEffect(root.querySelector('.vohad-fx-impact'), 'impact', DEFENSE_MS);
    playEffect(document.getElementById('chat') || document.body, 'shake', DEFENSE_MS, 'vohad-defense-shake');
}

function triggerResult(kind) {
    const root = ensureOverlayRoot();
    const resultEl = root.querySelector('.vohad-fx-result');
    resultEl.dataset.kind = kind;
    const labels = { victory: 'Victory', escape: 'Escaped', truce: 'Truce' };
    resultEl.querySelector('.vohad-fx-banner').textContent = labels[kind] ?? '';
    fillParticles(root.querySelector('.vohad-fx-result-burst'), kind === 'victory' ? 28 : 12, burstVars(20, 44));
    playEffect(resultEl, 'result', RESULT_MS);
}

function stopResult() {
    clearTimeout(timers.result);
    overlayRoot?.querySelector('.vohad-fx-result')?.classList.remove('active');
}

function syncAmbientParticles(battleClass) {
    if (!battleClass) {
        ambientKey = null;
        overlayRoot?.querySelector('.vohad-fx-particles')?.replaceChildren();
        return;
    }

    const key = `${document.body.dataset.vohadTheme}|${battleClass}`;
    if (key === ambientKey) return;
    ambientKey = key;
    const container = ensureOverlayRoot().querySelector('.vohad-fx-particles');

    // Keep particles near the left and right edges so they frame the chat instead of covering it.
    fillParticles(container, AMBIENT_PARTICLES[battleClass] ?? 10, (i) => {
        const r = Math.random();
        const duration = randomBetween(5, 10);
        return {
            '--x': `${(i % 2 ? 84 + r * 15 : r * 15).toFixed(1)}%`,
            '--y': `${randomBetween(5, 95).toFixed(1)}%`,
            '--size': `${randomBetween(2, 6).toFixed(1)}px`,
            '--dur': `${duration.toFixed(2)}s`,
            '--delay': `${(-Math.random() * duration).toFixed(2)}s`,
            '--drift': `${Math.round(randomBetween(-40, 40))}px`,
            '--alpha': randomBetween(0.45, 0.95).toFixed(2),
        };
    });
}

/**
 * The battle backdrop: black everywhere except a hole over the chat column, so the sides go
 * dark while the chat keeps its own colour. It sits right above SillyTavern's background
 * (#bg1), under the chat, sprites and panels.
 */
function ensureBackdrop() {
    if (backdrop?.isConnected) return backdrop;
    backdrop = document.createElement('div');
    backdrop.id = 'vohad-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    const bg = document.getElementById('bg1');
    if (bg?.parentElement) bg.after(backdrop);
    else document.body.prepend(backdrop);
    const place = () => {
        const sheld = document.getElementById('sheld');
        const rect = sheld?.getBoundingClientRect();
        // No column (or a full-width one on phones): nothing beside it to darken.
        const full = !rect || rect.width >= window.innerWidth - 2;
        backdrop.style.display = full ? 'none' : '';
        if (full) return;
        backdrop.style.left = `${Math.round(rect.left)}px`;
        backdrop.style.width = `${Math.round(rect.width)}px`;
    };
    place();
    window.addEventListener('resize', place);
    const sheld = document.getElementById('sheld');
    if (sheld) {
        new ResizeObserver(place).observe(sheld);
        // Movable UI changes the column's position through its style attribute.
        new MutationObserver(place).observe(sheld, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    return backdrop;
}

export function updateVisualFxForState(state, prevState, settings) {
    if (!settings.enabled || !settings.visualFx.enabled) {
        clearVisualFx();
        return;
    }

    const fx = settings.visualFx;
    ensureOverlayRoot();
    document.body.dataset.vohadTheme = resolveVisualTheme(fx.theme);

    syncHudCutout(state.inCombat && document.body.dataset.vohadTheme === 'duskfall' && (fx.ambientOverlays || state.isDefense));

    if (state.inCombat) {
        const battleClass = state.battleClass || 'NORMAL BATTLE';
        document.body.classList.add('vohad-combat-active');
        document.body.dataset.vohadClass = battleClass;
        if (fx.blackSides !== false) ensureBackdrop();
        document.body.classList.toggle('vohad-black-sides', fx.blackSides !== false);
        document.body.classList.toggle('vohad-ambient-enabled', Boolean(fx.ambientOverlays));
        document.body.classList.toggle('vohad-defense-phase', Boolean(state.isDefense));
        document.body.classList.remove('vohad-gameover-dim');
        syncAmbientParticles(fx.ambientOverlays ? battleClass : null);

        stopResult();
        if (!prevState.inCombat && fx.encounterFlash) triggerEncounter();

        if (state.isDefense && !prevState.isDefense && fx.defenseShake) {
            triggerDefense();
        }
    } else {
        document.body.classList.remove('vohad-combat-active', 'vohad-ambient-enabled', 'vohad-defense-phase', 'vohad-black-sides');
        delete document.body.dataset.vohadClass;
        document.body.classList.toggle('vohad-gameover-dim', Boolean(state.isGameOver));
        syncAmbientParticles(null);

        if (prevState.inCombat && fx.resultEffects !== false) {
            if (state.isGameOver) triggerResult('gameover');
            else if (state.isResult) triggerResult(state.outcome);
        }
    }
}

export function clearVisualFx() {
    syncHudCutout(false);
    for (const key of Object.keys(timers)) clearTimeout(timers[key]);
    if (overlayRoot) {
        for (const el of overlayRoot.querySelectorAll('.active')) el.classList.remove('active');
    }
    syncAmbientParticles(null);
    document.body.classList.remove('vohad-combat-active', 'vohad-ambient-enabled', 'vohad-defense-phase', 'vohad-gameover-dim', 'vohad-black-sides');
    delete document.body.dataset.vohadClass;
    delete document.body.dataset.vohadTheme;
    const chatEl = document.getElementById('chat') || document.body;
    chatEl.classList.remove('vohad-defense-shake');
}
