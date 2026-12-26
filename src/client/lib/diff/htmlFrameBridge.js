/* global window, document, setTimeout, getComputedStyle, Element, Node, WheelEvent, MutationObserver, ResizeObserver */

/* Injected as text into the sandboxed pages of the rendered HTML diff (see htmlFrame.ts), ahead of the page's own code.
 *
 * PRism cannot look inside those frames, so this reports from the inside: where each visible block of the page
 * sits, and how the reader scrolls. In return it scrolls to where PRism says. Messages are its only channel. */
(() => {
	'use strict';

	const { token } = document.currentScript.dataset;
	document.currentScript.remove();

	const MEASURE_INTERVAL = 250;
	const TEXT_LIMIT       = 400;
	const HIDDEN           = new Set([ 'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'LINK', 'META', 'TITLE' ]);
	const REPLACED         = new Set([ 'IMG', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'HR', 'MATH' ]);
	/** The attributes a reader can see the effect of. Others, such as generated ids, would read as false changes. */
	const VISIBLE_ATTRIBUTES = [
		'href', 'src', 'srcset', 'alt', 'style', 'type', 'value', 'checked', 'placeholder', 'colspan', 'rowspan',
		'd', 'points', 'transform', 'viewBox', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'fill', 'stroke',
	];

	let driven     = false;
	let expectedY  = 0;
	let lastLayout = '';
	let timer      = null;

	const post = message => window.parent.postMessage({ prismFrame : token, ...message }, '*');

	window.addEventListener('message', event => {
		if (event.source !== window.parent || event.data?.prismFrame !== token) {
			return;
		}
		// The page's own message handlers have no use for these.
		event.stopImmediatePropagation();
		driven = true;
		window.scrollTo({ left : window.scrollX, top : event.data.top, behavior : 'instant' });
		expectedY = window.scrollY;
	});

	// Whatever scrolls the page other than PRism: the keyboard, the scrollbar, a link to a heading.
	window.addEventListener('scroll', () => {
		if (Math.abs(window.scrollY - expectedY) > 1) {
			expectedY = window.scrollY;
			post({ type : 'scroll', top : window.scrollY });
		}
	});

	// The wheel is handed over rather than left to the page, so that both panes also pass at a readable pace
	// through content that only one of them has.
	window.addEventListener('wheel', event => {
		if (!driven || event.defaultPrevented || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || scrollsInside(event)) {
			return;
		}
		event.preventDefault();
		post({ type : 'wheel', delta : event.deltaY * wheelUnit(event) });
	}, { passive : false });

	// A page given as text resolves its links against PRism's address, so a link to one of its own headings would
	// load PRism into the frame.
	window.addEventListener('click', event => {
		const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
		if (!link || event.defaultPrevented) {
			return;
		}
		event.preventDefault();
		const name = decodeFragment(link.getAttribute('href').slice(1));
		const goal = document.getElementById(name) ?? document.getElementsByName(name)[0];
		if (goal) {
			goal.scrollIntoView();
		}
		else if (name === '' || name.toLowerCase() === 'top') {
			window.scrollTo({ top : 0 });
		}
	});

	document.addEventListener('DOMContentLoaded', () => {
		measure();
		const resizes = new ResizeObserver(scheduleMeasure);
		resizes.observe(document.documentElement);
		if (document.body) {
			resizes.observe(document.body);
		}
		new MutationObserver(scheduleMeasure).observe(document.documentElement, { childList : true, characterData : true, subtree : true });
	});
	window.addEventListener('resize', scheduleMeasure);
	window.addEventListener('load', scheduleMeasure);
	// Opening a <details> and loading an image both move what follows. Neither event bubbles.
	document.addEventListener('toggle', scheduleMeasure, true);
	document.addEventListener('load', scheduleMeasure, true);

	function decodeFragment(fragment) {
		try {
			return decodeURIComponent(fragment);
		}
		catch {
			return fragment;
		}
	}

	/** Pixels per unit of wheel movement: some browsers count in lines or pages. */
	function wheelUnit(event) {
		if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
			return 16;
		}
		return event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerHeight : 1;
	}

	/** Whether something under the pointer, such as a long code block, still has room to scroll by itself. */
	function scrollsInside(event) {
		for (let el = event.target; el instanceof Element && el !== document.body && el !== document.documentElement; el = el.parentElement) {
			const room = event.deltaY < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
			if (room && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
				return true;
			}
		}
		return false;
	}

	/** Limited to a few times a second, for pages that never stop changing. */
	function scheduleMeasure() {
		timer ??= setTimeout(() => {
			timer = null;
			measure();
		}, MEASURE_INTERVAL);
	}

	function measure() {
		const root   = document.scrollingElement ?? document.documentElement;
		const blocks = [];
		if (document.body) {
			collect(document.body, blocks, { top : -Infinity, bottom : Infinity });
		}
		const layout  = { type : 'layout', height : root.scrollHeight, viewport : root.clientHeight, blocks };
		const encoded = JSON.stringify(layout);
		if (encoded !== lastLayout) {
			lastLayout = encoded;
			post(layout);
		}
	}

	/**
	 * Adds the blocks inside a container: every run of text and inline elements between two block-level elements is
	 * one, and block-level elements are descended into. `clip` is what the scrolling boxes around it leave visible.
	 */
	function collect(container, blocks, clip) {
		let run     = [];
		const flush = () => {
			if (run.length) {
				addBlock(run, container.tagName, blocks, clip);
				run = [];
			}
		};

		for (const node of container.childNodes) {
			if (node.nodeType === Node.TEXT_NODE) {
				if (run.length || node.data.trim()) {
					run.push(node);
				}
				continue;
			}
			if (node.nodeType !== Node.ELEMENT_NODE || HIDDEN.has(node.tagName)) {
				continue;
			}
			const style = getComputedStyle(node);
			// What is fixed to the window has no place in the document to line up or mark.
			if (style.display === 'none' || style.position === 'fixed') {
				continue;
			}
			if (isInline(style) && !holdsBlocks(node)) {
				run.push(node);
				continue;
			}
			flush();
			if (isWhole(node)) {
				addBlock([ node ], container.tagName, blocks, clip);
				continue;
			}
			collect(node, blocks, /auto|scroll|hidden|clip/.test(style.overflowY) ? clipTo(node, clip) : clip);
		}
		flush();
	}

	function isInline(style) {
		return style.display.startsWith('inline') || style.display.startsWith('ruby');
	}

	/** Whether an inline element, such as a link around a card, wraps block-level content. */
	function holdsBlocks(el) {
		if (REPLACED.has(el.tagName.toUpperCase())) {
			return false;
		}
		return Array.from(el.children).some(child => {
			const style = getComputedStyle(child);
			return !HIDDEN.has(child.tagName) && style.display !== 'none' && (!isInline(style) || holdsBlocks(child));
		});
	}

	/** A table row reads as one line, and a closed <details> shows nothing of what changed in it. */
	function isWhole(el) {
		return REPLACED.has(el.tagName.toUpperCase())
			|| (el.tagName === 'TR' && !el.querySelector('table, h1, h2, h3, h4, h5, h6'))
			|| (el.tagName === 'DETAILS' && !el.open);
	}

	function clipTo(el, clip) {
		const box = el.getBoundingClientRect();
		return { top : Math.max(clip.top, box.top), bottom : Math.min(clip.bottom, box.bottom) };
	}

	function addBlock(nodes, parentTag, blocks, clip) {
		const range = document.createRange();
		range.setStartBefore(nodes[0]);
		range.setEndAfter(nodes[nodes.length - 1]);
		const box    = range.getBoundingClientRect();
		const top    = Math.max(box.top, clip.top);
		const bottom = Math.min(box.bottom, clip.bottom);
		if (bottom <= top) {
			return;
		}
		const parts = [ parentTag ];
		nodes.forEach(node => describe(node, parts));
		const text = nodes.map(node => node.textContent).join(' ').replace(/\s+/g, ' ').trim();
		blocks.push({
			key    : hash(parts.join('').replace(/\s+/g, ' ').trim()),
			text   : text.slice(0, TEXT_LIMIT),
			top    : top + window.scrollY,
			bottom : bottom + window.scrollY,
		});
	}

	/** Appends what a reader sees of a node: its text, the elements around it and their visible attributes. */
	function describe(node, parts) {
		if (node.nodeType === Node.TEXT_NODE) {
			parts.push(node.data);
		}
		else if (node.nodeType === Node.ELEMENT_NODE && !HIDDEN.has(node.tagName)) {
			parts.push('<', node.tagName);
			for (const name of VISIBLE_ATTRIBUTES) {
				if (node.hasAttribute(name)) {
					parts.push('|', name, '=', node.getAttribute(name));
				}
			}
			parts.push('>');
			node.childNodes.forEach(child => describe(child, parts));
			parts.push('</>');
		}
	}

	/** Two 32-bit FNV-1a style hashes side by side, so that a page's inlined images need not travel with every report. */
	function hash(text) {
		let a = 0x811c9dc5;
		let b = 0x1b873593;
		for (let i = 0; i < text.length; i++) {
			const code = text.charCodeAt(i);
			a          = Math.imul(a ^ code, 0x01000193);
			b          = Math.imul(b ^ code, 0x5bd1e995) + 1;
		}
		return (a >>> 0).toString(36) + (b >>> 0).toString(36);
	}
})();
