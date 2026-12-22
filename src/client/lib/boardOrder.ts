/** GitHub label behind the Waiting on Checks column, so everyone looking at the repository sees the same thing. */
export const READY_TO_MERGE_LABEL = 'ready to merge';

/** The board's saved arrangement with nothing moved by hand yet. */
export function emptyBoardOrder(): BoardOrder {
	return { toReview : [], reviewing : [], checks : [], drafts : [] };
}

/**
 * The column a pull request is listed in. The label decides Waiting on Checks. Reviewing holds only what was
 * dragged there, so being in its saved order is what puts a PR in it, and To Review takes everything else.
 */
export function boardColumnOf(pr: BoardPr, order: BoardOrder): BoardColumn {
	if (pr.draft) {
		return 'drafts';
	}
	if (hasReadyToMergeLabel(pr)) {
		return 'checks';
	}
	return order.reviewing.includes(pr.id) ? 'reviewing' : 'toReview';
}

export function hasReadyToMergeLabel(pr: BoardPr): boolean {
	return pr.labels?.some(label => label.name.toLowerCase() === READY_TO_MERGE_LABEL) ?? false;
}

/** Sort by the saved order. PRs it does not mention keep their given order, after the ones it does. */
export function sortByOrder<T extends { id: number }>(prs: T[], ids: number[]): T[] {
	const rank = new Map(ids.map((id, idx) => [ id, idx ]));
	return [ ...prs ].sort((a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length));
}

/**
 * The arrangement after moving `ids` together into `column`, ahead of `beforeId` or to the end without one.
 * `shownIds` is the column as displayed. PRs that were never placed by hand are written down in that order first,
 * so the move has fixed neighbours. Saved PRs that are not shown, hidden by the repository filter say, stay put.
 */
export function moveInOrder(order: BoardOrder, ids: number[], column: BoardColumn, shownIds: number[], beforeId: number | null): BoardOrder {
	const moved = new Set(ids);
	const next  = emptyBoardOrder();
	for (const key of Object.keys(next) as BoardColumn[]) {
		next[key] = order[key].filter(id => !moved.has(id));
	}
	const target = next[column];
	const saved  = new Set(target);
	target.push(...shownIds.filter(id => !saved.has(id) && !moved.has(id)));
	const at = beforeId === null ? -1 : target.indexOf(beforeId);
	target.splice(at === -1 ? target.length : at, 0, ...ids);
	return next;
}

export type BoardColumn = 'toReview' | 'reviewing' | 'checks' | 'drafts';

/** Pull request ids per column, top first. */
export type BoardOrder = Record<BoardColumn, number[]>;

interface BoardPr {
	id: number;
	draft?: boolean;
	labels?: { name: string }[];
}
