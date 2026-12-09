/**
 * network.js — Loading map data and switching networks.
 *
 *   start-up → GET /maps        → fill the network dropdown
 *   select   → GET /map + /lines → parse, lay out, render
 *
 * Nothing is hard-coded: if the API can't be reached the page says so and
 * offers Retry / API settings instead of showing stale built-in data.
 */

import { CONFIG } from './config.js';
import { state, networkCache, getMapMeta } from './state.js';
import { fetchMaps, fetchMapGraph, fetchLines, getApiBase, setApiBase } from './api.js';
import { parseNetwork, applyServerLines } from './parser.js';
import { applyLayoutMode } from './layout.js';
import { byId, bindText, escapeHtml, hostOf, setHidden, showToast } from './utils.js';
import { setHeaderStatus, setRoutingBadge } from './status.js';
import { renderMap, closeStationPopover, resetZoom, clearLineHighlight } from './map-view.js';
import { populateStationDatalist, populateSampleRoutes, renderLegend, renderLinesExplorer } from './sidebar.js';
import { clearRoute } from './planner.js';
import { updateCodePanel } from './code-panel.js';

// =============================================================================
// 1. OVERLAYS
// =============================================================================

function setLoadingOverlay(visible, title = '', subtitle = '') {
    if (title) byId('loadingTitle').textContent = title;
    if (subtitle) byId('loadingSubtitle').textContent = subtitle;
    setHidden(byId('mapLoadingOverlay'), !visible);
}

function setErrorOverlay(visible, title = '', detail = '') {
    if (title) byId('errorTitle').textContent = title;
    if (detail) byId('errorDetailText').textContent = detail;
    setHidden(byId('mapErrorOverlay'), !visible);
}

// =============================================================================
// 2. MAP CATALOGUE (dropdown)
// =============================================================================

/** Fetch the list of maps and load the initial one. */
export async function loadCatalogue() {
    setErrorOverlay(false);
    setLoadingOverlay(true, 'Connecting to Map::Tube API…', getApiBase());
    setHeaderStatus('loading', hostOf(getApiBase()), 'connecting');

    try {
        const data = await fetchMaps();
        state.maps = Array.isArray(data.maps) ? data.maps : [];
        state.defaultMapId = data.default || state.maps[0]?.id || null;
    } catch (err) {
        console.error('Could not load map list:', err);
        setLoadingOverlay(false);
        setHeaderStatus('error', hostOf(getApiBase()), 'offline');
        setRoutingBadge('error', 'API offline');
        populateMapSelector();
        clearNetworkViews('Not connected');
        setErrorOverlay(true, 'Cannot reach the Map::Tube API', `${getApiBase()} — ${err.message}`);
        return;
    }

    setLoadingOverlay(false);
    populateMapSelector();

    if (!state.maps.length) {
        setErrorOverlay(true, 'No maps available', 'The API is running but reports no installed Map::Tube::* modules.');
        return;
    }

    // ?map=Delhi in the page URL selects a map; otherwise the server default.
    const requested = new URLSearchParams(window.location.search).get('map');
    const initial = getMapMeta(requested) ? requested : state.defaultMapId;
    await loadNetwork(initial);
}

/** Rebuild the <select> from the catalogue returned by GET /maps. */
export function populateMapSelector() {
    const select = byId('citySelector');

    select.innerHTML = state.maps.length
        ? state.maps.map(m =>
            `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)} (${escapeHtml(m.module)})</option>`).join('')
        : '<option value="" disabled selected>No maps loaded</option>';

    if (state.mapId) select.value = state.mapId;
}

/** Dropdown change handler. */
export function handleMapSelectChange(value) {
    if (value) loadNetwork(value);
}

// =============================================================================
// 3. LOADING A SERVER MAP
// =============================================================================

/** Reset route, stations and highlights before showing another network. */
function resetForNewNetwork(mapId) {
    state.mapId = mapId;
    state.fromStation = '';
    state.toStation = '';
    byId('fromInput').value = '';
    byId('toInput').value = '';
    closeStationPopover();
    clearLineHighlight();
    clearRoute();
}

/** Empty every map-specific panel so a failed load never shows the previous map. */
function clearNetworkViews(statusText) {
    ['layer-lines', 'layer-route', 'layer-stations', 'layer-labels', 'mapLegend',
        'linesExplorerList', 'stationsList', 'sampleRoutesContainer'].forEach(id => {
        byId(id).innerHTML = '';
    });
    byId('mapNetworkMeta').textContent = statusText;
}

/** Keep ?map= in the address bar in sync so a view can be bookmarked. */
function rememberMapInUrl(mapId) {
    const url = new URL(window.location.href);
    if (mapId) url.searchParams.set('map', mapId);
    else url.searchParams.delete('map');
    window.history.replaceState(null, '', url);
}

/** Load (or reuse) a map from the API and show it. */
export async function loadNetwork(mapId, forceRefresh = false) {
    const meta = getMapMeta(mapId);
    if (!meta) return;

    resetForNewNetwork(mapId);
    byId('citySelector').value = mapId;
    rememberMapInUrl(mapId);
    syncHeader(meta);
    setErrorOverlay(false);

    if (!forceRefresh && networkCache.has(mapId)) {
        activateNetwork(networkCache.get(mapId));
        return;
    }

    clearNetworkViews(`Loading ${meta.module}…`);
    setLoadingOverlay(true, `Loading ${meta.name}…`, `${getApiBase()}/map?map=${mapId}`);
    setHeaderStatus('loading', hostOf(getApiBase()), 'loading');

    let network;
    try {
        const [graph, lines] = await Promise.all([fetchMapGraph(mapId), fetchLines(mapId)]);

        network = parseNetwork(graph, {
            id: mapId,
            name: meta.name || graph.name,
            module: graph.module || meta.module,
            flag: meta.flag,
            sourceLabel: `${hostOf(getApiBase())} (live)`
        });
        network.samples = meta.samples || [];
        applyServerLines(network, lines.lines);
    } catch (err) {
        console.error(`Could not load ${mapId}:`, err);
        if (state.mapId !== mapId) return;          // user moved on
        setLoadingOverlay(false);
        byId('mapNetworkMeta').textContent = 'Not loaded';
        setHeaderStatus('error', hostOf(getApiBase()), 'error');
        setErrorOverlay(true, `Could not load ${meta.name}`, err.message);
        return;
    }

    networkCache.set(mapId, network);
    if (state.mapId !== mapId) return;              // finished after a newer selection
    setLoadingOverlay(false);
    activateNetwork(network);
}

/** Retry button: reload the catalogue if it never loaded, else the current map. */
export async function retryLoad() {
    if (!state.maps.length) {
        await loadCatalogue();
    } else {
        await loadNetwork(state.mapId || state.defaultMapId, true);
    }
}

// =============================================================================
// 4. HEADER & ACTIVATION
// =============================================================================

/** Update title, flag, badges and CPAN links for a map (catalogue entry or network). */
function syncHeader(info) {
    const module = info.module || 'Map::Tube';

    byId('cityFlag').textContent = info.flag || '🚇';
    byId('mapNetworkTitle').textContent = info.name || module;
    byId('mapPluginBadge').textContent = 'Live';
    byId('metacpanLink').href = `https://metacpan.org/pod/${module}`;
    bindText('module', module);

    setHeaderStatus('ok', hostOf(getApiBase()), 'PAGI::FastAPI');
    setRoutingBadge('ok', `API: ${hostOf(getApiBase())}`);
}

/** Render every panel for a network that is now current. */
function activateNetwork(network) {
    applyLayoutMode(network);
    syncHeader(network);
    byId('mapNetworkMeta').textContent =
        `${network.orderedLines.length} Lines • ${network.stationList.length} Stations • ${network.edges.length} Graph Links`;

    populateStationDatalist(network);
    populateSampleRoutes(network);
    renderLegend(network);
    renderLinesExplorer(network, byId('linesFilterInput').value);
    updateCodePanel();
    renderMap(network);
    resetZoom();
}

// =============================================================================
// 5. API SETTINGS MODAL
// =============================================================================

/** Fill the API settings modal with the current base URL and presets. */
export function prepareApiConfigModal() {
    byId('remoteApiUrlInput').value = getApiBase();
    byId('apiPresetButtons').innerHTML = CONFIG.apiPresets.map(p => `
        <button type="button" data-action="useApiPreset" data-arg="${escapeHtml(p.url)}"
            class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono-code text-[11px] cursor-pointer">
            ${escapeHtml(p.label)}
        </button>`).join('');
}

/** Save a new API base, drop cached server maps and reload everything. */
export async function saveApiConfig() {
    const value = byId('remoteApiUrlInput').value.trim();
    if (!value) {
        showToast('Please enter the API base URL');
        return false;
    }
    try {
        new URL(value);
    } catch {
        showToast('That is not a valid URL');
        return false;
    }

    setApiBase(value);
    networkCache.clear();
    state.maps = [];
    state.mapId = null;
    await loadCatalogue();
    return true;
}
