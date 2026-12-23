/**
 * Block-level diff of *rendered* markdown.
 *
 * The line diff cannot describe rendered output: one source line is not one rendered line, and a reflowed
 * paragraph reads as a change even though it renders identically. So the two sides are split into their
 * top-level markdown blocks, rendered, and then diffed on the rendered HTML — which makes "same" mean
 * "looks the same". A list is split further, into its bullets at every depth, so that editing one bullet
 * marks that bullet and not the whole list. A table stays one block, because its rows share column widths, but
 * an edited one is diffed again row by row. Blocks that pair up get the existing word-level highlighting applied to their prose.
 */

import { pairChangedLines }     from '@/lib/diff/lineMatcher';
import { diffSequences }        from '@/lib/diff/myers';
import type { CharRange }       from '@/lib/diff/wordDiff';
import { applyHighlightMarks, computeInlineHighlights } from '@/lib/diff/wordDiff';
import { sanitizeMarkdownHtml } from '@/lib/githubMarkdown';

import type { Token, Tokens } from 'marked';
import { marked }             from 'marked';

/** Tokens that carry source lines but render to nothing, so they anchor lines without becoming blocks. */
const INVISIBLE_TOKEN_TYPES = new Set([ 'space', 'def' ]);

/**
 * Above this share of changed characters, a candidate pair is two unrelated blocks that merely landed
 * next to each other in the edit script — a deleted paragraph and an added table. Highlighting those
 * against each other produces noise, so they are reported as a separate removal and addition instead.
 */
const MAX_PAIRED_CHANGE_RATIO = 0.7;

/** One rendered table row. Only matched against tables with no other table inside. */
const TABLE_ROW = /<tr>[\s\S]*?<\/tr>/g;

/** Elements that drop whitespace at their edges when laid out, unlike inline elements. */
const BLOCK_TAGS = '(?:p|div|h[1-6]|ul|ol|li|dl|dt|dd|table|thead|tbody|tr|th|td|blockquote|hr)';

const NAMED_ENTITY_CHARS: Record<string, string> = {
	'&amp;'  : '&',
	'&lt;'   : '<',
	'&gt;'   : '>',
	'&quot;' : '"',
	'&#39;'  : "'",
	'&nbsp;' : ' ',
};

/**
 * Splits markdown into its top-level blocks and, within lists, its bullets, each carrying its sanitized HTML and the source lines it
 * came from. `marked` guarantees the tokens' `raw` strings rejoin into the exact source, so counting
 * newlines across them places every block back on a source line.
 */
export function buildMarkdownBlocks(source: string): MarkdownBlock[] {
	const tokens                  = marked.lexer(source);
	const blocks: MarkdownBlock[] = [];
	let line                      = 1;

	for (const token of tokens) {
		const raw      = token.raw ?? '';
		const srcStart = line;
		// A token's raw absorbs the blank lines that follow it, which belong to no block — so the range
		// ends on the block's own last line, while the cursor still advances over everything consumed.
		const srcEnd = srcStart + countNewlines(raw.replace(/\n+$/, ''));
		line         = srcStart + countNewlines(raw);

		if (INVISIBLE_TOKEN_TYPES.has(token.type)) {
			continue;
		}
		if (token.type === 'list') {
			pushListBlocks(blocks, token as Tokens.List, srcStart, []);
			continue;
		}
		const html = renderTokens([ token ]);
		if (!html.trim()) {
			continue;
		}
		blocks.push({
			srcStart,
			srcEnd,
			html,
			text    : htmlPlainText(html),
			key     : blockKey(html),
			isTable : token.type === 'table' && html.split('<table').length === 2,
		});
	}

	return blocks;
}

/**
 * Pairs the two sides' blocks into the rows a rendered diff shows. Either side may be null — an absent
 * left source means every block is an addition, which is how an added file renders.
 */
export function diffMarkdownBlocks(leftSource: string | null, rightSource: string | null): MarkdownBlockPair[] {
	const left  = leftSource == null ? [] : buildMarkdownBlocks(leftSource);
	const right = rightSource == null ? [] : buildMarkdownBlocks(rightSource);
	return pairBlocks(left, right);
}

/** Aligns two sequences of blocks: unchanged ones by key, then the runs between them by likeness. */
function pairBlocks(left: MarkdownBlock[], right: MarkdownBlock[]): MarkdownBlockPair[] {
	const edits = diffSequences(left.map(block => block.key), right.map(block => block.key));

	const pairs: MarkdownBlockPair[] = [];
	let i = 0;

	while (i < edits.length) {
		if (edits[i].type === 'keep') {
			const l = left[edits[i].oldIdx!];
			const r = right[edits[i].newIdx!];
			pairs.push({ kind : listRestarted(l, r) ? 'changed' : 'same', left : l, right : r });
			i++;
			continue;
		}

		// One change run, collected regardless of whether the edit script emitted its deletions first.
		const removed: MarkdownBlock[] = [];
		const added: MarkdownBlock[]   = [];
		while (i < edits.length && edits[i].type !== 'keep') {
			const edit = edits[i++];
			if (edit.type === 'del') {
				removed.push(left[edit.oldIdx!]);
			}
			else {
				added.push(right[edit.newIdx!]);
			}
		}

		pairs.push(...pairChangeRun(removed, added));
	}

	return pairs;
}

/**
 * Lines up one change run. Blocks whose text is alike pair first, so a bullet inserted above an edited one
 * does not shift the edit onto the wrong neighbour. What is left between those pairs goes by position, which
 * covers blocks with little or no text to compare, such as an image whose source changed.
 */
function pairChangeRun(removed: MarkdownBlock[], added: MarkdownBlock[]): MarkdownBlockPair[] {
	const pairs: MarkdownBlockPair[] = [];
	const alike                      = pairChangedLines(removed.map(block => block.text), added.map(block => block.text));
	let r                            = 0;
	let a                            = 0;

	for (const [ rEnd, aEnd ] of [ ...alike, [ removed.length, added.length ] ]) {
		while (r < rEnd && a < aEnd) {
			pairs.push(...pairChangedBlocks(removed[r++], added[a++]));
		}
		while (r < rEnd) {
			pairs.push({ kind : 'removed', left : removed[r++], right : null });
		}
		while (a < aEnd) {
			pairs.push({ kind : 'added', left : null, right : added[a++] });
		}
		if (rEnd < removed.length && aEnd < added.length) {
			pairs.push(...pairChangedBlocks(removed[r++], added[a++]));
		}
	}

	return pairs;
}

/**
 * Appends one block per bullet of a list, descending into nested lists so that a parent bullet and its
 * children are compared separately. Text that follows a nested list inside a bullet is a block of its own.
 *
 * `ancestors` is the chain of bullets the list sits in.
 */
function pushListBlocks(blocks: MarkdownBlock[], list: Tokens.List, firstLine: number, ancestors: ListLevel[]): void {
	let itemLine = firstLine;

	list.items.forEach((item, index) => {
		const number           = list.ordered ? Number(list.start || 0) + index : null;
		const level: ListLevel = { number, markerDrawn : false };
		const path             = [ ...ancestors, level ];
		// Raw HTML can open an element around a nested list and close it after, so such a bullet stays whole.
		const splittable = !item.tokens.some(token => token.type === 'html');

		let line             = itemLine;
		let runStart         = line;
		let runEnd           = line;
		let content: Token[] = [];

		const flush = () => {
			if (!content.length) {
				return;
			}
			const block = buildListBlock(content, path, item.loose, runStart, runEnd);
			if (number != null && index === 0 && !level.markerDrawn) {
				block.listStart = number;
			}
			blocks.push(block);
			path.forEach(entry => {
				entry.markerDrawn = true;
			});
			content = [];
		};

		for (const token of item.tokens) {
			if (token.type === 'list' && splittable) {
				flush();
				pushListBlocks(blocks, token as Tokens.List, line, path);
			}
			else if (!INVISIBLE_TOKEN_TYPES.has(token.type)) {
				if (!content.length) {
					runStart = line;
				}
				content.push(token);
				runEnd = line + countNewlines(token.raw.replace(/\n+$/, ''));
			}
			line += countNewlines(token.raw);
		}
		flush();

		// A bullet with nothing in it still draws its marker.
		if (!level.markerDrawn) {
			blocks.push(buildListBlock([], path, item.loose, itemLine, itemLine));
		}
		itemLine += countNewlines(item.raw);
	});
}

/**
 * One bullet's own content, wrapped in the lists it is nested in so that it keeps its indentation and marker.
 * A level whose marker an earlier block already drew is wrapped without one.
 */
function buildListBlock(content: Token[], path: ListLevel[], loose: boolean, srcStart: number, srcEnd: number): MarkdownBlock {
	const inner = renderTokens(content).trim();
	const open  = path.map(({ number, markerDrawn }) =>
		(number == null ? '<ul>' : `<ol start="${number}">`) + (markerDrawn ? '<li class="pr-md-li-continued">' : '<li>')).join('');
	const close = path.map(level => `</li></${listTag(level)}>`).reverse().join('');
	const html  = open + inner + close;

	// The key leaves out what a neighbouring edit can change: the number of an ordered bullet, and the paragraph
	// that `marked` puts around every bullet's text once any two bullets have a blank line between them.
	const markers = path.map(level => (level.markerDrawn ? '-' : listTag(level))).join(' ');
	const key     = `${markers}|${blockKey(inner.replace(/^<p>([\s\S]*?)<\/p>\s*/, '$1'))}`;

	return { srcStart, srcEnd, html, text : htmlPlainText(html), key, listItem : loose ? 'loose' : 'tight' };
}

function listTag(level: ListLevel): string {
	return level.number == null ? 'ul' : 'ol';
}

/** Whether the same bullet opens an ordered list on both sides but the list now counts from another number. */
function listRestarted(left: MarkdownBlock, right: MarkdownBlock): boolean {
	return left.listStart != null && right.listStart != null && left.listStart !== right.listStart;
}

/**
 * Decides whether two blocks from the same change run are an edit of one another, and if so highlights
 * the words that moved. The word diff runs once and its result decides both questions.
 */
function pairChangedBlocks(left: MarkdownBlock, right: MarkdownBlock): MarkdownBlockPair[] {
	const { oldRanges, newRanges } = computeInlineHighlights(left.text, right.text);
	const total                    = left.text.length + right.text.length;
	const changed                  = rangesLength(oldRanges) + rangesLength(newRanges);

	if (total > 0 && changed / total > MAX_PAIRED_CHANGE_RATIO) {
		return [ { kind : 'removed', left, right : null }, { kind : 'added', left : null, right } ];
	}

	return [ left.isTable && right.isTable ? diffTables(left, right) : highlightPair(left, right, oldRanges, newRanges) ];
}

function highlightPair(left: MarkdownBlock, right: MarkdownBlock, oldRanges: CharRange[], newRanges: CharRange[]): MarkdownBlockPair {
	return {
		kind  : 'changed',
		left  : { ...left, html : applyHighlightMarks(left.html, left.text, oldRanges, 'wd-del') },
		right : { ...right, html : applyHighlightMarks(right.html, right.text, newRanges, 'wd-add') },
	};
}

/** Diffs two versions of a table row by row, marking the changed rows inside each side's table. */
function diffTables(left: MarkdownBlock, right: MarkdownBlock): MarkdownBlockPair {
	const [ leftHeader, ...leftBody ]   = tableRows(left);
	const [ rightHeader, ...rightBody ] = tableRows(right);

	// The headers always correspond, however little they have in common.
	const { oldRanges, newRanges }  = computeInlineHighlights(leftHeader.text, rightHeader.text);
	const header: MarkdownBlockPair = leftHeader.key === rightHeader.key
		? { kind : 'same', left : leftHeader, right : rightHeader }
		: highlightPair(leftHeader, rightHeader, oldRanges, newRanges);
	const rows = [ header, ...pairBlocks(leftBody, rightBody) ];

	return {
		kind  : 'changed',
		left  : { ...left, html : withMarkedRows(left.html, rows, 'left') },
		right : { ...right, html : withMarkedRows(right.html, rows, 'right') },
		rows,
	};
}

/** A table's rows as blocks, header first. In the source, the delimiter line sits between header and body. */
function tableRows(table: MarkdownBlock): MarkdownBlock[] {
	return (table.html.match(TABLE_ROW) ?? []).map((html, index) => {
		const line = table.srcStart + (index === 0 ? 0 : index + 1);
		return { srcStart : line, srcEnd : line, html, text : htmlPlainText(html), key : blockKey(html) };
	});
}

function withMarkedRows(tableHtml: string, rows: MarkdownBlockPair[], side: 'left' | 'right'): string {
	const markedRows = rows.flatMap(row => {
		const html = row[side]?.html;
		return html == null ? [] : [ row.kind === 'same' ? html : html.replace('<tr>', `<tr class="pr-md-tr-${row.kind}">`) ];
	});
	let next = 0;
	return tableHtml.replace(TABLE_ROW, () => markedRows[next++]);
}

/**
 * What "the same block" means to the diff: the HTML normalized the way a browser lays whitespace out, so
 * rewrapping a paragraph or stripping trailing spaces is not a change to the rendered document. Runs
 * collapse to one space, and whitespace against a block element's edges drops — but whitespace beside an
 * *inline* tag is kept, because `foo <em>bar</em>` and `foo<em>bar</em>` genuinely read differently.
 *
 * A block holding preformatted text is compared verbatim, since there whitespace is what the reader sees.
 */
function blockKey(html: string): string {
	if (html.includes('<pre')) {
		return html;
	}
	return html
		.replace(/\s+/g, ' ')
		.replace(new RegExp(`(<${BLOCK_TAGS}[^>]*>) `, 'g'), '$1')
		.replace(new RegExp(` (</${BLOCK_TAGS}>)`, 'g'), '$1')
		.trim();
}

/** Renders already-lexed blocks. Lexing has resolved reference-style links by this point. */
function renderTokens(tokens: Token[]): string {
	return sanitizeMarkdownHtml(marked.parser(tokens));
}

/**
 * The visible text of a block's HTML, positioned so that `applyHighlightMarks` can walk the same HTML and
 * land its marks on the right characters. That routine counts one entity as one text position, so each
 * entity here has to become exactly one character too.
 *
 * Note the text of a multi-element block (a table, a blockquote) runs together with no separator, because any
 * separator would be a character the HTML has no text position for. Words either side of an internal
 * element boundary therefore read as one token to the word diff.
 */
function htmlPlainText(html: string): string {
	const out: string[] = [];
	let i               = 0;

	while (i < html.length) {
		if (html[i] === '<') {
			const close = html.indexOf('>', i);
			if (close === -1) {
				break;
			}
			i = close + 1;
			continue;
		}

		if (html[i] === '&') {
			const semi = html.indexOf(';', i);
			if (semi !== -1 && semi - i < 10) {
				out.push(entityChar(html.slice(i, semi + 1)));
				i = semi + 1;
				continue;
			}
		}

		out.push(html[i]);
		i++;
	}

	return out.join('');
}

/** One entity as the single character it occupies; anything wider stands in as a placeholder. */
function entityChar(entity: string): string {
	const named = NAMED_ENTITY_CHARS[entity];
	if (named) {
		return named;
	}

	const numeric = /^&#(x[0-9a-f]+|\d+);$/i.exec(entity);
	if (!numeric) {
		return '�';
	}
	const hex     = numeric[1][0].toLowerCase() === 'x';
	const code    = parseInt(hex ? numeric[1].slice(1) : numeric[1], hex ? 16 : 10);
	const decoded = Number.isFinite(code) && code <= 0x10FFFF ? String.fromCodePoint(code) : '';
	return decoded.length === 1 ? decoded : '�';
}

function rangesLength(ranges: CharRange[]): number {
	return ranges.reduce((sum, range) => sum + (range.end - range.start), 0);
}

function countNewlines(text: string): number {
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '\n') {
			count++;
		}
	}
	return count;
}

export interface MarkdownBlock {
	/** First source line of the block, 1-based. */
	srcStart: number;
	/** Last source line of the block, 1-based and inclusive. */
	srcEnd: number;
	html: string;
	/** The block's visible text, aligned to `html` for word-level highlighting. */
	text: string;
	/** What the diff compares: two blocks with the same key look the same. */
	key: string;
	/** Set on a bullet: whether its list is spaced out as paragraphs or packed tight. */
	listItem?: 'loose' | 'tight';
	/** The number an ordered list counts from, on the bullet that opens it. */
	listStart?: number;
	/** Whether this is a table whose rows can be told apart, and so diffed one by one. */
	isTable?: boolean;
}

export interface MarkdownBlockPair {
	kind: 'same' | 'changed' | 'added' | 'removed';
	left: MarkdownBlock | null;
	right: MarkdownBlock | null;
	/** For an edited table, its rows in display order. The table is then marked by row and not as a whole. */
	rows?: MarkdownBlockPair[];
}

/** One list a bullet is nested in. */
interface ListLevel {
	/** The bullet's number at this level, or null in an unordered list. */
	number: number | null;
	/** Whether an earlier block already drew this level's marker. */
	markerDrawn: boolean;
}
