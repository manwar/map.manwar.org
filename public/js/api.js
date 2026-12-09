/**
 * api.js — Client for the Map::Tube Explorer API (server/map-server.pl).
 *
 *   GET {base}/maps                      → { default, maps: [...] }
 *   GET {base}/lines?map=ID              → { map, lines: [{ id, name, color, stations }] }
 *   GET {base}/map?map=ID                → { name, map, module, lines, stations }
 *   GET {base}/route?map=ID&from=&to=    → { nodes, as_string, stops, ... }
 */

import { CONFIG, ALLOW_API_OVERRIDE } from './config.js';

// -----------------------------------------------------------------------------
// API base URL (query string > saved setting > auto-detected default)
// -----------------------------------------------------------------------------

/** Strip trailing slashes and a trailing endpoint name so any API URL works. */
function normaliseBase(url) {
    return String(url || '')
        .trim()
        .replace(/[?#].*$/, '')
        .replace(/\/+$/, '')
        .replace(/\/(route|map|maps|lines)$/, '');
}

function readSavedBase() {
    try {
        return localStorage.getItem(CONFIG.apiStorageKey);
    } catch {
        return null;
    }
}

// Browser-side overrides (?api=…, saved setting) are honoured on local hosts only.
let apiBase = normaliseBase(
    (ALLOW_API_OVERRIDE && (new URLSearchParams(window.location.search).get('api') || readSavedBase())) ||
    CONFIG.defaultApiBase
);

export function getApiBase() {
    return apiBase;
}

/** Change the API base and remember it in this browser (local hosts only). */
export function setApiBase(url) {
    if (!ALLOW_API_OVERRIDE) return apiBase;
    apiBase = normaliseBase(url) || CONFIG.defaultApiBase;
    try {
        localStorage.setItem(CONFIG.apiStorageKey, apiBase);
    } catch {
        /* storage unavailable (private mode etc.) — keep in memory only */
    }
    return apiBase;
}

/** Build a full endpoint URL with query parameters. */
export function buildApiUrl(path, params = {}) {
    const url = new URL(`${apiBase}${path}`);
    Object.entries(params).forEach(([key, val]) => {
        if (val !== undefined && val !== null && val !== '') {
            url.searchParams.set(key, val);
        }
    });
    return url.toString();
}

// -----------------------------------------------------------------------------
// Transport
// -----------------------------------------------------------------------------

/** Error raised for network failures, timeouts and non-2xx responses. */
export class ApiError extends Error {
    constructor(message, { status = 0, url = '', body = null } = {}) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.url = url;
        this.body = body;
    }
}

/** GET a JSON endpoint with a timeout; throws ApiError on any failure. */
async function getJson(path, params, timeoutMs) {
    const url = buildApiUrl(path, params);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let resp;
    try {
        resp = await fetch(url, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller.signal
        });
    } catch (err) {
        const reason = err.name === 'AbortError'
            ? `timed out after ${Math.round(timeoutMs / 1000)}s`
            : 'unreachable (is the server running, and is this page\'s origin allowed by CORS?)';
        throw new ApiError(`Map::Tube API ${reason}`, { url });
    } finally {
        clearTimeout(timer);
    }

    let body = null;
    try {
        body = await resp.json();
    } catch {
        /* non-JSON body — handled below */
    }

    if (!resp.ok) {
        const detail = (body && body.error) ? String(body.error).trim() : resp.statusText;
        throw new ApiError(`HTTP ${resp.status}: ${detail}`, { status: resp.status, url, body });
    }
    if (body === null) {
        throw new ApiError('Map::Tube API returned a non-JSON response', { status: resp.status, url });
    }
    return body;
}

// -----------------------------------------------------------------------------
// Endpoints
// -----------------------------------------------------------------------------

/** Installed maps for the network dropdown. */
export function fetchMaps() {
    return getJson('/maps', {}, CONFIG.timeouts.catalogue);
}

/** Lines of a map with colours and ordered stations. */
export function fetchLines(mapId) {
    return getJson('/lines', { map: mapId }, CONFIG.timeouts.map);
}

/** Full station graph of a map (stations, lines, links). */
export function fetchMapGraph(mapId) {
    return getJson('/map', { map: mapId }, CONFIG.timeouts.map);
}

/** Shortest route between two stations, computed by Map::Tube. */
export function fetchRoute(mapId, from, to) {
    return getJson('/route', { map: mapId, from, to }, CONFIG.timeouts.route);
}
