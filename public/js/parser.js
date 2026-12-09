/**
 * parser.js — Turn Map::Tube data into the in-memory network graph.
 *
 * Takes the JSON returned by GET /map (same shape as a Map::Tube JSON map
 * file) and produces:
 *
 *   network = {
 *     id, name, module, flag, sourceLabel,
 *     lines:        { lineId: { id, name, color, stations: [names] } },
 *     orderedLines: [line, ...],
 *     stations:     { stationId: { id, name, lineIds, links, otherLinks, x, y, ... } },
 *     stationsByName, stationList,
 *     edges: [{ id, from, to, lineId, color, isTransfer }], edgeMap
 *   }
 *
 * `applyServerLines()` then overlays GET /lines (authoritative colours and
 * station order) on top of the graph.
 */

import { CONFIG } from './config.js';
import { computeSchematicLayout, applyLayoutMode } from './layout.js';

const DEFAULT_LINE = { id: 'default', name: 'Line', color: '#2563EB' };

/** Stable, URL-safe key for a line name or id. */
const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '_');

/** Undirected edge key for two station ids. */
export const edgeKey = (a, b) => (a < b ? `${a}__${b}` : `${b}__${a}`);

/** Fallback colour for the n-th line. */
const paletteColor = (index) => CONFIG.fallbackPalette[index % CONFIG.fallbackPalette.length];

/** Normalise a colour value ("FF0000" → "#FF0000"). */
function normaliseColor(raw) {
    let color = String(raw || '').trim();
    if (color && !color.startsWith('#') && /^[0-9a-fA-F]{3,8}$/.test(color)) {
        color = `#${color}`;
    }
    return color;
}

// =============================================================================
// 1. FIELD PARSERS
// =============================================================================

/** Parse one <line> / lines.line[] entry into { id, name, color, stations }. */
function parseLineEntry(rawLine, index) {
    if (!rawLine) return null;

    if (typeof rawLine === 'string') {
        const name = rawLine.trim();
        return name ? { id: slug(name), name, color: paletteColor(index), stations: [] } : null;
    }

    const name = String(rawLine.name || rawLine['@name'] || rawLine.id || rawLine['@id'] || `Line ${index + 1}`).trim();
    const id = slug(rawLine.id || rawLine['@id'] || name);
    const color = normaliseColor(rawLine.color || rawLine['@color']) || paletteColor(index);
    return { id, name, color, stations: [] };
}

/**
 * Parse a station's `line` attribute ("Central:3,Victoria" or an array) into
 * [{ lineId, order }]. Unknown lines are created on the fly.
 */
function parseStationLineRefs(lineSpec, lineIndex) {
    if (!lineSpec) return [];

    const raw = Array.isArray(lineSpec)
        ? lineSpec.map(item => (typeof item === 'object' ? (item.name || item['@name'] || item.id || '') : String(item))).join(',')
        : String(lineSpec);

    const refs = [];
    raw.split(',').forEach(part => {
        const [namePart, orderPart] = part.trim().split(':');
        const lineName = (namePart || '').trim();
        if (!lineName) return;

        const line = lineIndex.resolveOrCreate(lineName);
        const order = orderPart !== undefined ? Number(orderPart.trim()) : NaN;
        refs.push({ lineId: line.id, order: Number.isFinite(order) ? order : null });
    });
    return refs;
}

/** Parse a `link` / `other_link` value (string, number, object or array) into ids. */
function parseLinkList(linkSpec) {
    if (!linkSpec) return [];

    const tokens = (item) => {
        if (item === null || item === undefined) return [];
        if (typeof item === 'string' || typeof item === 'number') return String(item).split(',');
        if (typeof item === 'object') {
            const candidate = item.id ?? item['@id'] ?? item.station ?? item['@station'] ??
                item.name ?? item['@name'] ?? item['#text'] ?? item.text ?? '';
            return String(candidate).split(',');
        }
        return [];
    };

    return (Array.isArray(linkSpec) ? linkSpec : [linkSpec])
        .flatMap(tokens)
        .map(s => String(s).trim())
        .filter(Boolean);
}

// =============================================================================
// 2. SOURCE FORMAT (GET /map JSON → raw { name, lines, stations })
// =============================================================================

function extractFromJson(parsed) {
    const root = parsed.tube || parsed;
    const asList = (container, key) => {
        if (container && container[key]) return Array.isArray(container[key]) ? container[key] : [container[key]];
        return Array.isArray(container) ? container : [];
    };

    const stations = asList(root.stations, 'station').map(st => ({
        id: st.id || st['@id'] || st.name || st['@name'] || '',
        name: st.name || st['@name'] || '',
        line: st.line || st['@line'] || '',
        link: st.link || (st.links && st.links.link) || '',
        other_link: st.other_link || (st.other_links && st.other_links.other_link) || ''
    }));

    return {
        name: root.name || root['@name'] || root.title || 'Map::Tube Network',
        lines: asList(root.lines, 'line'),
        stations
    };
}

// =============================================================================
// 3. GRAPH BUILDER
// =============================================================================

/** Lookup of lines by id and by lower-cased name, creating unknown ones. */
function createLineIndex() {
    const byId = {};
    const byName = {};
    const ordered = [];

    const add = (line) => {
        if (byId[line.id]) return byId[line.id];
        byId[line.id] = line;
        byName[line.name.toLowerCase()] = line;
        ordered.push(line);
        return line;
    };

    return {
        byId,
        ordered,
        add,
        resolveOrCreate(name) {
            const key = name.toLowerCase();
            return byName[key] || byId[slug(key)] ||
                add({ id: slug(key), name, color: paletteColor(ordered.length), stations: [] });
        }
    };
}

/**
 * Build a network from Map::Tube data.
 *
 * @param {object} input  parsed JSON from GET /map
 * @param {object} meta   { id, name, module, flag, sourceLabel }
 */
export function parseNetwork(input, meta = {}) {
    if (!input || typeof input !== 'object') {
        throw new Error('The API returned no map data.');
    }
    const raw = extractFromJson(input);

    // --- Lines ---------------------------------------------------------------
    const lineIndex = createLineIndex();
    (raw.lines || []).forEach((rawLine, i) => {
        const line = parseLineEntry(rawLine, i);
        if (line) lineIndex.add(line);
    });

    // --- Stations ------------------------------------------------------------
    const stationsById = {};
    const stationsByName = {};
    const stationList = [];
    const lineOrder = {};   // lineId → Map(stationId → order index)

    (raw.stations || []).forEach((rawSt, i) => {
        const name = String(rawSt.name || '').trim();
        if (!name) return;

        const id = String(rawSt.id || `st_${i + 1}`).trim();
        const refs = parseStationLineRefs(rawSt.line, lineIndex);
        refs.forEach(r => {
            lineOrder[r.lineId] = lineOrder[r.lineId] || new Map();
            if (r.order !== null) lineOrder[r.lineId].set(id, r.order);
        });

        const lineIds = refs.map(r => r.lineId);
        const station = {
            id,
            name,
            lineIds,
            links: parseLinkList(rawSt.link),
            otherLinks: parseLinkList(rawSt.other_link),
            isHub: lineIds.length > 1,
            x: 0, y: 0, organicX: 0, organicY: 0, octiX: 0, octiY: 0
        };

        stationsById[id] = station;
        stationsByName[name] = station;
        stationList.push(station);
    });

    // --- Resolve links (by id or name) and make them symmetric ---------------
    const resolve = (ref) => {
        if (!ref) return null;
        if (stationsById[ref]) return stationsById[ref];
        if (stationsByName[ref]) return stationsByName[ref];
        const lower = String(ref).trim().toLowerCase();
        return stationList.find(s => s.id.toLowerCase() === lower || s.name.toLowerCase() === lower) || null;
    };

    stationList.forEach(st => {
        const links = [];
        st.links.forEach(ref => {
            const target = resolve(ref);
            if (!target || target.id === st.id) return;
            if (!links.includes(target.id)) links.push(target.id);
            if (!target.links.includes(st.id)) target.links.push(st.id);
        });
        st.links = links;

        st.otherLinks = [...new Set(
            st.otherLinks.map(resolve).filter(t => t && t.id !== st.id).map(t => t.id)
        )];
    });

    // --- Edges ---------------------------------------------------------------
    const edges = [];
    const edgeMap = new Map();

    const registerEdge = (idA, idB, isTransfer) => {
        const a = stationsById[idA];
        const b = stationsById[idB];
        if (!a || !b || idA === idB) return;

        const key = edgeKey(idA, idB);
        if (edgeMap.has(key)) return;

        const shared = a.lineIds.filter(lid => b.lineIds.includes(lid));
        const lineId = shared[0] || a.lineIds[0] || b.lineIds[0];
        const line = lineIndex.byId[lineId] || lineIndex.ordered[0] || DEFAULT_LINE;

        const edge = { id: key, from: idA, to: idB, lineId: line.id, color: isTransfer ? '#64748B' : line.color, isTransfer };
        edgeMap.set(key, edge);
        edges.push(edge);
    };

    stationList.forEach(st => {
        st.links.forEach(id => registerEdge(st.id, id, false));
        st.otherLinks.forEach(id => registerEdge(st.id, id, true));
    });

    // --- Station order per line (from "Line:index" tokens, else by name) -----
    lineIndex.ordered.forEach(line => {
        const order = lineOrder[line.id] || new Map();
        line.stations = stationList
            .filter(st => st.lineIds.includes(line.id))
            .sort((a, b) => {
                const oa = order.has(a.id) ? order.get(a.id) : Infinity;
                const ob = order.has(b.id) ? order.get(b.id) : Infinity;
                return oa !== ob ? oa - ob : a.name.localeCompare(b.name);
            })
            .map(st => st.name);
    });

    // A schema without links: connect consecutive stations on each line.
    if (edgeMap.size === 0) {
        lineIndex.ordered.forEach(line => {
            for (let i = 0; i < line.stations.length - 1; i++) {
                const a = stationsByName[line.stations[i]];
                const b = stationsByName[line.stations[i + 1]];
                if (a && b) registerEdge(a.id, b.id, false);
            }
        });
    }

    const network = {
        id: meta.id,
        name: meta.name || raw.name,
        module: meta.module || 'Map::Tube',
        flag: meta.flag || '🚇',
        sourceLabel: meta.sourceLabel || 'Map::Tube API',
        lines: lineIndex.byId,
        orderedLines: lineIndex.ordered,
        stations: stationsById,
        stationsByName,
        stationList,
        edges,
        edgeMap
    };

    computeSchematicLayout(network);
    applyLayoutMode(network);
    return network;
}

// =============================================================================
// 4. SERVER LINE OVERLAY (GET /lines)
// =============================================================================

/**
 * Apply the authoritative line list from GET /lines to a parsed network:
 * line colours, line order, ordered station lists, and edge → line
 * assignment for stations that are consecutive on a line.
 */
export function applyServerLines(network, serverLines) {
    if (!Array.isArray(serverLines) || serverLines.length === 0) return network;

    const byName = {};
    network.orderedLines.forEach(line => { byName[line.name.toLowerCase()] = line; });

    const ordered = [];
    const consecutive = new Map();   // edgeKey → lineId

    serverLines.forEach((srv, i) => {
        const name = String(srv.name || srv.id || '').trim();
        if (!name) return;

        let line = byName[name.toLowerCase()];
        if (!line) {
            line = { id: slug(srv.id || name), name, color: paletteColor(i), stations: [] };
            network.lines[line.id] = line;
            byName[name.toLowerCase()] = line;
        }

        const color = normaliseColor(srv.color);
        if (color) line.color = color;

        const stationIds = (srv.stations || [])
            .map(s => (typeof s === 'object' ? s.id : s))
            .map(String)
            .filter(id => network.stations[id]);

        if (stationIds.length) {
            line.stations = stationIds.map(id => network.stations[id].name);
            for (let k = 0; k < stationIds.length - 1; k++) {
                const key = edgeKey(stationIds[k], stationIds[k + 1]);
                if (network.edgeMap.has(key) && !consecutive.has(key)) consecutive.set(key, line.id);
            }
        }
        ordered.push(line);
    });

    // Keep any lines the graph knows about that /lines did not mention.
    network.orderedLines.forEach(line => { if (!ordered.includes(line)) ordered.push(line); });
    network.orderedLines = ordered;

    // Re-colour edges now that line colours and adjacency are known.
    network.edges.forEach(edge => {
        if (consecutive.has(edge.id)) edge.lineId = consecutive.get(edge.id);
        if (!edge.isTransfer) edge.color = (network.lines[edge.lineId] || DEFAULT_LINE).color;
    });

    return network;
}
