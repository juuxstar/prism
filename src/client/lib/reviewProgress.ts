/** Files marked viewed on GitHub. One whose mark was dismissed by a later push no longer counts. */
export function countViewed(viewedStates: Iterable<string>): number {
	return [ ...viewedStates ].filter(state => state === 'VIEWED').length;
}

/** Share of a pull request's files marked viewed, as the whole percentage the board and the PR page both show. */
export function reviewPct(viewed: number, total: number): number {
	return !total ? 0 : Math.min(100, Math.round((viewed / total) * 100));
}

export interface ReviewProgress {
	viewed: number;
	total: number;
}
