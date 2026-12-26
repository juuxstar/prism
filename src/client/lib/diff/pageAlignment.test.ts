import assert           from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseFrameMessage, withFrameBridge } from './htmlFrame.js';
import type { PageLayout }                    from './pageAlignment.js';
import { alignPages, maxScroll, pageScrollTops, scrollTopForPage } from './pageAlignment.js';

const VIEWPORT = 500;

describe('alignPages', () => {
	const paragraphs = Array.from({ length : 60 }, (_unused, i) => `paragraph number ${i}`);
	const additions  = Array.from({ length : 30 }, (_unused, i) => `inserted ${i}`);
	const inserted   = [ ...paragraphs.slice(0, 20), ...additions, ...paragraphs.slice(20) ];

	it('starts and ends both pages together', () => {
		const left      = page(paragraphs);
		const right     = page(inserted);
		const alignment = alignPages(left, right);
		assert.deepEqual(pageScrollTops(alignment, 0), { left : 0, right : 0 });
		assert.deepEqual(pageScrollTops(alignment, maxScroll(alignment)), {
			left  : left.height - VIEWPORT,
			right : right.height - VIEWPORT,
		});
	});

	it('keeps matching blocks level past content only one page has', () => {
		const alignment = alignPages(page(paragraphs), page(inserted));
		const tops      = pageScrollTops(alignment, maxScroll(alignment) * 0.9);
		assert.ok(Math.abs(tops.right - tops.left - 30 * 100) < 0.001);
	});

	it('holds one page while the other passes the content only it has', () => {
		const alignment = alignPages(page(paragraphs), page(inserted));
		const before    = pageScrollTops(alignment, 2400);
		const after     = pageScrollTops(alignment, 3400);
		assert.ok(after.right - before.right > 900);
		assert.ok(Math.abs(after.left - before.left) < 100);
	});

	it('finds the shared position from where one page was scrolled to', () => {
		const alignment = alignPages(page(paragraphs), page(inserted));
		for (const side of [ 'left', 'right' ] as const) {
			const top = pageScrollTops(alignment, 6000)[side];
			assert.ok(Math.abs(scrollTopForPage(alignment, side, top) - 6000) < 0.01);
		}
	});

	it('marks an edited block on both sides, level with each other', () => {
		const edited    = paragraphs.map((text, i) => (i === 30 ? 'paragraph number thirty' : text));
		const alignment = alignPages(page(paragraphs), page(edited));
		assert.deepEqual(marked(alignment.minimapLeft), marked(alignment.minimapRight));
		assert.deepEqual(marked(alignment.minimapLeft), [ 250, 251, 252, 253, 254, 255, 256, 257, 258 ]);
		assert.ok(alignment.minimapLeft.every(line => line.type !== 'add'));
	});

	it('marks inserted blocks on the right only', () => {
		const alignment = alignPages(page(paragraphs), page(inserted));
		assert.equal(marked(alignment.minimapLeft).length, 0);
		assert.equal(marked(alignment.minimapRight)[0], Math.floor(2000 / 9000 * 500));
	});

	it('marks a small change on a very long page', () => {
		const long      = Array.from({ length : 5000 }, (_unused, i) => `row ${i}`);
		const alignment = alignPages(page(long), page(long.map((text, i) => (i === 2500 ? 'something else' : text))));
		assert.ok(marked(alignment.minimapRight).length >= 1);
	});

	it('marks nothing for identical or empty pages', () => {
		assert.equal(marked(alignPages(page(paragraphs), page(paragraphs)).minimapLeft).length, 0);
		assert.deepEqual(pageScrollTops(alignPages(page([]), page([])), 10), { left : 0, right : 0 });
	});

	it('stays in order when a sidebar comes before the content it stands beside', () => {
		const sidebar     = page([ 'nav one', 'nav two', 'nav three' ]).blocks;
		const left        = page(paragraphs);
		const right       = page(inserted);
		const leftBlocks  = [ ...sidebar, ...left.blocks ];
		const rightBlocks = [ ...sidebar, ...right.blocks ];
		const alignment   = alignPages({ ...left, blocks : leftBlocks }, { ...right, blocks : rightBlocks });
		const total       = alignment.segments.reduce((sum, { leftLength, rightLength }) => [ sum[0] + leftLength, sum[1] + rightLength ], [ 0, 0 ]);
		assert.ok(alignment.segments.every(segment => segment.leftLength >= 0 && segment.rightLength >= 0));
		assert.deepEqual(total, [ left.height, right.height ]);
	});
});

describe('withFrameBridge', () => {
	it('keeps the doctype first, so the page stays out of quirks mode', () => {
		assert.equal(withFrameBridge('<!-- a --><!DOCTYPE html><html></html>', 'x', '1'), '<!-- a --><!DOCTYPE html><script data-token="1">x</script><html></html>');
	});

	it('goes first in a page without a doctype', () => {
		assert.equal(withFrameBridge('<p>hi</p>', 'x', '1'), '<script data-token="1">x</script><p>hi</p>');
	});
});

describe('parseFrameMessage', () => {
	it('rejects the token of another page and malformed numbers', () => {
		assert.equal(parseFrameMessage({ prismFrame : '1', type : 'wheel', delta : 5 }, '2'), null);
		assert.equal(parseFrameMessage({ prismFrame : '1', type : 'wheel', delta : NaN }, '1'), null);
		assert.equal(parseFrameMessage(null, '1'), null);
	});

	it('drops malformed blocks from a layout', () => {
		const good    = { key : 'a', text : 'a', top : 0, bottom : 1 };
		const message = parseFrameMessage({
			prismFrame : '1',
			type       : 'layout',
			height     : 10,
			viewport   : 5,
			blocks     : [ good, { key : 'b' }, null ],
		}, '1');
		assert.deepEqual(message, { type : 'layout', layout : { height : 10, viewport : 5, blocks : [ good ] } });
	});
});

/** A page of 100px blocks stacked without gaps. */
function page(texts: string[]): PageLayout {
	return {
		height   : texts.length * 100,
		viewport : VIEWPORT,
		blocks   : texts.map((text, i) => ({ key : text, text, top : i * 100, bottom : (i + 1) * 100 })),
	};
}

function marked(lines: { type: string }[]): number[] {
	return lines.flatMap((line, i) => (line.type === 'context' ? [] : [ i ]));
}
