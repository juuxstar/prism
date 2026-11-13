import { reactive } from 'vue';

/**
 * Which stack the pointer is over, shared by every column so hovering one member lights up the rest of its stack
 * wherever they sit on the board.
 */
export const stackHover = reactive({ key : '' });

/**
 * Group pull requests into GitHub stacks: a PR belongs to a stack when its base branch is another open PR's head
 * branch in the same repository. Only groups of two or more count. Members are listed in merge order — the PR
 * that targets a branch outside the stack first — and a stack that forks (two PRs on the same parent) lists each
 * branch after its parent, depth first.
 *
 * Search results carry no `head`/`base`; card data backfills them, so a PR is left out until it has both.
 */
export function findStacks(prs: any[]): Map<number, PrStack> {
	const byHead = new Map<string, any>();
	for (const pr of prs) {
		const key = headKey(pr);
		if (key) {
			byHead.set(key, pr);
		}
	}

	const children = new Map<number, any[]>();
	const parentOf = new Map<number, any>();
	for (const pr of prs) {
		const key    = baseKey(pr);
		const parent = key ? byHead.get(key) : undefined;
		if (!parent || parent === pr) {
			continue;
		}
		parentOf.set(pr.id, parent);
		children.set(parent.id, [ ...(children.get(parent.id) || []), pr ]);
	}

	const stacks = new Map<number, PrStack>();
	for (const pr of prs) {
		if (parentOf.has(pr.id) || !children.has(pr.id)) {
			continue;
		}
		const members: any[] = [];
		collect(pr, children, members, new Set());
		const stack: PrStack = { key : `${repoOf(pr)}:${pr.head.ref}`, name : pr.head.ref, members };
		for (const member of members) {
			stacks.set(member.id, stack);
		}
	}
	return stacks;
}

function collect(pr: any, children: Map<number, any[]>, out: any[], seen: Set<number>) {
	if (seen.has(pr.id)) {
		return;
	}
	seen.add(pr.id);
	out.push(pr);
	const kids = [ ...(children.get(pr.id) || []) ].sort((a, b) => a.number - b.number);
	for (const kid of kids) {
		collect(kid, children, out, seen);
	}
}

/** A fork's head branch lives in another repository, so it can never be the base of a PR here. */
function headKey(pr: any): string | null {
	const repo = repoOf(pr);
	return pr.head?.ref && pr.head.repo?.full_name === repo ? `${repo}:${pr.head.ref}` : null;
}

function baseKey(pr: any): string | null {
	const repo = repoOf(pr);
	return pr.base?.ref && repo ? `${repo}:${pr.base.ref}` : null;
}

function repoOf(pr: any): string {
	return (pr.repository_url?.match(/repos\/([^/]+\/[^/]+)/) || [])[1] || '';
}

export interface PrStack {
	/** Stable across reloads: the repository and the bottom PR's head branch. */
	key: string;
	/** The bottom PR's head branch, shown as the stack's name. */
	name: string;
	/** In merge order, bottom first. */
	members: any[];
}
