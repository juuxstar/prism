import assert                   from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import DOMPurify from 'dompurify';

import type { MarkdownBlockPair }                  from './markdownBlocks.js';
import { buildMarkdownBlocks, diffMarkdownBlocks } from './markdownBlocks.js';

before(() => {
	// DOMPurify needs a DOM, which node lacks. These sources hold nothing to sanitize.
	DOMPurify.sanitize = ((html: string) => html) as typeof DOMPurify.sanitize;
});

describe('diffMarkdownBlocks on lists', () => {
	it('marks only the bullet that changed, and only its changed words', () => {
		const pairs = diffMarkdownBlocks('- first bullet\n- the search box, the button\n- last bullet\n', '- first bullet\n- the search field, the button\n- last bullet\n');

		assert.deepEqual(summary(pairs), [ 'same 1/1', 'changed 2/2', 'same 3/3' ]);
		assert.equal(pairs[1].left!.html, '<ul><li>the search <mark class="wd-del">box,</mark> the button</li></ul>');
		assert.equal(pairs[1].right!.html, '<ul><li>the search <mark class="wd-add">field,</mark> the button</li></ul>');
	});

	it('separates a parent bullet from its nested bullets', () => {
		const old = '- parent one two\n  - child a\n  - child b has text\n- next\n';

		assert.deepEqual(summary(diffMarkdownBlocks(old, old.replace('b has', 'b had'))), [ 'same 1/1', 'same 2/2', 'changed 3/3', 'same 4/4' ]);
		assert.deepEqual(summary(diffMarkdownBlocks(old, old.replace('two', 'three'))), [ 'changed 1/1', 'same 2/2', 'same 3/3', 'same 4/4' ]);
	});

	it('shows added and removed bullets on one side only', () => {
		assert.deepEqual(summary(diffMarkdownBlocks('- a\n- c\n', '- a\n- b\n- c\n')), [ 'same 1/1', 'added -/2', 'same 2/3' ]);
		assert.deepEqual(summary(diffMarkdownBlocks('- a\n- b\n- c\n', '- a\n- c\n')), [ 'same 1/1', 'removed 2/-', 'same 3/2' ]);
	});

	it('pairs an edited bullet with its own edit when another is inserted above it', () => {
		const pairs = diffMarkdownBlocks('- a\n- the quick brown fox jumps\n', '- a\n- something else entirely\n- the quick red fox jumps\n');

		assert.deepEqual(summary(pairs), [ 'same 1/1', 'added -/2', 'changed 2/3' ]);
	});

	it('does not mark the bullets that an insertion renumbers', () => {
		const pairs = diffMarkdownBlocks('1. a\n2. b\n', '1. new\n2. a\n3. b\n');

		assert.deepEqual(summary(pairs), [ 'added -/1', 'same 1/2', 'same 2/3' ]);
		assert.equal(pairs[2].right!.html, '<ol start="3"><li>b</li></ol>');
	});

	it('marks the opening bullet when a list counts from another number', () => {
		assert.deepEqual(summary(diffMarkdownBlocks('1. a\n2. b\n', '5. a\n6. b\n')), [ 'changed 1/1', 'same 2/2' ]);
	});

	it('does not mark every bullet when a blank line spaces the list out', () => {
		assert.deepEqual(summary(diffMarkdownBlocks('- a\n- b\n', '- a\n\n- b\n')), [ 'same 1/1', 'same 2/3' ]);
	});

	it('marks a bullet whose level, list type or checkbox changed', () => {
		assert.deepEqual(summary(diffMarkdownBlocks('- a\n- b\n', '- a\n  - b\n')), [ 'same 1/1', 'changed 2/2' ]);
		assert.deepEqual(summary(diffMarkdownBlocks('- a\n', '1. a\n')), [ 'changed 1/1' ]);
		assert.deepEqual(summary(diffMarkdownBlocks('- [ ] a\n- [ ] b\n', '- [ ] a\n- [x] b\n')), [ 'same 1/1', 'changed 2/2' ]);
	});
});

describe('diffMarkdownBlocks on tables', () => {
	const old = 'intro\n\n| Name | Use |\n| --- | --- |\n| alpha | the first row |\n| beta | the second row |\n| gamma | the third row |\n';

	it('marks only the row that changed, and only its changed words', () => {
		const table = tablePair(old, old.replace('second row', 'middle row'));

		assert.deepEqual(summary(table.rows!), [ 'same 3/3', 'same 5/5', 'changed 6/6', 'same 7/7' ]);
		assert.equal(table.left!.html.match(/<tr class/g)?.length, 1);
		assert.match(table.right!.html, /<tr class="pr-md-tr-changed">\s*<td>beta<\/td>\s*<td>the <mark class="wd-add">middle<\/mark> row<\/td>/);
	});

	it('marks added and removed rows on one side only', () => {
		const added = tablePair(old, old.replace('| beta', '| new | something else entirely |\n| beta'));
		assert.deepEqual(summary(added.rows!), [ 'same 3/3', 'same 5/5', 'added -/6', 'same 6/7', 'same 7/8' ]);
		assert.doesNotMatch(added.left!.html, /<tr class/);
		assert.match(added.right!.html, /<tr class="pr-md-tr-added">\s*<td>new/);

		const removed = tablePair(old, old.replace('| beta | the second row |\n', ''));
		assert.deepEqual(summary(removed.rows!), [ 'same 3/3', 'same 5/5', 'removed 6/-', 'same 7/6' ]);
	});

	it('marks a renamed header without marking the body', () => {
		const table = tablePair(old, old.replace('| Name | Use |', '| Title | Purpose |'));

		assert.deepEqual(summary(table.rows!), [ 'changed 3/3', 'same 5/5', 'same 6/6', 'same 7/7' ]);
	});

	it('marks every row when a column is added', () => {
		const table = tablePair(old, old.replace(/\|$/gm, '| x |').replace('--- | x |', '--- | --- |'));

		assert.deepEqual(table.rows!.map(row => row.kind), [ 'changed', 'changed', 'changed', 'changed' ]);
	});

	function tablePair(left: string, right: string): MarkdownBlockPair {
		const pairs = diffMarkdownBlocks(left, right);
		assert.deepEqual(summary(pairs), [ 'same 1/1', 'changed 3/3' ]);
		return pairs[1];
	}
});

describe('buildMarkdownBlocks on lists', () => {
	it('places text after a nested list on its own line, without a second marker', () => {
		const blocks = buildMarkdownBlocks('intro\n\n3. x\n\n   para\n   - n\n\n   after\n4. y\n\nend\n');

		assert.deepEqual(blocks.map(block => [ block.srcStart, block.srcEnd ]), [ [ 1, 1 ], [ 3, 5 ], [ 6, 6 ], [ 8, 8 ], [ 9, 9 ], [ 11, 11 ] ]);
		assert.equal(blocks[2].html, '<ol start="3"><li class="pr-md-li-continued"><ul><li>n</li></ul></li></ol>');
		assert.equal(blocks[3].html, '<ol start="3"><li class="pr-md-li-continued"><p>after</p></li></ol>');
	});

	it('keeps the marker of an empty bullet and of one that opens with a nested list', () => {
		const blocks = buildMarkdownBlocks('- - foo\n  - bar\n-\n- baz\n');

		assert.deepEqual(blocks.map(block => block.html), [
			'<ul><li><ul><li>foo</li></ul></li></ul>',
			'<ul><li class="pr-md-li-continued"><ul><li>bar</li></ul></li></ul>',
			'<ul><li></li></ul>',
			'<ul><li>baz</li></ul>',
		]);
	});

	it('keeps a bullet whole when raw HTML may wrap its nested list', () => {
		const blocks = buildMarkdownBlocks('- <details>\n\n  - a\n\n  </details>\n- b\n');

		assert.deepEqual(blocks.map(block => [ block.srcStart, block.srcEnd ]), [ [ 1, 5 ], [ 6, 6 ] ]);
	});
});

/** Each pair as its kind and the source line it starts on, left then right. */
function summary(pairs: MarkdownBlockPair[]): string[] {
	return pairs.map(pair => `${pair.kind} ${pair.left?.srcStart ?? '-'}/${pair.right?.srcStart ?? '-'}`);
}
