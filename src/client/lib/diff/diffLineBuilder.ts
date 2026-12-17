import type { PRFile }                   from '@/lib/api/githubClient';
import type { LineAlignment }            from '@/lib/diff/lineMatcher';
import { parseChangedLines, parseHunks } from '@/lib/diff/patchDiff';
import type { DiffLine }                 from '@/lib/diff/prDiffTypes';
import { annotateLinePair }              from '@/lib/diff/wordDiff';
import { highlightLines }                from '@/lib/theme/highlight';

export function buildFullFileLines(content: string, changedLines: Set<number>, changeType: 'add' | 'del', allChanged: boolean, filename?: string): DiffLine[] {
	const rawLines  = content.split('\n');
	const htmlLines = filename ? highlightLines(content, filename) : null;
	return rawLines.map((line, i) => ({
		num     : i + 1,
		content : line,
		html    : htmlLines?.[i],
		type    : allChanged || changedLines.has(i + 1) ? changeType : 'context',
	}));
}

export function applyWordDiffToFullContent(left: DiffLine[], right: DiffLine[], patch: string | undefined) {
	if (!patch) {
		return;
	}
	const hunks     = parseHunks(patch);
	const leftByNum = new Map<number, DiffLine>();
	for (const l of left) {
		if (l.num != null) {
			leftByNum.set(l.num, l);
		}
	}
	const rightByNum = new Map<number, DiffLine>();
	for (const r of right) {
		if (r.num != null) {
			rightByNum.set(r.num, r);
		}
	}

	for (const hunk of hunks) {
		let oldLine = hunk.oldStart;
		let newLine = hunk.newStart;
		let i       = 0;
		while (i < hunk.lines.length) {
			const dels: number[] = [];
			while (i < hunk.lines.length && hunk.lines[i].type === 'del') {
				dels.push(oldLine++);
				i++;
			}
			const adds: number[] = [];
			while (i < hunk.lines.length && hunk.lines[i].type === 'add') {
				adds.push(newLine++);
				i++;
			}
			const pairCount = Math.min(dels.length, adds.length);
			for (let p = 0; p < pairCount; p++) {
				const delLine = leftByNum.get(dels[p]);
				const addLine = rightByNum.get(adds[p]);
				if (delLine && addLine) {
					annotateLinePair(delLine, addLine);
				}
			}
			if (i < hunk.lines.length && hunk.lines[i].type === 'context') {
				oldLine++;
				newLine++;
				i++;
			}
		}
	}
}

export function applyWordDiffToPatchLines(left: DiffLine[], right: DiffLine[]) {
	let li = 0;
	let ri = 0;
	while (li < left.length && ri < right.length) {
		const dels: DiffLine[] = [];
		while (li < left.length && left[li].type === 'del') {
			dels.push(left[li++]);
		}
		const adds: DiffLine[] = [];
		while (ri < right.length && right[ri].type === 'add') {
			adds.push(right[ri++]);
		}

		const pairCount = Math.min(dels.length, adds.length);
		for (let p = 0; p < pairCount; p++) {
			annotateLinePair(dels[p], adds[p]);
		}

		while (li < left.length && left[li].type !== 'del') {
			li++;
		}
		while (ri < right.length && right[ri].type !== 'add') {
			ri++;
		}
	}
}

export function parsePatch(patch: string | undefined, file: PRFile | null): { left: DiffLine[]; right: DiffLine[] } {
	const left: DiffLine[]  = [];
	const right: DiffLine[] = [];
	if (!patch) {
		return { left, right };
	}

	let oldLine = 0;
	let newLine = 0;

	for (const raw of patch.split('\n')) {
		if (raw.startsWith('@@')) {
			const m = raw.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
			if (m) {
				oldLine = parseInt(m[1], 10);
				newLine = parseInt(m[2], 10);
			}
			left.push({ num : null, content : raw, type : 'hunk' });
			right.push({ num : null, content : raw, type : 'hunk' });
		}
		else if (raw.startsWith('-')) {
			left.push({ num : oldLine++, content : raw.slice(1), type : 'del' });
		}
		else if (raw.startsWith('+')) {
			right.push({ num : newLine++, content : raw.slice(1), type : 'add' });
		}
		else {
			const content = raw.startsWith(' ') ? raw.slice(1) : raw;
			left.push({ num : oldLine++, content, type : 'context' });
			right.push({ num : newLine++, content, type : 'context' });
		}
	}

	if (file) {
		const leftCode = left
			.filter(l => l.type !== 'hunk')
			.map(l => l.content)
			.join('\n');
		const rightCode = right
			.filter(l => l.type !== 'hunk')
			.map(l => l.content)
			.join('\n');
		const leftFn    = file.previous_filename || file.filename;
		const leftHtml  = highlightLines(leftCode, leftFn);
		const rightHtml = highlightLines(rightCode, file.filename);
		if (leftHtml) {
			let hi = 0;
			for (const l of left) {
				if (l.type !== 'hunk') {
					l.html = leftHtml[hi++];
				}
			}
		}
		if (rightHtml) {
			let hi = 0;
			for (const l of right) {
				if (l.type !== 'hunk') {
					l.html = rightHtml[hi++];
				}
			}
		}
	}

	applyWordDiffToPatchLines(left, right);

	return { left, right };
}

/**
 * The two panes of the full-file split view. With an `alignment` of the two contents (see `alignLines`),
 * what is marked changed and which changed lines get a word-level highlight come from it, so they always
 * agree with the connector column and the scroll sync; without one they come from the patch.
 */
export function buildSplitLinesForFile(file: PRFile, baseContent: string | null, headContent: string | null, alignment: LineAlignment | null = null): { left: DiffLine[]; right: DiffLine[] } {
	const isAddedOrRemoved = file.status === 'added' || file.status === 'removed';
	const changed          = alignment ? { deleted : alignment.deleted, added : alignment.added } : parseChangedLines(file.patch);

	let left: DiffLine[] = [];
	if (baseContent !== null) {
		const fn = file.previous_filename || file.filename;
		left     = file.status === 'removed'
			? buildFullFileLines(baseContent, new Set(), 'del', true, fn)
			: buildFullFileLines(baseContent, changed.deleted, 'del', false, fn);
	}

	let right: DiffLine[] = [];
	if (headContent !== null) {
		right = file.status === 'added'
			? buildFullFileLines(headContent, new Set(), 'add', true, file.filename)
			: buildFullFileLines(headContent, changed.added, 'add', false, file.filename);
	}

	if (!isAddedOrRemoved && left.length && right.length) {
		if (alignment) {
			applyWordDiffToAlignedPairs(left, right, alignment);
		}
		else {
			applyWordDiffToFullContent(left, right, file.patch);
		}
	}

	return { left, right };
}

/** Word-level highlights for the changed lines the alignment paired up, on panes indexed by line number. */
export function applyWordDiffToAlignedPairs(left: DiffLine[], right: DiffLine[], alignment: LineAlignment) {
	for (const { oldLine, newLine } of alignment.changedPairs) {
		const delLine = left[oldLine - 1];
		const addLine = right[newLine - 1];
		if (delLine?.type === 'del' && addLine?.type === 'add') {
			annotateLinePair(delLine, addLine);
		}
	}
}
