/**
 * planner.js — Route planner: origin/destination selection and route
 * calculation (always delegated to the Map::Tube API).
 */

import { state, getActiveNetwork } from './state.js';
import { fetchRoute, getApiBase } from './api.js';
import { routeFromApiPayload } from './routing.js';
import { byId, escapeHtml, hostOf, showToast } from './utils.js';
import { setRoutingBadge } from './status.js';
import { renderMap, closeStationPopover, resetZoom, clearLineHighlight } from './map-view.js';
import { switchTab, renderItinerary, showRouteMessage, showRouteIdle } from './sidebar.js';
import { updateCodePanel } from './code-panel.js';

// Guards against an older route response overwriting a newer one.
let routeRequestSeq = 0;

// =============================================================================
// 1. STATION SELECTION
// =============================================================================

/** Resolve typed text to an exact station name (case-insensitive), or ''. */
function matchStationName(network, text) {
    const trimmed = String(text || '').trim();
    const match = network.stationsByName[trimmed] ||
        network.stationList.find(s => s.name.toLowerCase() === trimmed.toLowerCase());
    return match ? match.name : '';
}

/** Set origin ('from') or destination ('to') in state and the input box. */
function setEndpoint(field, name) {
    byId(field === 'from' ? 'fromInput' : 'toInput').value = name;
    if (field === 'from') state.fromStation = name; else state.toStation = name;
}

/** Called as the user types in the origin/destination inputs. */
export function handleStationInput(field, rawValue) {
    const network = getActiveNetwork();
    if (!network) return;
    const name = matchStationName(network, rawValue);
    if (field === 'from') state.fromStation = name; else state.toStation = name;
    updateCodePanel();
}

export function clearInput(field) {
    setEndpoint(field, '');
    updateCodePanel();
    renderMap();
}

export function swapStations() {
    const from = byId('fromInput').value;
    const to = byId('toInput').value;
    byId('fromInput').value = to;
    byId('toInput').value = from;
    [state.fromStation, state.toStation] = [state.toStation, state.fromStation];

    updateCodePanel();
    if (state.fromStation && state.toStation) calculateRoute(); else renderMap();
}

/** Use a "Try:" sample chip. */
export function useSampleRoute(from, to) {
    setEndpoint('from', from);
    setEndpoint('to', to);
    calculateRoute();
}

/** Click on a station chip in the Lines & Nodes explorer. */
export function pickStation(name) {
    if (!state.fromStation) {
        setEndpoint('from', name);
        showToast(`Origin set to ${name}`);
    } else if (!state.toStation && name !== state.fromStation) {
        setEndpoint('to', name);
        switchTab('route');
        calculateRoute();
        return;
    } else {
        setEndpoint('from', name);
        showToast(`Origin updated to ${name}`);
    }
    updateCodePanel();
    switchTab('route');
    renderMap();
}

/** "Set Origin" / "Set Dest" in the station popover. */
export function setStationFromPopover(field) {
    const name = state.selectedPopoverStation;
    closeStationPopover();
    if (!name) return;

    setEndpoint(field, name);
    switchTab('route');
    updateCodePanel();

    if (state.fromStation && state.toStation && state.fromStation !== state.toStation) {
        calculateRoute();
    } else {
        renderMap();
    }
}

// =============================================================================
// 2. ROUTE CALCULATION
// =============================================================================

export async function calculateRoute() {
    const network = getActiveNetwork();
    if (!network) return;

    handleStationInput('from', byId('fromInput').value);
    handleStationInput('to', byId('toInput').value);

    if (!state.fromStation || !state.toStation) {
        showToast('Please select both an origin and destination station');
        return;
    }
    if (state.fromStation === state.toStation) {
        showToast('Origin and destination stations are identical');
        return;
    }

    const seq = ++routeRequestSeq;
    const { fromStation: from, toStation: to } = state;
    state.lastRawApiResponse = null;
    let route = null;

    // --- Map::Tube API ---------------------------------------------------------
    setRoutingBadge('loading', 'Querying API…');
    showRouteMessage('loading', 'Finding route…',
        `Asking <code class="font-mono-code">${escapeHtml(network.module)}</code> for the shortest path.`);
    try {
        const payload = await fetchRoute(network.id, from, to);
        if (seq !== routeRequestSeq || network !== getActiveNetwork()) return;   // superseded
        state.lastRawApiResponse = payload;
        route = routeFromApiPayload(network, payload);
        setRoutingBadge('ok', `API: ${hostOf(getApiBase())}`);
    } catch (err) {
        if (seq !== routeRequestSeq) return;
        console.warn('Route request failed:', err);
        setRoutingBadge('error', 'API error');
        state.activeRoute = null;
        showRouteMessage('error', 'Route request failed', escapeHtml(err.message));
        renderMap(network);
        updateCodePanel();
        return;
    }

    if (!route) {
        state.activeRoute = null;
        showRouteMessage('warning', 'No Path Found',
            `No connected path was found between <strong>${escapeHtml(from)}</strong> and <strong>${escapeHtml(to)}</strong>.`);
        renderMap(network);
        updateCodePanel();
        return;
    }

    state.activeRoute = route;
    renderItinerary(network, route, hostOf(getApiBase()));
    renderMap(network);
    updateCodePanel();
}

// =============================================================================
// 3. RESET
// =============================================================================

/** Clear the current route but keep the selected stations. */
export function clearRoute() {
    routeRequestSeq++;          // ignore any in-flight response
    state.activeRoute = null;
    state.lastRawApiResponse = null;
    showRouteIdle();
    renderMap();
    updateCodePanel();
}

/** Clear stations, route, highlight and zoom. */
export function resetAll() {
    setEndpoint('from', '');
    setEndpoint('to', '');
    closeStationPopover();
    clearLineHighlight();
    clearRoute();
    resetZoom();
}
