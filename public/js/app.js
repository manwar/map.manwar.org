/**
 * app.js — Entry point.
 *
 * Wires DOM events to the feature modules and boots the page. Buttons in
 * index.html (and in dynamically rendered markup) declare what they do with
 * data-action="name" and an optional data-arg="value"; one delegated click
 * listener looks the action up in ACTIONS below.
 */

import { ALLOW_API_OVERRIDE } from './config.js';
import { byId, refreshIcons, setHidden, showToast } from './utils.js';
import {
    loadCatalogue, retryLoad, handleMapSelectChange, prepareApiConfigModal, saveApiConfig
} from './network.js';
import {
    calculateRoute, clearRoute, resetAll, clearInput, swapStations, handleStationInput,
    pickStation, setStationFromPopover, useSampleRoute
} from './planner.js';
import {
    setupMapInteractions, zoomMap, resetZoom, toggleLayoutMode, toggleAllLabels,
    toggleLineHighlight, clearLineHighlight, closeStationPopover
} from './map-view.js';
import { switchTab, toggleMobileSidebar, filterExplorer, showRouteIdle } from './sidebar.js';
import { switchCodeSubTab, copyCode } from './code-panel.js';

// =============================================================================
// 1. MODALS
// =============================================================================

const MODAL_IDS = ['apiConfigModal', 'infoModal'];

function openModal(id) {
    setHidden(byId(id), false);
}

function closeModal(id) {
    setHidden(byId(id), true);
}

function openApiConfigModal() {
    prepareApiConfigModal();
    openModal('apiConfigModal');
}

// =============================================================================
// 2. ACTION REGISTRY  (data-action="name" data-arg="value")
// =============================================================================

const ACTIONS = {
    // Header & modals
    resetAll:                 () => resetAll(),
    openModal:                (id) => openModal(id),
    closeModal:               (id) => closeModal(id),
    openApiConfig:            () => openApiConfigModal(),
    useApiPreset:             (url) => { byId('remoteApiUrlInput').value = url; },
    saveApiConfig:            async () => { if (await saveApiConfig()) closeModal('apiConfigModal'); },
    retryLoad:                () => retryLoad(),
    toggleMobileSidebar:      () => toggleMobileSidebar(),

    // Sidebar tabs
    switchTab:                (tab) => switchTab(tab),
    switchCodeSubTab:         (sub) => switchCodeSubTab(sub),
    copyCode:                 () => copyCode(),

    // Route planner
    calculateRoute:           () => calculateRoute(),
    clearRoute:               () => clearRoute(),
    clearInput:               (field) => clearInput(field),
    swapStations:             () => swapStations(),
    pickStation:              (name) => pickStation(name),
    useSampleRoute:           (_arg, el) => useSampleRoute(el.dataset.from, el.dataset.to),
    setStationFromPopover:    (field) => setStationFromPopover(field),
    closeStationPopover:      () => closeStationPopover(),

    // Map view
    zoomMap:                  (factor) => zoomMap(factor),
    resetZoom:                () => resetZoom(),
    toggleLayoutMode:         () => toggleLayoutMode(),
    toggleAllLabels:          () => toggleAllLabels(),
    toggleLineHighlight:      (lineId) => toggleLineHighlight(lineId),
    clearLineHighlight:       () => clearLineHighlight(),
    highlightLineFromExplorer: (lineId) => { toggleLineHighlight(lineId); switchTab('route'); }
};

/** One delegated listener for every [data-action] element. */
function handleActionClick(event) {
    const el = event.target.closest('[data-action]');
    if (!el) return;

    const action = ACTIONS[el.dataset.action];
    if (!action) {
        console.warn(`Unknown action "${el.dataset.action}"`);
        return;
    }
    if (el.tagName === 'A') event.preventDefault();
    action(el.dataset.arg, el, event);
}

// =============================================================================
// 3. EVENT BINDING
// =============================================================================

function bindEvents() {
    document.addEventListener('click', handleActionClick);

    // Network dropdown
    byId('citySelector').addEventListener('change', (e) => handleMapSelectChange(e.target.value));

    // Origin / destination inputs (Enter = find route)
    [['fromInput', 'from'], ['toInput', 'to']].forEach(([id, field]) => {
        const input = byId(id);
        ['input', 'change'].forEach(type =>
            input.addEventListener(type, () => handleStationInput(field, input.value)));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') calculateRoute(); });
    });

    // Lines & Nodes filter
    byId('linesFilterInput').addEventListener('input', (e) => filterExplorer(e.target.value));

    // Close modals on backdrop click or Escape
    MODAL_IDS.forEach(id => {
        byId(id).addEventListener('click', (e) => { if (e.target.id === id) closeModal(id); });
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        MODAL_IDS.forEach(closeModal);
        closeStationPopover();
    });
}

// =============================================================================
// 4. BOOT
// =============================================================================

/**
 * On a public site the API address can't be changed from the browser, so
 * the controls that open the API settings dialog are removed or made inert.
 */
function applyDeploymentMode() {
    if (ALLOW_API_OVERRIDE) return;
    document.querySelectorAll('[data-dev-only]').forEach(el => {
        if (el.dataset.devOnly === 'remove') {
            el.remove();
            return;
        }
        el.removeAttribute('data-action');
        el.removeAttribute('title');
        el.removeAttribute('aria-label');
        el.classList.remove('cursor-pointer', 'hover:bg-emerald-100/80');
        el.classList.add('cursor-default', 'pointer-events-none');
        el.tabIndex = -1;
    });
}

/** Last-resort handlers so an unexpected error never fails silently. */
function installGlobalErrorHandlers() {
    window.addEventListener('error', (e) => {
        console.error('Unhandled error:', e.error || e.message);
        showToast('Something went wrong. Please reload the page.');
    });
    window.addEventListener('unhandledrejection', (e) => {
        console.error('Unhandled promise rejection:', e.reason);
        showToast('Something went wrong. Please try again.');
    });
}

function boot() {
    installGlobalErrorHandlers();
    refreshIcons();
    applyDeploymentMode();
    bindEvents();
    setupMapInteractions();
    showRouteIdle();
    loadCatalogue();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
