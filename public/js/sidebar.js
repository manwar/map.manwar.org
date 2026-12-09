/**
 * sidebar.js — Left panel: tabs, station suggestions, sample routes,
 * line legend, Lines & Nodes explorer, and the route itinerary.
 *
 * Dynamic buttons use data-action attributes; app.js dispatches them.
 */

import { CONFIG } from './config.js';
import { state, getActiveNetwork } from './state.js';
import { byId, escapeHtml, refreshIcons, setHidden } from './utils.js';
import { updateCodePanel } from './code-panel.js';

// =============================================================================
// 1. TABS & MOBILE PANEL
// =============================================================================

const TAB_CLASSES = {
    active: 'tab-btn flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all bg-white text-slate-900 shadow-xs border border-slate-200/80 cursor-pointer',
    inactive: 'tab-btn flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all text-slate-600 hover:text-slate-900 hover:bg-white/60 cursor-pointer'
};

export function switchTab(tabName) {
    ['route', 'lines', 'perl'].forEach(tab => {
        const active = tab === tabName;
        byId(`tab-${tab}`).className = active ? TAB_CLASSES.active : TAB_CLASSES.inactive;
        setHidden(byId(`panel-${tab}`), !active);
    });
    if (tabName === 'perl') updateCodePanel();
}

export function toggleMobileSidebar(forceOpen = null) {
    state.mobileSidebarOpen = typeof forceOpen === 'boolean' ? forceOpen : !state.mobileSidebarOpen;
    byId('sidebarPanel').classList.toggle('sidebar-collapsed-mobile', !state.mobileSidebarOpen);
    byId('mobilePanelToggleText').textContent = state.mobileSidebarOpen ? 'Hide' : 'Planner';
}

// =============================================================================
// 2. STATION SUGGESTIONS & SAMPLE ROUTES
// =============================================================================

/** Fill the <datalist> used by the origin/destination inputs. */
export function populateStationDatalist(network) {
    const datalist = byId('stationsList');
    datalist.innerHTML = '';
    [...network.stationList]
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach(st => {
            const opt = document.createElement('option');
            opt.value = st.name;
            datalist.appendChild(opt);
        });
}

/** "Try:" chips from the server's sample routes (only pairs that exist on the map). */
export function populateSampleRoutes(network) {
    const container = byId('sampleRoutesContainer');
    const pairs = (network.samples || [])
        .filter(([a, b]) => network.stationsByName[a] && network.stationsByName[b])
        .slice(0, 3);

    if (!pairs.length) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML =
        '<span class="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1">Try:</span>' +
        pairs.map(([a, b]) => `
            <button type="button" data-action="useSampleRoute" data-from="${escapeHtml(a)}" data-to="${escapeHtml(b)}"
                title="${escapeHtml(a)} to ${escapeHtml(b)}"
                class="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 border border-slate-200/80 transition-colors cursor-pointer truncate max-w-[170px]">
                ${escapeHtml(a)} → ${escapeHtml(b)}
            </button>`).join('');
}

// =============================================================================
// 3. LEGEND (bottom-left of the map)
// =============================================================================

export function renderLegend(network) {
    byId('mapLegend').innerHTML = network.orderedLines.map(line => {
        const selected = state.highlightedLineId === line.id;
        const tone = selected ? 'bg-slate-900 text-white shadow-2xs' : 'hover:bg-slate-100 text-slate-700';
        return `
            <button type="button" data-action="toggleLineHighlight" data-arg="${escapeHtml(line.id)}"
                class="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full transition-all cursor-pointer ${tone}">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${escapeHtml(line.color)}"></span>
                <span class="truncate max-w-[110px]">${escapeHtml(line.name)}</span>
            </button>`;
    }).join('');
}

// =============================================================================
// 4. LINES & NODES EXPLORER
// =============================================================================

export function renderLinesExplorer(network, filterText = '') {
    const query = filterText.trim().toLowerCase();
    const limit = CONFIG.explorerStationLimit;

    const cards = network.orderedLines.map(line => {
        const lineMatches = line.name.toLowerCase().includes(query);
        const stations = query && !lineMatches
            ? line.stations.filter(s => s.toLowerCase().includes(query))
            : line.stations;
        if (query && !lineMatches && stations.length === 0) return '';

        const chips = stations.slice(0, limit).map(name => `
            <button type="button" data-action="pickStation" data-arg="${escapeHtml(name)}"
                class="text-[11px] px-2 py-0.5 rounded-md bg-slate-50 hover:bg-blue-50 hover:text-blue-700 text-slate-600 border border-slate-200/70 transition-colors cursor-pointer">
                ${escapeHtml(name)}
            </button>`).join('');
        const more = stations.length > limit
            ? `<span class="text-[11px] text-slate-400 px-1.5 py-0.5">+${stations.length - limit} more</span>`
            : '';

        return `
            <div class="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs">
                <div class="flex items-center justify-between gap-2 mb-2">
                    <button type="button" data-action="highlightLineFromExplorer" data-arg="${escapeHtml(line.id)}"
                        class="inline-flex items-center gap-2 text-left cursor-pointer group">
                        <span class="w-3 h-3 rounded-full shrink-0" style="background-color: ${escapeHtml(line.color)}"></span>
                        <span class="text-xs font-bold text-slate-900 group-hover:text-blue-600">${escapeHtml(line.name)}</span>
                    </button>
                    <span class="text-[11px] font-mono-code text-slate-400">${line.stations.length} stns</span>
                </div>
                <div class="flex flex-wrap gap-1">${chips}${more}</div>
            </div>`;
    }).join('');

    byId('linesExplorerList').innerHTML = cards ||
        '<div class="text-xs text-slate-400 text-center py-6">No lines or stations match.</div>';
}

export function filterExplorer(value) {
    const network = getActiveNetwork();
    if (network) renderLinesExplorer(network, value);
}

// =============================================================================
// 5. ROUTE PANEL (empty state, messages, itinerary)
// =============================================================================

const MESSAGE_STYLES = {
    idle: { icon: 'compass', tone: 'bg-blue-50 border-blue-100 text-blue-600' },
    loading: { icon: 'loader-2', tone: 'bg-blue-50 border-blue-100 text-blue-600', spin: true },
    warning: { icon: 'alert-triangle', tone: 'bg-amber-50 border-amber-200 text-amber-600' },
    error: { icon: 'alert-circle', tone: 'bg-rose-50 border-rose-200 text-rose-600' }
};

/** Replace the itinerary with a centred message (kind: idle|loading|warning|error). */
export function showRouteMessage(kind, title, bodyHtml) {
    const style = MESSAGE_STYLES[kind] || MESSAGE_STYLES.idle;
    setHidden(byId('routeItinerary'), true);

    const box = byId('routeEmptyState');
    setHidden(box, false);
    box.innerHTML = `
        <div class="w-12 h-12 rounded-2xl border flex items-center justify-center mb-3 ${style.tone}">
            <i data-lucide="${style.icon}" class="w-6 h-6 ${style.spin ? 'animate-spin' : ''}"></i>
        </div>
        <h3 class="text-sm font-bold text-slate-800">${escapeHtml(title)}</h3>
        <p class="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">${bodyHtml}</p>`;
    refreshIcons();
}

/** Default "plan a journey" prompt. */
export function showRouteIdle() {
    showRouteMessage('idle', 'Plan a Metro Journey',
        'Select an origin and destination station above—or click any two stations on the map—to compute ' +
        'the shortest path using <code class="font-mono-code text-slate-700 bg-slate-200/70 px-1 rounded">get_shortest_route()</code>.');
}

/** Render the step-by-step itinerary for a route. */
export function renderItinerary(network, route, sourceLabel) {
    setHidden(byId('routeEmptyState'), true);
    setHidden(byId('routeItinerary'), false);

    byId('routeEngineSourceBadge').innerHTML =
        `<i data-lucide="server" class="w-3.5 h-3.5"></i> Map::Tube API · ${escapeHtml(sourceLabel)}`;

    byId('metricStops').textContent = route.stops;
    byId('metricTransfers').textContent = route.transfers;
    byId('metricTime').textContent = `${route.estimatedMinutes}m`;

    const nameOf = (id) => network.stations[id]?.name || id;

    byId('itinerarySteps').innerHTML = route.legs.map((leg, i) => {
        const first = i === 0;
        const last = i === route.legs.length - 1;
        const stops = Math.max(1, leg.stationIds.length - 1);
        const between = leg.stationIds.slice(1, -1).map(nameOf);

        const intermediate = between.length ? `
            <details class="group">
                <summary class="text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer list-none flex items-center gap-1">
                    <i data-lucide="chevron-right" class="w-3 h-3 group-open:rotate-90 transition-transform"></i>
                    <span>Pass ${between.length} intermediate ${between.length === 1 ? 'station' : 'stations'}</span>
                </summary>
                <ul class="mt-1 pl-4 space-y-0.5 text-[11px] text-slate-500 list-disc">
                    ${between.map(n => `<li>${escapeHtml(n)}</li>`).join('')}
                </ul>
            </details>` : '';

        return `
            <div class="${first ? '' : 'mt-4 pt-4 border-t border-dashed border-slate-200'}">
                <div class="flex items-center justify-between gap-2 mb-2">
                    <span class="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full text-white shadow-2xs" style="background-color: ${escapeHtml(leg.color)}">
                        <i data-lucide="train-front" class="w-3.5 h-3.5"></i>
                        <span>${escapeHtml(leg.lineName)}</span>
                    </span>
                    <span class="text-[11px] font-mono-code text-slate-500">${stops} ${stops === 1 ? 'stop' : 'stops'}</span>
                </div>
                <div class="pl-3 border-l-2 space-y-1.5" style="border-color: ${escapeHtml(leg.color)}">
                    <div class="text-xs font-bold text-slate-900">
                        ${first ? 'Board at' : 'Transfer to'} <span class="underline decoration-slate-300 underline-offset-2">${escapeHtml(nameOf(leg.stationIds[0]))}</span>
                    </div>
                    ${intermediate}
                    <div class="text-xs font-bold text-slate-900">
                        ${last ? 'Arrive at' : 'Alight at'} <span class="underline decoration-slate-300 underline-offset-2">${escapeHtml(nameOf(leg.stationIds[leg.stationIds.length - 1]))}</span>
                    </div>
                </div>
            </div>`;
    }).join('');

    refreshIcons();
}
