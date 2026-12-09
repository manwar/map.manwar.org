/**
 * routing.js — Route objects for the itinerary and map.
 *
 *   route = { stationIds, legs: [{ lineId, lineName, color, stationIds }],
 *             stops, transfers, estimatedMinutes, backendSource }
 *
 * Routes are always computed by Map::Tube on the server (GET /route). This
 * module only converts the response into legs for the itinerary and map.
 */

import { edgeKey } from './parser.js';

const FALLBACK_LINE = { id: 'default', name: 'Transit Line', color: '#2563EB' };

/** Rough journey time: 2 min per stop + 4 min per change. */
function summarise(stationIds, legs, backendSource) {
    const stops = Math.max(0, stationIds.length - 1);
    const transfers = Math.max(0, legs.length - 1);
    return {
        stationIds,
        legs,
        stops,
        transfers,
        estimatedMinutes: stops ? Math.max(2, stops * 2 + transfers * 4) : 0,
        backendSource
    };
}

/** Append a hop to the leg list, extending the current leg when the line is unchanged. */
function pushHop(legs, line, fromId, toId) {
    const last = legs[legs.length - 1];
    if (last && last.lineId === line.id) {
        last.stationIds.push(toId);
    } else {
        legs.push({ lineId: line.id, lineName: line.name, color: line.color, stationIds: [fromId, toId] });
    }
}

// =============================================================================
// 1. STATION SEQUENCE → LEGS
// =============================================================================

/**
 * Pick a line for each hop of a station sequence and group hops into legs.
 *
 * Prefers staying on the current line; otherwise chooses the shared line
 * that carries the journey furthest, so routes don't show phantom changes
 * where several lines run in parallel.
 */
export function buildRouteFromStationIds(network, stationIds, backendSource) {
    if (!Array.isArray(stationIds) || stationIds.length === 0) return null;

    const legs = [];
    for (let i = 0; i < stationIds.length - 1; i++) {
        const uId = stationIds[i];
        const vId = stationIds[i + 1];
        const u = network.stations[uId];
        const v = network.stations[vId];
        const lastLeg = legs[legs.length - 1];

        const shared = (u && v)
            ? u.lineIds.filter(lid => v.lineIds.includes(lid) && network.lines[lid])
            : [];

        let line = null;
        if (lastLeg && shared.includes(lastLeg.lineId)) {
            // Stay on the current line.
            line = network.lines[lastLeg.lineId];
        } else if (shared.length) {
            // Look ahead: the shared line that serves the most following stations.
            let best = shared[0];
            let bestRun = -1;
            shared.forEach(lid => {
                let run = 0;
                for (let j = i + 2; j < stationIds.length; j++) {
                    const s = network.stations[stationIds[j]];
                    if (s && s.lineIds.includes(lid)) run++; else break;
                }
                if (run > bestRun) { bestRun = run; best = lid; }
            });
            line = network.lines[best];
        } else {
            // No shared line (e.g. a walking transfer): use the edge's line.
            const edge = network.edgeMap.get(edgeKey(uId, vId));
            line = (edge && network.lines[edge.lineId]) ||
                network.lines[(u && u.lineIds[0]) || (v && v.lineIds[0])];
        }

        pushHop(legs, line || network.orderedLines[0] || FALLBACK_LINE, uId, vId);
    }

    return summarise(stationIds, legs, backendSource);
}

/**
 * Convert a GET /route payload into a route object. Matches nodes by id
 * first (ids come from the same server), then by station name.
 */
export function routeFromApiPayload(network, payload) {
    const nodes = Array.isArray(payload && payload.nodes) ? payload.nodes : [];

    const ids = nodes.map(node => {
        const id = node && node.id !== undefined ? String(node.id) : null;
        if (id && network.stations[id]) return id;

        const name = String((node && node.name) || node || '').trim();
        const match = network.stationsByName[name] ||
            network.stationList.find(s => s.name.toLowerCase() === name.toLowerCase());
        return match ? match.id : null;
    }).filter(Boolean);

    return ids.length >= 2 ? buildRouteFromStationIds(network, ids, 'remote') : null;
}
