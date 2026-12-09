/**
 * map-view.js — SVG schematic map: drawing, station popover, line
 * highlighting, layout/label toggles, and pan & zoom.
 */

import { CONFIG } from './config.js';
import { state, getActiveNetwork } from './state.js';
import { applyLayoutMode } from './layout.js';
import { edgeKey } from './parser.js';
import { byId, svgEl, setHidden } from './utils.js';
import { renderLegend } from './sidebar.js';

const COLORS = {
    origin: '#10B981',
    destination: '#F43F5E',
    nodeFill: '#FFFFFF',
    label: '#334155',
    labelStrong: '#0F172A'
};

// =============================================================================
// 1. RENDERING
// =============================================================================

/** Redraw the active network (or the one given). */
export function renderMap(network = getActiveNetwork()) {
    if (!network) return;

    const layers = {
        lines: byId('layer-lines'),
        route: byId('layer-route'),
        stations: byId('layer-stations'),
        labels: byId('layer-labels')
    };
    Object.values(layers).forEach(layer => { layer.innerHTML = ''; });

    const route = state.activeRoute;
    const routeStations = new Set(route ? route.stationIds : []);
    const routeEdges = new Set();
    if (route) {
        for (let i = 0; i < route.stationIds.length - 1; i++) {
            routeEdges.add(edgeKey(route.stationIds[i], route.stationIds[i + 1]));
        }
    }

    const ctx = {
        network,
        hasRoute: routeStations.size > 0,
        hasHighlight: Boolean(state.highlightedLineId),
        routeStations,
        routeEdges
    };

    drawEdges(ctx, layers);
    drawStations(ctx, layers);
}

/** Line segments, plus the animated overlay along the active route. */
function drawEdges(ctx, layers) {
    const { network, hasRoute, hasHighlight, routeEdges } = ctx;

    network.edges.forEach(edge => {
        const a = network.stations[edge.from];
        const b = network.stations[edge.to];
        if (!a || !b) return;

        const onRoute = routeEdges.has(edge.id);
        const onLine = !hasHighlight || edge.lineId === state.highlightedLineId;

        let opacity = 0.78;
        let width = edge.isTransfer ? 2.2 : 4.2;
        if (hasRoute) {
            opacity = onRoute ? 0.95 : 0.14;
            width = onRoute ? 6.5 : 3.2;
        } else if (hasHighlight) {
            opacity = onLine ? 0.95 : 0.12;
            width = onLine ? 5.5 : 3.2;
        }

        const coords = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
        const line = svgEl('line', {
            ...coords,
            stroke: edge.color,
            'stroke-width': width,
            'stroke-opacity': opacity,
            class: 'map-line'
        });
        if (edge.isTransfer) line.setAttribute('stroke-dasharray', '4 4');
        layers.lines.appendChild(line);

        if (onRoute) {
            layers.route.appendChild(svgEl('line', {
                ...coords,
                stroke: '#FFFFFF',
                'stroke-width': 2.4,
                class: 'route-flow-overlay',
                filter: 'url(#routeGlow)'
            }));
        }
    });
}

/** Station circles, endpoint pulses and labels. */
function drawStations(ctx, layers) {
    const { network, hasRoute, hasHighlight, routeStations } = ctx;
    const count = network.stationList.length;
    const showLabels = state.showAllLabels || count <= CONFIG.labels.hubLabelsBelow;

    network.stationList.forEach(st => {
        const isOrigin = st.name === state.fromStation;
        const isDest = st.name === state.toStation;
        const isEndpoint = isOrigin || isDest;
        const onRoute = routeStations.has(st.id);
        const onLine = !hasHighlight || st.lineIds.includes(state.highlightedLineId);

        let opacity = 1;
        if (hasRoute) opacity = onRoute ? 1 : 0.22;
        else if (hasHighlight) opacity = onLine ? 1 : 0.2;

        const primary = network.lines[st.lineIds[0]] || network.orderedLines[0] || { color: '#2563EB' };
        const radius = isEndpoint ? 7.5 : (st.isHub ? 5.5 : 3.8);

        if (isEndpoint) {
            layers.stations.appendChild(svgEl('circle', {
                cx: st.x, cy: st.y, r: radius + 4,
                fill: isOrigin ? COLORS.origin : COLORS.destination,
                class: 'pulse-marker'
            }));
        }

        const circle = svgEl('circle', {
            cx: st.x, cy: st.y, r: radius,
            fill: isOrigin ? COLORS.origin : (isDest ? COLORS.destination : COLORS.nodeFill),
            stroke: isEndpoint ? '#FFFFFF' : primary.color,
            'stroke-width': st.isHub ? 2.8 : 2.2,
            opacity,
            filter: 'url(#nodeShadow)',
            class: 'station-node'
        });
        circle.addEventListener('click', (evt) => {
            evt.stopPropagation();
            openStationPopover(st, evt.clientX, evt.clientY, network);
        });
        layers.stations.appendChild(circle);

        const drawLabel =
            isEndpoint ||
            (hasRoute && onRoute && count <= CONFIG.labels.routeLabelsBelow) ||
            (showLabels && (st.isHub || count <= CONFIG.labels.alwaysShowBelow));

        if (drawLabel) {
            const text = svgEl('text', {
                x: st.x + radius + 5,
                y: st.y + 3.5,
                'font-size': isEndpoint ? 12 : 10,
                'font-weight': (isEndpoint || st.isHub) ? 700 : 500,
                fill: isEndpoint ? COLORS.labelStrong : COLORS.label,
                opacity: hasRoute && !onRoute ? 0.15 : 0.92,
                class: 'station-label'
            });
            text.textContent = st.name;
            layers.labels.appendChild(text);
        }
    });
}

// =============================================================================
// 2. STATION POPOVER
// =============================================================================

export function openStationPopover(station, clientX, clientY, network) {
    state.selectedPopoverStation = station.name;

    byId('popoverStationId').textContent = `#${station.id}`;
    byId('popoverStationName').textContent = station.name;

    const linesEl = byId('popoverLines');
    linesEl.innerHTML = '';
    station.lineIds.forEach(lid => {
        const line = network.lines[lid];
        if (!line) return;
        const badge = document.createElement('span');
        badge.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-white';
        badge.style.backgroundColor = line.color;
        badge.textContent = line.name;
        linesEl.appendChild(badge);
    });

    const neighbours = station.links.map(id => network.stations[id]?.name).filter(Boolean).slice(0, 4);
    byId('popoverNeighbors').textContent = neighbours.length
        ? `Adjacent: ${neighbours.join(', ')}`
        : 'Terminal / isolated node';

    // Keep the card inside the map viewport.
    const rect = byId('mapViewport').getBoundingClientRect();
    const popover = byId('stationPopover');
    popover.style.left = `${Math.max(12, Math.min(clientX - rect.left + 12, rect.width - 300))}px`;
    popover.style.top = `${Math.max(12, Math.min(clientY - rect.top - 20, rect.height - 190))}px`;
    setHidden(popover, false);
}

export function closeStationPopover() {
    state.selectedPopoverStation = null;
    setHidden(byId('stationPopover'), true);
}

// =============================================================================
// 3. LINE HIGHLIGHT, LAYOUT MODE & LABELS
// =============================================================================

function setLineBanner(line) {
    const banner = byId('activeLineBanner');
    if (line) {
        byId('activeLineDot').style.backgroundColor = line.color;
        byId('activeLineName').textContent = `Line: ${line.name}`;
    }
    banner.classList.toggle('hidden', !line);
    banner.classList.toggle('flex', Boolean(line));
}

export function toggleLineHighlight(lineId) {
    const network = getActiveNetwork();
    if (!network) return;

    state.highlightedLineId = state.highlightedLineId === lineId ? null : lineId;
    setLineBanner(state.highlightedLineId ? network.lines[lineId] : null);
    renderLegend(network);
    renderMap(network);
}

export function clearLineHighlight() {
    state.highlightedLineId = null;
    setLineBanner(null);
    const network = getActiveNetwork();
    if (network) {
        renderLegend(network);
        renderMap(network);
    }
}

export function toggleLayoutMode() {
    state.layoutMode = state.layoutMode === 'organic' ? 'octilinear' : 'organic';
    byId('layoutModeText').textContent = state.layoutMode === 'octilinear' ? 'Beck Octilinear' : 'Organic Graph';
    const network = getActiveNetwork();
    if (network) {
        applyLayoutMode(network);
        renderMap(network);
    }
}

export function toggleAllLabels() {
    state.showAllLabels = !state.showAllLabels;
    byId('toggleLabelsText').textContent = state.showAllLabels ? 'All Labels' : 'Hub Labels';
    renderMap();
}

// =============================================================================
// 4. PAN & ZOOM (mouse wheel, drag, touch pinch)
// =============================================================================

const ZOOM_MIN = 0.4;
const ZOOM_MAX = 4.5;
const clampZoom = (z) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));

function applyTransform() {
    const { panX, panY, zoom } = state.view;
    byId('mapTransformGroup').setAttribute('transform', `translate(${panX}, ${panY}) scale(${zoom})`);
}

export function zoomMap(factor) {
    state.view.zoom = clampZoom(state.view.zoom * Number(factor));
    applyTransform();
}

export function resetZoom() {
    Object.assign(state.view, { zoom: 1, panX: 0, panY: 0 });
    applyTransform();
}

/** Attach pointer handlers to the SVG container (called once at start-up). */
export function setupMapInteractions() {
    const container = byId('svgContainer');
    const view = state.view;

    const startDrag = (x, y) => {
        view.isDragging = true;
        view.dragStartX = x - view.panX;
        view.dragStartY = y - view.panY;
    };
    const dragTo = (x, y) => {
        view.panX = x - view.dragStartX;
        view.panY = y - view.dragStartY;
        applyTransform();
    };
    const pinchDistance = (touches) =>
        Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY) || 1;

    // --- Mouse ---
    container.addEventListener('wheel', (e) => {
        e.preventDefault();
        closeStationPopover();
        zoomMap(e.deltaY < 0 ? 1.14 : 0.88);
    }, { passive: false });

    container.addEventListener('mousedown', (e) => {
        if (e.target.closest('.station-node')) return;
        closeStationPopover();
        startDrag(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', (e) => { if (view.isDragging) dragTo(e.clientX, e.clientY); });
    window.addEventListener('mouseup', () => { view.isDragging = false; });

    // --- Touch ---
    container.addEventListener('touchstart', (e) => {
        if (e.target.closest('.station-node')) return;
        closeStationPopover();
        if (e.touches.length === 1) {
            startDrag(e.touches[0].clientX, e.touches[0].clientY);
        } else if (e.touches.length === 2) {
            view.isDragging = false;
            view.pinchStartDist = pinchDistance(e.touches);
            view.pinchStartZoom = view.zoom;
        }
    }, { passive: true });

    container.addEventListener('touchmove', (e) => {
        if (e.touches.length === 1 && view.isDragging) {
            dragTo(e.touches[0].clientX, e.touches[0].clientY);
        } else if (e.touches.length === 2) {
            view.zoom = clampZoom(view.pinchStartZoom * (pinchDistance(e.touches) / view.pinchStartDist));
            applyTransform();
        }
    }, { passive: true });

    container.addEventListener('touchend', () => { view.isDragging = false; });
}
