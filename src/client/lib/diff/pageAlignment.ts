/**
 * Lines up two versions of a rendered page from the positions of their blocks.
 *
 * Both panes follow one shared scroll position, which moves through the two pages at different rates so that
 * corresponding blocks stay level. The line they are level on travels from the top of the panes to the bottom as the
 * reader goes from the start of the document to its end, which lets both pages reach their ends together.
 */

import { resolveScrollProportional }                            from '@/lib/diff/diffVirtualScroll';
import { longestIncreasingByNew, matchLines, pairChangedLines } from '@/lib/diff/lineMatcher';
import type { DiffLine, ScrollSegment }                         from '@/lib/diff/prDiffTypes';

/** Slices the minimap is drawn from: few enough that a one-line change on a very long page is still visible. */
const MINIMAP_SLICES = 500;

export function alignPages(left: PageLayout, right: PageLayout): PageAlignment {
	const { pairs, removed, added } = matchBlocks(left.blocks, right.blocks);
	const segments                  = buildSegments(pairs, left.height, right.height);
	const height                    = segments.reduce((sum, segment) => sum + segment.virtualLength, 0);

	return {
		segments,
		height,
		viewport     : Math.min(left.viewport, right.viewport),
		minimapLeft  : minimapLines(removed, segments, 'left', height),
		minimapRight : minimapLines(added, segments, 'right', height),
	};
}

export function maxScroll({ height, viewport }: PageAlignment): number {
	return Math.max(0, height - viewport);
}

/** Where each page has to be scrolled to for a shared scroll position. */
export function pageScrollTops(alignment: PageAlignment, scrollTop: number): { left: number; right: number } {
	const max = maxScroll(alignment);
	if (max <= 0) {
		return { left : 0, right : 0 };
	}
	const progress        = Math.min(1, Math.max(0, scrollTop / max));
	const { left, right } = resolveScrollProportional(alignment.segments, progress * alignment.height);
	const level           = progress * alignment.viewport;
	return { left : Math.max(0, left - level), right : Math.max(0, right - level) };
}

/** The shared scroll position that puts one page at `top`, for when the page was scrolled by itself. */
export function scrollTopForPage(alignment: PageAlignment, side: Side, top: number): number {
	let lo = 0;
	let hi = maxScroll(alignment);
	// The two pages advance at varying rates, so the position is searched for rather than computed.
	for (let i = 0; i < 40; i++) {
		const mid = (lo + hi) / 2;
		if (pageScrollTops(alignment, mid)[side] < top) {
			lo = mid;
		}
		else {
			hi = mid;
		}
	}
	return (lo + hi) / 2;
}

/** Which blocks correspond, whether unchanged or edited, and which differ from the other side. */
function matchBlocks(left: PageBlock[], right: PageBlock[]): { pairs: BlockPair[]; removed: PageBlock[]; added: PageBlock[] } {
	const edits                = matchLines(left.map(block => block.key), right.map(block => block.key));
	const pairs: BlockPair[]   = [];
	const removed: PageBlock[] = [];
	const added: PageBlock[]   = [];

	let i = 0;
	while (i < edits.length) {
		if (edits[i].type === 'keep') {
			pairs.push([ left[edits[i].oldIdx!], right[edits[i].newIdx!] ]);
			i++;
			continue;
		}
		const dels: PageBlock[] = [];
		const adds: PageBlock[] = [];
		while (i < edits.length && edits[i].type !== 'keep') {
			const edit = edits[i++];
			if (edit.type === 'del') {
				dels.push(left[edit.oldIdx!]);
			}
			else {
				adds.push(right[edit.newIdx!]);
			}
		}
		for (const [ del, add ] of pairChangedLines(dels.map(block => block.text), adds.map(block => block.text))) {
			pairs.push([ dels[del], adds[add] ]);
		}
		removed.push(...dels);
		added.push(...adds);
	}

	return { pairs, removed, added };
}

/**
 * The stretches between corresponding points of the two pages. Blocks are matched in document order, which columns
 * and floats do not lay out from top to bottom, so only the longest chain that descends on both pages is used.
 */
function buildSegments(pairs: BlockPair[], leftHeight: number, rightHeight: number): ScrollSegment[] {
	const tops = pairs.map(([ l, r ], index) => {
		const point: [number, number] = [ l.top, r.top ];
		return { point, index };
	}).sort((a, b) => a.point[0] - b.point[0]);
	const ends                      = new Map(tops.map(({ point, index }) => [ point, [ pairs[index][0].bottom, pairs[index][1].bottom ] ]));
	const segments: ScrollSegment[] = [];
	let leftPos                     = 0;
	let rightPos                    = 0;

	const advanceTo = (l: number, r: number) => {
		if (l < leftPos || r < rightPos || l > leftHeight || r > rightHeight || (l === leftPos && r === rightPos)) {
			return;
		}
		segments.push({ virtualLength : Math.max(l - leftPos, r - rightPos), leftLength : l - leftPos, rightLength : r - rightPos });
		leftPos  = l;
		rightPos = r;
	};

	for (const point of longestIncreasingByNew(tops.map(({ point : top }) => top))) {
		const [ leftEnd, rightEnd ] = ends.get(point)!;
		advanceTo(...point);
		advanceTo(leftEnd, rightEnd);
	}
	advanceTo(leftHeight, rightHeight);

	return segments;
}

/** One minimap column, sliced along the shared scroll axis so that the same height means the same place on both sides. */
function minimapLines(changed: PageBlock[], segments: ScrollSegment[], side: Side, height: number): DiffLine[] {
	const lines: DiffLine[] = Array.from({ length : height > 0 ? MINIMAP_SLICES : 0 }, minimapContextLine);
	const type              = side === 'left' ? 'del' : 'add';

	for (const block of changed) {
		const first = Math.floor(sharedPosition(segments, side, block.top, true) / height * lines.length);
		const last  = Math.ceil(sharedPosition(segments, side, block.bottom, false) / height * lines.length);
		for (let i = Math.max(0, first); i < Math.min(lines.length, Math.max(last, first + 1)); i++) {
			lines[i].type = type;
		}
	}

	return lines;
}

/**
 * The shared position of a point on one page. Where the page waits for the other side to pass content it does not
 * have, one point covers a whole stretch: `after` picks the end of that stretch rather than its start.
 */
function sharedPosition(segments: ScrollSegment[], side: Side, position: number, after: boolean): number {
	let shared = 0;
	let passed = 0;
	for (const segment of segments) {
		const length = side === 'left' ? segment.leftLength : segment.rightLength;
		if (after ? position < passed + length : position <= passed + length) {
			return shared + (length > 0 ? (position - passed) / length * segment.virtualLength : 0);
		}
		shared += segment.virtualLength;
		passed += length;
	}
	return shared;
}

function minimapContextLine(): DiffLine {
	return { num : null, content : '', type : 'context' };
}

type Side      = 'left' | 'right';
type BlockPair = [PageBlock, PageBlock];

/** A run of text, a picture or a table row, positioned from the top of its page in pixels. */
export interface PageBlock {
	/** Equal for two blocks that look the same. */
	key: string;
	text: string;
	top: number;
	bottom: number;
}

export interface PageLayout {
	height: number;
	/** Height of the part of the page on screen. */
	viewport: number;
	blocks: PageBlock[];
}

export interface PageAlignment {
	segments: ScrollSegment[];
	/** Length of the shared scroll axis. */
	height: number;
	viewport: number;
	minimapLeft: DiffLine[];
	minimapRight: DiffLine[];
}
