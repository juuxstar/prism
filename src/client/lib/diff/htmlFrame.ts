/**
 * PRism's side of the conversation with the sandboxed pages of the rendered HTML diff.
 *
 * The frames keep their opaque origin, so a small script placed in each page reports its layout and scrolling by
 * message. The page itself is untrusted and could send the same messages, so everything read here is checked, and
 * is only ever used as numbers to scroll by and text to compare.
 */

import type { PageBlock, PageLayout } from '@/lib/diff/pageAlignment';

/** Far more than any page a person would review; it bounds what a hostile one can make PRism work through. */
const MAX_BLOCKS = 20_000;

/** The doctype and whatever may precede it. Anything placed ahead of a doctype would put the page in quirks mode. */
const DOCTYPE = /^\uFEFF?(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i;

/** Puts the bridge ahead of everything in the page, where a content security policy of its own cannot block it yet. */
export function withFrameBridge(html: string, bridge: string, token: string): string {
	const at = DOCTYPE.exec(html)?.[0].length ?? 0;
	return `${html.slice(0, at)}<script data-token="${token}">${bridge}</script>${html.slice(at)}`;
}

/** A frame's message, or null when it is malformed or is not from the page that `token` was given to. */
export function parseFrameMessage(data: unknown, token: string): FrameMessage | null {
	if (!isRecord(data) || data.prismFrame !== token) {
		return null;
	}
	if (data.type === 'scroll' && isFiniteNumber(data.top)) {
		return { type : 'scroll', top : data.top };
	}
	if (data.type === 'wheel' && isFiniteNumber(data.delta)) {
		return { type : 'wheel', delta : data.delta };
	}
	if (data.type === 'layout' && isFiniteNumber(data.height) && isFiniteNumber(data.viewport) && Array.isArray(data.blocks)) {
		const { height, viewport } = data;
		const blocks               = data.blocks.slice(0, MAX_BLOCKS).filter(isPageBlock);
		return { type : 'layout', layout : { height : Math.max(0, height), viewport : Math.max(0, viewport), blocks } };
	}
	return null;
}

function isPageBlock(value: unknown): value is PageBlock {
	return isRecord(value) && typeof value.key === 'string' && typeof value.text === 'string'
		&& isFiniteNumber(value.top) && isFiniteNumber(value.bottom);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

export type FrameMessage =
	| { type: 'layout'; layout: PageLayout }
	/** The page was scrolled by something other than PRism. */
	| { type: 'scroll'; top: number }
	| { type: 'wheel'; delta: number };
