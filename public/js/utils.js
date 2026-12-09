/**
 * utils.js — Small DOM and formatting helpers shared by every module.
 */

import { createIcons } from '../vendor/lucide-icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Shorthand for document.getElementById. */
export const byId = (id) => document.getElementById(id);

/** Escape a value for safe interpolation into HTML (text or attributes). */
export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Show or hide an element using Tailwind's `hidden` class. */
export function setHidden(el, hidden) {
    if (el) el.classList.toggle('hidden', hidden);
}

/** Set textContent on every element marked data-bind="<key>". */
export function bindText(key, value) {
    document.querySelectorAll(`[data-bind="${key}"]`).forEach(el => {
        el.textContent = value;
    });
}

/** Create an SVG element with attributes in one call. */
export function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, val]) => el.setAttribute(key, val));
    return el;
}

/** Replace <i data-lucide="..."> placeholders with SVG icons (self-hosted, tree-shaken). */
export function refreshIcons() {
    try {
        createIcons();
    } catch (err) {
        console.warn('Icons could not be rendered:', err);
    }
}

/** Hostname (and port) of a URL, for compact labels. */
export function hostOf(url) {
    try {
        return new URL(url).host;
    } catch {
        return String(url || '');
    }
}

// -----------------------------------------------------------------------------
// Toast notifications
// -----------------------------------------------------------------------------

let toastTimer = null;

/** Show a short message at the bottom of the screen. */
export function showToast(message) {
    const banner = byId('toastBanner');
    byId('toastMessage').textContent = message;
    banner.classList.remove('opacity-0', 'pointer-events-none', 'translate-y-2');
    banner.classList.add('opacity-100', 'translate-y-0');

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        banner.classList.add('opacity-0', 'pointer-events-none', 'translate-y-2');
        banner.classList.remove('opacity-100', 'translate-y-0');
    }, 2600);
}

/** Copy text to the clipboard, falling back to execCommand on plain HTTP. */
export async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const temp = document.createElement('textarea');
    temp.value = text;
    document.body.appendChild(temp);
    temp.select();
    try {
        if (!document.execCommand('copy')) throw new Error('copy rejected');
    } finally {
        document.body.removeChild(temp);
    }
}
