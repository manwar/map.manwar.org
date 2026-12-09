/**
 * status.js — Connection indicators: the header pill (desktop) and the
 * routing badge under the route buttons.
 */

import { byId } from './utils.js';

const BADGE_STYLES = {
    ok:      { btn: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100', dot: 'bg-emerald-500' },
    loading: { btn: 'bg-blue-50 text-blue-700 border-blue-200',                               dot: 'bg-blue-500 animate-ping' },
    error:   { btn: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',             dot: 'bg-rose-500' },
};

/**
 * Cursor and hover classes for an indicator. On public deployments the
 * element has no data-action (see applyDeploymentMode in app.js) and must
 * look and behave as plain text, so hover styles are dropped and clicks pass through.
 */
function interactivity(el, colourClasses) {
    if (el.hasAttribute('data-action')) return `cursor-pointer ${colourClasses}`;
    return `cursor-default pointer-events-none ${colourClasses.replace(/hover:\S+/g, '').replace(/\s+/g, ' ').trim()}`;
}

const PILL_STYLES = {
    ok:      { pill: 'bg-emerald-50/90 hover:bg-emerald-100/80 border-emerald-200/90 text-emerald-900', dot: 'bg-emerald-500' },
    loading: { pill: 'bg-blue-50/90 hover:bg-blue-100/80 border-blue-200/90 text-blue-900',             dot: 'bg-blue-500 animate-pulse' },
    error:   { pill: 'bg-rose-50/90 hover:bg-rose-100/80 border-rose-200/90 text-rose-900',             dot: 'bg-rose-500' },
};

/** Badge under "Find Shortest Route" (mode: ok | loading | error). */
export function setRoutingBadge(mode, label) {
    const style = BADGE_STYLES[mode] || BADGE_STYLES.error;
    const badge = byId('routingEngineBadge');
    badge.className =
        `inline-flex items-center gap-1 text-[11px] font-mono-code px-2 py-0.5 rounded-md border ${interactivity(badge, style.btn)}`;
    byId('routingEngineDot').className = `w-1.5 h-1.5 rounded-full ${style.dot}`;
    byId('routingEngineLabel').textContent = label;
}

/** Header pill showing which API the map came from. */
export function setHeaderStatus(mode, label, detail) {
    const style = PILL_STYLES[mode] || PILL_STYLES.error;
    const pill = byId('liveSourcePill');
    pill.className =
        `hidden xl:flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[11px] font-medium transition-colors ${interactivity(pill, style.pill)}`;
    byId('liveStatusDot').className = `w-2 h-2 rounded-full ${style.dot}`;
    byId('liveRepoLabel').textContent = label;
    byId('liveTimestamp').textContent = detail ? `• ${detail}` : '';
}
