import type { SequenceEdit } from '@/lib/diff/myers';
import { diffSequences }     from '@/lib/diff/myers';
import type { CommonBlock }  from '@/lib/diff/prDiffTypes';

/**
 * Pairs up the lines of two whole files: which lines are unchanged and correspond to each other, and which
 * changed lines are edits of one another.
 *
 * A plain shortest-edit-script falls apart once a file has many changes: it happily matches blank lines and
 * lone `});` across unrelated regions, and every such match drags the lines around it out of alignment. This
 * works the way patience diff does instead. Lines that occur exactly once in each file are reliable
 * landmarks, so the longest in-order run of them is anchored first; the stretches between two anchors are
 * then aligned on their own, recursively, the same way. Only a stretch with no unique line left falls back
 * to Myers, and by then it is small and boxed in on both ends by lines that are certain to correspond.
 */
export function alignLines(oldLines: string[], newLines: string[]): LineAlignment {
	const edits                    = matchLines(oldLines, newLines);
	const commonBlocks             = commonBlocksFromEdits(edits);
	const deleted                  = new Set<number>();
	const added                    = new Set<number>();
	const changedPairs: LinePair[] = [];

	let i = 0;
	while (i < edits.length) {
		if (edits[i].type === 'keep') {
			i++;
			continue;
		}
		const dels: number[] = [];
		const adds: number[] = [];
		while (i < edits.length && edits[i].type !== 'keep') {
			const edit = edits[i++];
			if (edit.type === 'del') {
				dels.push(edit.oldIdx!);
				deleted.add(edit.oldIdx! + 1);
			}
			else {
				adds.push(edit.newIdx!);
				added.add(edit.newIdx! + 1);
			}
		}
		for (const [ oldIdx, newIdx ] of pairChangedLines(dels.map(d => oldLines[d]), adds.map(a => newLines[a]))) {
			changedPairs.push({ oldLine : dels[oldIdx] + 1, newLine : adds[newIdx] + 1 });
		}
	}

	return { edits, commonBlocks, deleted, added, changedPairs };
}

/** The edit script between two files, built by anchoring on lines unique to both (see `alignLines`). */
export function matchLines(oldLines: string[], newLines: string[]): SequenceEdit[] {
	const oldToNew = new Int32Array(oldLines.length).fill(-1);
	const pending  = [ { aLo : 0, aHi : oldLines.length, bLo : 0, bHi : newLines.length } ];

	// An explicit stack rather than recursion: a long file with one anchor every few lines would otherwise
	// recurse thousands deep.
	while (pending.length) {
		let { aLo, aHi, bLo, bHi } = pending.pop()!;

		while (aLo < aHi && bLo < bHi && oldLines[aLo] === newLines[bLo]) {
			oldToNew[aLo++] = bLo++;
		}
		while (aLo < aHi && bLo < bHi && oldLines[aHi - 1] === newLines[bHi - 1]) {
			oldToNew[--aHi] = --bHi;
		}
		if (aLo === aHi || bLo === bHi) {
			continue;
		}

		let anchors = uniqueAnchors(oldLines, newLines, aLo, aHi, bLo, bHi, true);
		if (!anchors.length) {
			anchors = uniqueAnchors(oldLines, newLines, aLo, aHi, bLo, bHi, false);
		}

		if (anchors.length) {
			let prevA = aLo;
			let prevB = bLo;
			for (const [ a, b ] of anchors) {
				oldToNew[a] = b;
				pending.push({ aLo : prevA, aHi : a, bLo : prevB, bHi : b });
				prevA = a + 1;
				prevB = b + 1;
			}
			pending.push({ aLo : prevA, aHi, bLo : prevB, bHi });
			continue;
		}

		for (const [ a, b ] of myersMatches(oldLines, newLines, aLo, aHi, bLo, bHi)) {
			oldToNew[a] = b;
		}
	}

	return editsFromMatches(oldToNew, newLines.length);
}

/**
 * Within one run of changed lines, which deleted line became which added line: an order-preserving pairing
 * that maximises how alike the paired lines are, leaving a line unpaired when nothing on the other side
 * resembles it. Returns index pairs into the two arrays.
 */
export function pairChangedLines(dels: string[], adds: string[]): [number, number][] {
	const n = dels.length;
	const m = adds.length;
	if (!n || !m) {
		return [];
	}
	// Past this size the similarity table costs more than it is worth; fall back to pairing by position.
	if (n * m > MAX_PAIRING_CELLS) {
		return Array.from({ length : Math.min(n, m) }, (_unused, k) => [ k, k ] as [number, number]);
	}

	const delTokens = dels.map(similarityTokens);
	const addTokens = adds.map(similarityTokens);
	const width     = m + 1;
	const score     = new Float64Array((n + 1) * width);
	const sims      = new Float64Array(n * m);

	for (let i = 1; i <= n; i++) {
		for (let j = 1; j <= m; j++) {
			const sim                 = similarity(delTokens[i - 1], addTokens[j - 1]);
			sims[(i - 1) * m + j - 1] = sim;
			const diagonal            = sim >= MIN_PAIR_SIMILARITY ? score[(i - 1) * width + j - 1] + sim : -1;
			score[i * width + j]      = Math.max(score[(i - 1) * width + j], score[i * width + j - 1], diagonal);
		}
	}

	const pairs: [number, number][] = [];
	let i = n;
	let j = m;
	while (i > 0 && j > 0) {
		const here = score[i * width + j];
		const sim  = sims[(i - 1) * m + j - 1];
		if (sim >= MIN_PAIR_SIMILARITY && here === score[(i - 1) * width + j - 1] + sim) {
			pairs.push([ i - 1, j - 1 ]);
			i--;
			j--;
		}
		else if (here === score[(i - 1) * width + j]) {
			i--;
		}
		else {
			j--;
		}
	}

	return pairs.reverse();
}

/** Runs of consecutive unchanged lines, as 1-based inclusive ranges on each side. */
export function commonBlocksFromEdits(edits: SequenceEdit[]): CommonBlock[] {
	const blocks: CommonBlock[]  = [];
	let open: CommonBlock | null = null;

	for (const edit of edits) {
		if (edit.type !== 'keep') {
			open = null;
			continue;
		}
		const left  = edit.oldIdx! + 1;
		const right = edit.newIdx! + 1;
		if (open && open.leftEnd === left - 1 && open.rightEnd === right - 1) {
			open.leftEnd  = left;
			open.rightEnd = right;
		}
		else {
			open = { leftStart : left, leftEnd : left, rightStart : right, rightEnd : right };
			blocks.push(open);
		}
	}

	return blocks;
}

/** Below this similarity two changed lines are treated as unrelated rather than as edits of each other. */
const MIN_PAIR_SIMILARITY = 0.5;

/** Largest deleted × added run that is paired by similarity rather than by position. */
const MAX_PAIRING_CELLS = 250_000;

/** Myers' memory grows with edit distance × length; this caps one fallback at a few tens of megabytes. */
const MYERS_MEMORY_CELLS = 8_000_000;

/**
 * The longest in-order chain of lines that occur exactly once in each range — patience diff's anchors.
 * With `strongOnly`, lines with too little text to identify anything (blank lines, lone braces) are not
 * trusted even when unique, since inside a narrow range a stray `});` is unique by accident.
 */
function uniqueAnchors(oldLines: string[], newLines: string[], aLo: number, aHi: number, bLo: number, bHi: number, strongOnly: boolean): [number, number][] {
	const counts = new Map<string, { a: number; aIdx: number; b: number; bIdx: number }>();

	for (let a = aLo; a < aHi; a++) {
		const line = oldLines[a];
		if (strongOnly && !isStrongLine(line)) {
			continue;
		}
		const entry = counts.get(line);
		if (entry) {
			entry.a++;
		}
		else {
			counts.set(line, { a : 1, aIdx : a, b : 0, bIdx : -1 });
		}
	}
	for (let b = bLo; b < bHi; b++) {
		const entry = counts.get(newLines[b]);
		if (entry) {
			entry.b++;
			entry.bIdx = b;
		}
	}

	const candidates: [number, number][] = [];
	for (const entry of counts.values()) {
		if (entry.a === 1 && entry.b === 1) {
			candidates.push([ entry.aIdx, entry.bIdx ]);
		}
	}
	candidates.sort((x, y) => x[0] - y[0]);

	return longestIncreasingByNew(candidates);
}

/** Patience sorting: the longest subsequence of pairs (already ordered by old index) increasing in new index. */
export function longestIncreasingByNew(pairs: [number, number][]): [number, number][] {
	if (pairs.length <= 1) {
		return pairs;
	}
	const tails: number[] = [];
	const prev            = new Int32Array(pairs.length).fill(-1);

	for (let k = 0; k < pairs.length; k++) {
		const b = pairs[k][1];
		let lo  = 0;
		let hi  = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (pairs[tails[mid]][1] < b) {
				lo = mid + 1;
			}
			else {
				hi = mid;
			}
		}
		prev[k]   = lo > 0 ? tails[lo - 1] : -1;
		tails[lo] = k;
	}

	const chain: [number, number][] = [];
	for (let k = tails[tails.length - 1]; k >= 0; k = prev[k]) {
		chain.push(pairs[k]);
	}
	return chain.reverse();
}

/** The keeps Myers finds in a range with no unique line, or none if the range is too far apart to afford. */
function myersMatches(oldLines: string[], newLines: string[], aLo: number, aHi: number, bLo: number, bHi: number): [number, number][] {
	const length = aHi - aLo + bHi - bLo;
	const budget = Math.min(length, Math.floor(MYERS_MEMORY_CELLS / (2 * length + 1)));
	const edits  = diffSequences(oldLines.slice(aLo, aHi), newLines.slice(bLo, bHi), budget);
	return !edits ? [] : edits.filter(edit => edit.type === 'keep').map(edit => [ aLo + edit.oldIdx!, bLo + edit.newIdx! ]);
}

function editsFromMatches(oldToNew: Int32Array, newLength: number): SequenceEdit[] {
	const edits: SequenceEdit[] = [];
	let b                       = 0;

	for (let a = 0; a < oldToNew.length; a++) {
		const match = oldToNew[a];
		if (match < 0) {
			edits.push({ type : 'del', oldIdx : a });
			continue;
		}
		while (b < match) {
			edits.push({ type : 'add', newIdx : b++ });
		}
		edits.push({ type : 'keep', oldIdx : a, newIdx : b++ });
	}
	while (b < newLength) {
		edits.push({ type : 'add', newIdx : b++ });
	}

	return groupChangeRuns(edits);
}

/** Puts each run's deletions ahead of its additions, the shape every consumer of a change run expects. */
function groupChangeRuns(edits: SequenceEdit[]): SequenceEdit[] {
	const out: SequenceEdit[] = [];
	let dels: SequenceEdit[]  = [];
	let adds: SequenceEdit[]  = [];
	const flush               = () => {
		out.push(...dels, ...adds);
		dels = [];
		adds = [];
	};
	for (const edit of edits) {
		if (edit.type === 'keep') {
			flush();
			out.push(edit);
		}
		else if (edit.type === 'del') {
			dels.push(edit);
		}
		else {
			adds.push(edit);
		}
	}
	flush();
	return out;
}

/** Whether a line carries enough text to be a trustworthy landmark: at least three word characters. */
function isStrongLine(line: string): boolean {
	let wordChars = 0;
	for (let k = 0; k < line.length && wordChars < 3; k++) {
		const c = line.charCodeAt(k);
		if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) {
			wordChars++;
		}
	}
	return wordChars >= 3;
}

function similarityTokens(line: string): Map<string, number> {
	const tokens = new Map<string, number>();
	for (const token of line.match(/\w+|[^\s\w]/g) ?? []) {
		tokens.set(token, (tokens.get(token) ?? 0) + 1);
	}
	return tokens;
}

/** Dice coefficient over the two lines' token multisets. */
function similarity(a: Map<string, number>, b: Map<string, number>): number {
	let sizeA = 0;
	let sizeB = 0;
	let both  = 0;
	for (const count of a.values()) {
		sizeA += count;
	}
	for (const [ token, count ] of b) {
		sizeB += count;
		both  += Math.min(count, a.get(token) ?? 0);
	}
	return sizeA + sizeB === 0 ? 0 : (2 * both) / (sizeA + sizeB);
}

export interface LineAlignment {
	edits: SequenceEdit[];
	/** Runs of unchanged lines that correspond, which the connector column draws and the panes scroll by. */
	commonBlocks: CommonBlock[];
	/** 1-based line numbers changed on each side. */
	deleted: Set<number>;
	added: Set<number>;
	/** Changed lines judged to be edits of each other, for the word-level highlight. 1-based. */
	changedPairs: LinePair[];
}

export interface LinePair {
	oldLine: number;
	newLine: number;
}
