/**
 * state.js — Single shared application state.
 *
 * Every module imports the same `state` object and mutates it directly;
 * render functions read from it. Loaded networks are cached per map id.
 */

export const state = {
    // --- Map catalogue & selection (filled from GET /maps) ---
    maps: [],                 // [{ id, name, module, flag, samples }]
    defaultMapId: null,
    mapId: null,              // currently selected map id

    // --- Route planner ---
    fromStation: '',
    toStation: '',
    activeRoute: null,
    lastRawApiResponse: null,

    // --- Map view ---
    highlightedLineId: null,
    selectedPopoverStation: null,
    layoutMode: 'organic',    // 'organic' | 'octilinear'
    showAllLabels: false,

    // --- Panels ---
    mobileSidebarOpen: true,
    codeSubTab: 'perl',       // 'perl' | 'cli' | 'schema'

    // --- Pan & zoom ---
    view: {
        zoom: 1,
        panX: 0,
        panY: 0,
        isDragging: false,
        dragStartX: 0,
        dragStartY: 0,
        pinchStartDist: 0,
        pinchStartZoom: 1
    }
};

/** Parsed networks keyed by map id, so switching back is instant. */
export const networkCache = new Map();

/** The network currently on screen, or null while loading. */
export function getActiveNetwork() {
    return networkCache.get(state.mapId) || null;
}

/** Catalogue entry for a map id, or null. */
export function getMapMeta(mapId) {
    return state.maps.find(m => m.id === mapId) || null;
}
