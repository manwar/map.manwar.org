/**
 * config.js — Runtime settings for the explorer.
 *
 * This file holds *settings only* (where the API lives, timeouts, UI
 * thresholds). All map data — the list of maps, lines, stations, sample
 * routes and routes themselves — comes from the Map::Tube API.
 */

// -----------------------------------------------------------------------------
// API location
// -----------------------------------------------------------------------------

/** Production API base, used when the page is not served from a local host. */
const PRODUCTION_API_BASE = 'https://manwar.org/api/map-tube';

/** Port the local `pagi-server` listens on during development. */
const LOCAL_API_PORT = 5000;

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '']);

/**
 * Pick a sensible default API base for wherever the page is being served.
 * `0.0.0.0` is mapped to `localhost` because browsers increasingly refuse
 * to fetch from 0.0.0.0.
 */
function detectDefaultApiBase() {
    const host = window.location.hostname;
    if (LOCAL_HOSTNAMES.has(host)) {
        const apiHost = host === '0.0.0.0' || host === '' ? 'localhost' : host;
        return `http://${apiHost}:${LOCAL_API_PORT}/api/map-tube`;
    }
    return PRODUCTION_API_BASE;
}

// -----------------------------------------------------------------------------
// Exported configuration
// -----------------------------------------------------------------------------

export const CONFIG = Object.freeze({
    /** Default API base; can be overridden with ?api=... or the settings modal. */
    defaultApiBase: detectDefaultApiBase(),

    /** Quick-pick buttons shown in the API settings modal. */
    apiPresets: [
        { label: `Local (localhost:${LOCAL_API_PORT})`, url: `http://localhost:${LOCAL_API_PORT}/api/map-tube` },
        { label: 'Production (manwar.org)', url: PRODUCTION_API_BASE }
    ],

    /** localStorage key used to remember a custom API base per browser. */
    apiStorageKey: 'maptube.explorer.apiBase',

    /** Request timeouts (ms). Large maps can take a moment on first load. */
    timeouts: {
        catalogue: 6000,
        map: 15000,
        route: 8000
    },

    /** Fallback colours for lines the API leaves uncoloured. */
    fallbackPalette: [
        '#E32017', '#0098D4', '#00782A', '#B36305', '#9B0056',
        '#FF9500', '#7C3AED', '#0D9488', '#2563EB', '#DB2777',
        '#65A30D', '#D97706', '#4F46E5', '#DC2626', '#059669'
    ],

    /** Station label density thresholds (number of stations on the map). */
    labels: {
        alwaysShowBelow: 65,      // show every label on small maps
        hubLabelsBelow: 75,       // show hub labels by default below this size
        routeLabelsBelow: 160     // label every station on the active route
    },

    /** Stations listed per line card in the Lines & Nodes explorer before "+N more". */
    explorerStationLimit: 18,

    /** Virtual SVG canvas (matches the viewBox in index.html). */
    canvas: { width: 1200, height: 840 }
});
