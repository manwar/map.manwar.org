/**
 * code-panel.js — "Perl / CPAN" tab: generated Perl script, API & CLI
 * equivalents of the current route, and a graph summary.
 */

import { state, getActiveNetwork } from './state.js';
import { buildApiUrl } from './api.js';
import { byId, escapeHtml, showToast, copyToClipboard, setHidden } from './utils.js';

const SUBTABS = ['perl', 'cli', 'schema'];
const SUBTAB_CLASSES = {
    active: 'px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 text-white cursor-pointer',
    inactive: 'px-2 py-1 rounded-md text-[11px] font-semibold text-slate-400 hover:text-slate-200 cursor-pointer'
};

/** Escape a value for a single-quoted Perl string. */
const perlQuote = (value) => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/**
 * Origin/destination to show in examples: the user's selection, else the
 * map's first sample route, else the first and last stations.
 */
function exampleEndpoints(network) {
    if (!network) return { from: 'FROM', to: 'TO' };
    const sample = (network.samples || [])[0] || [];
    const list = network.stationList;
    return {
        from: state.fromStation || sample[0] || list[0]?.name || 'FROM',
        to: state.toStation || sample[1] || list[list.length - 1]?.name || 'TO'
    };
}

// =============================================================================
// 1. SUB-TAB SWITCHING
// =============================================================================

export function switchCodeSubTab(subTab) {
    state.codeSubTab = subTab;
    SUBTABS.forEach(key => {
        byId(`subtab-${key}`).className = key === subTab ? SUBTAB_CLASSES.active : SUBTAB_CLASSES.inactive;
    });
    setHidden(byId('perlCodeContainer'), subTab !== 'perl');
    setHidden(byId('cliOutputContainer'), subTab !== 'cli');
    setHidden(byId('schemaInspectorContainer'), subTab !== 'schema');
    updateCodePanel();
}

/** Refresh whatever the code panel is currently showing. */
export function updateCodePanel() {
    renderPerlScript();
    if (state.codeSubTab === 'cli') renderApiAndCli();
    if (state.codeSubTab === 'schema') renderGraphSummary();
}

// =============================================================================
// 2. PERL SCRIPT
// =============================================================================

function renderPerlScript() {
    const network = getActiveNetwork();
    const module = network?.module || 'Map::Tube';
    const { from, to } = exampleEndpoints(network);

    byId('perlCodeBlock').textContent = `#!/usr/bin/env perl
use strict;
use warnings;
use ${module};

my $tube  = ${module}->new;
my $route = $tube->get_shortest_route('${perlQuote(from)}', '${perlQuote(to)}');

print "Network : ", $tube->name, "\\n";
print "Stops   : ", scalar(@{$route->nodes}) - 1, "\\n";
print "Route   : ", $route->as_string, "\\n";

# Inspect each node & line along the path:
foreach my $node (@{$route->nodes}) {
    my @lines = map { $_->name } @{$node->line};
    printf "  %-28s [%s]\\n", $node->name, join(', ', @lines);
}
`;
}

// =============================================================================
// 3. API REQUEST & map-tube CLI
// =============================================================================

function renderApiAndCli() {
    const network = getActiveNetwork();
    const container = byId('cliOutputContainer');
    if (!network) {
        container.innerHTML = '<div class="text-slate-500">No network loaded.</div>';
        return;
    }

    const { from, to } = exampleEndpoints(network);
    const route = state.activeRoute;
    const names = route ? route.stationIds.map(id => network.stations[id]?.name || id) : [];
    const asString = state.lastRawApiResponse?.as_string ||
        (route ? names.join(', ') : 'Find a route to see $route->as_string');

    const nodeBreakdown = route
        ? route.stationIds.map(id => {
            const st = network.stations[id];
            const lines = (st?.lineIds || []).map(lid => network.lines[lid]?.name).filter(Boolean);
            return `  ${(st?.name || id).padEnd(26)} [${lines.join(', ')}]`;
        }).join('\n')
        : '';

    const apiBlock = `
        <div class="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div class="text-emerald-400 font-semibold">$ PAGI::FastAPI request</div>
            <div class="text-sky-300 break-all">GET ${escapeHtml(buildApiUrl('/route', { map: network.id, from, to }))}</div>
            ${state.lastRawApiResponse
                ? `<pre class="pt-1 text-emerald-200 whitespace-pre-wrap text-[11px]">${escapeHtml(JSON.stringify(state.lastRawApiResponse, null, 2))}</pre>`
                : '<div class="pt-1 text-slate-400">Find a route to see the live response.</div>'}
        </div>`;

    container.innerHTML = `
        ${apiBlock}
        <div class="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div class="text-purple-400 font-semibold">$ map-tube CLI equivalent</div>
            <div class="text-sky-300 break-all">$ map-tube --map=${escapeHtml(network.id)} --start="${escapeHtml(from)}" --end="${escapeHtml(to)}"</div>
            <div class="pt-1 text-slate-200 whitespace-pre-wrap">${escapeHtml(asString)}</div>
        </div>
        ${nodeBreakdown ? `
        <div class="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div class="text-amber-300 font-semibold mb-1"># @{$route->nodes} breakdown</div>
            <pre class="whitespace-pre-wrap text-slate-300 text-[11px]">${escapeHtml(nodeBreakdown)}</pre>
        </div>` : ''}`;
}

// =============================================================================
// 4. GRAPH SUMMARY
// =============================================================================

function renderGraphSummary() {
    const network = getActiveNetwork();
    const container = byId('schemaInspectorContainer');
    if (!network) {
        container.innerHTML = '<div class="text-slate-500">No network loaded.</div>';
        return;
    }

    const hubs = network.stationList.filter(s => s.isHub).length;
    const walks = network.edges.filter(e => e.isTransfer).length;
    const lines = network.orderedLines.map(l => `• ${l.name} (${l.stations.length} stations)`).join('\n');

    container.innerHTML = `
        <div class="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1">
            <div class="text-emerald-400 font-semibold">// Topology summary</div>
            <div>Module      : ${escapeHtml(network.module)}</div>
            <div>Source      : ${escapeHtml(network.sourceLabel)}</div>
            <div>Lines       : ${network.orderedLines.length}</div>
            <div>Stations    : ${network.stationList.length} (${hubs} multi-line hubs)</div>
            <div>Edges       : ${network.edges.length} (${walks} walking/other_link edges)</div>
        </div>
        <div class="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div class="text-sky-400 font-semibold mb-1">// Lines</div>
            <pre class="whitespace-pre-wrap text-slate-300">${escapeHtml(lines)}</pre>
        </div>`;
}

// =============================================================================
// 5. COPY
// =============================================================================

export async function copyCode() {
    const sourceId = {
        perl: 'perlCodeBlock',
        cli: 'cliOutputContainer',
        schema: 'schemaInspectorContainer'
    }[state.codeSubTab];

    try {
        await copyToClipboard(byId(sourceId).innerText);
        showToast('Copied to clipboard');
    } catch {
        showToast('Unable to copy automatically');
    }
}
