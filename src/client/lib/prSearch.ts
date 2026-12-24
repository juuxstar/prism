/** Board hits past this only push the ones being typed towards out of sight; another digit narrows them. */
const MAX_PARTIAL_MATCHES = 8;

/** The PR number typed, with or without its `#`, or null when it is not one. Nine digits keep it inside GraphQL's Int. */
export function parsePrNumber(text: string): number | null {
	const match = text.trim().match(/^#?\s*([1-9]\d{0,8})$/);
	return match ? Number(match[1]) : null;
}

/** The board's PRs whose number starts with `number`, for a repository or, given none, for all of them. */
export function findOnBoard(prs: any[], number: number, repo = ''): PrSearchResult[] {
	return prs
		.filter(pr => String(pr.number).startsWith(String(number)))
		.map(toSearchResult)
		.filter(result => result.owner && (!repo || `${result.owner}/${result.repo}` === repo));
}

/**
 * One list from what the board holds and what GitHub answered. GitHub's copy of a PR replaces the board's, which may
 * predate its merge. The number itself comes first, open PRs ahead of finished ones, then the longer numbers.
 */
export function mergeResults(board: PrSearchResult[], found: PrSearchResult[], number: number): PrSearchResult[] {
	const byKey  = new Map([ ...board, ...found ].map(result => [ resultKey(result), result ]));
	const all    = [ ...byKey.values() ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	const exact  = all.filter(result => result.number === number);
	const isOpen = (result: PrSearchResult) => result.state === 'Open' || result.state === 'Draft';
	return [
		...exact.filter(isOpen),
		...exact.filter(result => !isOpen(result)),
		...all.filter(result => result.number !== number).sort((a, b) => a.number - b.number).slice(0, MAX_PARTIAL_MATCHES),
	];
}

export function resultKey(result: PrSearchResult): string {
	return `${result.owner}/${result.repo}#${result.number}`.toLowerCase();
}

function toSearchResult(pr: any): PrSearchResult {
	const match = pr.repository_url?.match(/repos\/([^/]+)\/([^/]+)/);
	return {
		owner     : match?.[1] ?? '',
		repo      : match?.[2] ?? '',
		number    : pr.number,
		title     : pr.title ?? '',
		state     : pr.draft ? 'Draft' : 'Open',
		updatedAt : pr.updated_at ?? '',
	};
}

export interface PrSearchResult {
	owner: string;
	repo: string;
	number: number;
	title: string;
	state: 'Open' | 'Draft' | 'Merged' | 'Closed';
	/** ISO timestamp, so it sorts as text. */
	updatedAt: string;
}
