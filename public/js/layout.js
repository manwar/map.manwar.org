/**
 * layout.js — Automatic schematic layout for a network graph.
 *
 * Map::Tube has no coordinates, so station positions are computed:
 *   1. Seed positions on a spiral, ordered by BFS depth from the busiest hub.
 *   2. Run a force-directed simulation (repulsion + spring edges).
 *   3. Fit the result into the SVG canvas ("organic" layout).
 *   4. Snap to a grid for the "octilinear" (Beck-style) layout.
 */

import { CONFIG } from './config.js';
import { state } from './state.js';

const GRID_STEP = 28;
const MARGIN = { left: 110, right: 110, top: 105, bottom: 105 };

/** Copy the coordinates for the current layout mode into station.x / .y. */
export function applyLayoutMode(network) {
    if (!network || !Array.isArray(network.stationList)) return;
    const octi = state.layoutMode === 'octilinear';
    network.stationList.forEach(st => {
        st.x = octi ? st.octiX : st.organicX;
        st.y = octi ? st.octiY : st.organicY;
    });
}

/** Undirected adjacency list keyed by station id. */
function buildAdjacency(nodes, edges) {
    const adj = new Map(nodes.map(nd => [nd.id, []]));
    edges.forEach(e => {
        if (adj.has(e.from)) adj.get(e.from).push(e.to);
        if (adj.has(e.to)) adj.get(e.to).push(e.from);
    });
    return adj;
}

/** BFS depth of every node; disconnected components are offset further out. */
function computeDepths(nodes, adj) {
    const root = nodes.reduce((best, nd) => {
        const score = (adj.get(nd.id) || []).length + nd.lineIds.length * 2;
        return score > best.score ? { nd, score } : best;
    }, { nd: nodes[0], score: -1 }).nd;

    const depth = new Map();
    const bfs = (startId, startDepth) => {
        const queue = [startId];
        depth.set(startId, startDepth);
        while (queue.length) {
            const id = queue.shift();
            (adj.get(id) || []).forEach(next => {
                if (!depth.has(next)) {
                    depth.set(next, depth.get(id) + 1);
                    queue.push(next);
                }
            });
        }
    };

    bfs(root.id, 0);
    let component = 0;
    nodes.forEach(nd => {
        if (!depth.has(nd.id)) bfs(nd.id, ++component * 6);
    });
    return depth;
}

/** One-time force-directed simulation over organicX / organicY. */
function runForceSimulation(network, nodes, edges) {
    const n = nodes.length;
    const cx = CONFIG.canvas.width / 2;
    const cy = CONFIG.canvas.height / 2;
    const depth = computeDepths(nodes, buildAdjacency(nodes, edges));

    // Seed on a golden-angle spiral so the simulation starts untangled.
    nodes.forEach((nd, i) => {
        const d = depth.get(nd.id) || 1;
        const angle = i * 2.399963229728653 + d * 0.45;
        const radius = Math.min(340, 28 + Math.sqrt(d) * 62);
        nd.organicX = cx + Math.cos(angle) * radius;
        nd.organicY = cy + Math.sin(angle) * radius * 0.82;
    });

    const iterations = n > 220 ? 55 : n > 90 ? 85 : 115;
    const k = Math.max(24, Math.min(68, Math.sqrt((960 * 660) / Math.max(n, 1)) * 0.82));
    const stride = n > 260 ? 2 : 1;   // sample repulsion pairs on big maps

    for (let iter = 0; iter < iterations; iter++) {
        const temperature = 28 * (1 - iter / iterations);
        const disp = new Map(nodes.map(nd => [nd.id, { dx: 0, dy: 0 }]));

        // Repulsion between every pair of stations.
        for (let i = 0; i < n; i += stride) {
            const a = nodes[i];
            for (let j = i + 1; j < n; j += stride) {
                const b = nodes[j];
                let dx = a.organicX - b.organicX;
                let dy = a.organicY - b.organicY;
                let distSq = dx * dx + dy * dy;
                if (distSq < 0.01) {
                    dx = (Math.random() - 0.5) * 2;
                    dy = (Math.random() - 0.5) * 2;
                    distSq = dx * dx + dy * dy;
                }
                const dist = Math.sqrt(distSq);
                const force = (k * k) / dist;
                const fx = (dx / dist) * force;
                const fy = (dy / dist) * force;
                const da = disp.get(a.id);
                const db = disp.get(b.id);
                da.dx += fx; da.dy += fy;
                db.dx -= fx; db.dy -= fy;
            }
        }

        // Spring attraction along edges (transfers pull tighter).
        edges.forEach(e => {
            const a = network.stations[e.from];
            const b = network.stations[e.to];
            if (!a || !b) return;
            const dx = b.organicX - a.organicX;
            const dy = b.organicY - a.organicY;
            const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
            const ideal = e.isTransfer ? k * 0.45 : k * 0.92;
            const force = ((dist - ideal) * (dist - ideal)) / ideal;
            const fx = (dx / dist) * force * 0.45;
            const fy = (dy / dist) * force * 0.45;
            const da = disp.get(a.id);
            const db = disp.get(b.id);
            if (da) { da.dx += fx; da.dy += fy; }
            if (db) { db.dx -= fx; db.dy -= fy; }
        });

        // Move each node, capped by the cooling temperature.
        nodes.forEach(nd => {
            const d = disp.get(nd.id);
            const mag = Math.sqrt(d.dx * d.dx + d.dy * d.dy) || 0.01;
            const step = Math.min(mag, temperature);
            nd.organicX += (d.dx / mag) * step;
            nd.organicY += (d.dy / mag) * step;
        });
    }
}

/** Scale and centre the organic layout into the canvas, then derive the grid layout. */
function fitToCanvas(nodes) {
    const xs = nodes.map(nd => nd.organicX);
    const ys = nodes.map(nd => nd.organicY);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);

    const boxW = CONFIG.canvas.width - MARGIN.left - MARGIN.right;
    const boxH = CONFIG.canvas.height - MARGIN.top - MARGIN.bottom;
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const scale = Math.min(boxW / spanX, boxH / spanY);
    const offsetX = MARGIN.left + (boxW - spanX * scale) / 2;
    const offsetY = MARGIN.top + (boxH - spanY * scale) / 2;

    nodes.forEach(nd => {
        nd.organicX = offsetX + (nd.organicX - minX) * scale;
        nd.organicY = offsetY + (nd.organicY - minY) * scale;
        nd.octiX = Math.round(nd.organicX / GRID_STEP) * GRID_STEP;
        nd.octiY = Math.round(nd.organicY / GRID_STEP) * GRID_STEP;
    });
}

/** Compute organic and octilinear coordinates for every station. */
export function computeSchematicLayout(network) {
    const nodes = network.stationList;
    if (!nodes.length) return;
    runForceSimulation(network, nodes, network.edges);
    fitToCanvas(nodes);
}
