import { getStoredToken } from '@/lib/api/auth';

import { reactive } from 'vue';

/** How often the page re-reads the server's armed pull requests; the server itself looks at GitHub on its own clock. */
const POLL_MS = 15_000;

/**
 * Auto-merge as the page sees it: what the server is watching, read back on a timer so every view (the PR page,
 * the Dashboard, the outcome notice) shows the same state. Every read also hands the server the GitHub token,
 * which is what lets it keep merging after it restarts.
 */
export const autoMergeState = reactive<{ paused: boolean; entries: AutoMergeEntry[] }>({ paused : false, entries : [] });

let timer: ReturnType<typeof setInterval> | null = null;

export function startAutoMergePolling(): void {
	if (timer) {
		return;
	}
	void refreshAutoMerge();
	timer = setInterval(() => {
		if (document.visibilityState === 'visible') {
			void refreshAutoMerge();
		}
	}, POLL_MS);
}

export function stopAutoMergePolling(): void {
	if (timer) {
		clearInterval(timer);
		timer = null;
	}
}

export async function refreshAutoMerge(): Promise<void> {
	try {
		applyStatus(await requestJson('GET', '/api/auto-merge'));
	}
	catch {
		// The next tick tries again; the last state read stays on screen meanwhile.
	}
}

export function autoMergeEntryFor(owner: string, repo: string, number: number): AutoMergeEntry | null {
	const key = `${owner}/${repo}`.toLowerCase();
	return autoMergeState.entries.find(entry => entry.repo === key && entry.number === number) || null;
}

/** True while the server is still going to merge it: armed and waiting, or mid-merge. */
export function isAutoMergeActive(entry: AutoMergeEntry | null): boolean {
	return entry?.state === 'waiting' || entry?.state === 'merging';
}

/** With `skipReview`, it merges once the checks pass without waiting for a review the branch rules require. */
export async function armAutoMerge(owner: string, repo: string, number: number, skipReview = false): Promise<void> {
	await requestJson('POST', '/api/auto-merge/arm', { repo : `${owner}/${repo}`, number, skipReview });
	await refreshAutoMerge();
}

/** What the server would wait for before merging this PR right now, with and without waiting for a required review. */
export async function previewAutoMerge(owner: string, repo: string, number: number): Promise<AutoMergePreview> {
	const result = await requestJson('POST', '/api/auto-merge/preview', { repo : `${owner}/${repo}`, number });
	return {
		blocker               : typeof result?.blocker === 'string' ? result.blocker : null,
		blockerSkippingReview : typeof result?.blockerSkippingReview === 'string' ? result.blockerSkippingReview : null,
		reviewRequired        : Boolean(result?.reviewRequired),
	};
}

/** Turns auto-merge off for a PR still waiting, or clears a finished one once its outcome has been seen. */
export async function removeAutoMerge(repoFullName: string, number: number): Promise<void> {
	applyStatus(await requestJson('POST', '/api/auto-merge/remove', { repo : repoFullName, number }));
}

function applyStatus(status: { paused?: boolean; entries?: AutoMergeEntry[] }): void {
	autoMergeState.paused  = Boolean(status?.paused);
	autoMergeState.entries = Array.isArray(status?.entries) ? status.entries : [];
}

async function requestJson(method: 'GET' | 'POST', url: string, body?: unknown): Promise<any> {
	const headers = new Headers({ 'Content-Type' : 'application/json' });
	const token   = getStoredToken();
	if (token) {
		headers.set('Authorization', `Bearer ${token}`);
	}
	const response = await fetch(url, { method, headers, body : body === undefined ? undefined : JSON.stringify(body) });
	const json     = await response.json().catch(() => ({}) as any);
	if (!response.ok) {
		throw new Error(typeof json.error === 'string' ? json.error : `Auto-merge request failed: ${response.status}`);
	}
	return json;
}

export interface AutoMergeEntry {
	/** Owner/name, lower case. */
	repo: string;
	number: number;
	title: string;
	headRef: string;
	state: 'waiting' | 'merging' | 'merged' | 'failed';
	/** What it is waiting for, or how it ended. */
	message: string;
	armedAt: string;
	updatedAt: string;
	mergedAt?: string;
	/** What went wrong after the merge: a stacked PR left unrebased, a worktree left alone. */
	problems?: string[];
	/** Armed not to wait for a review the branch rules require. */
	skipReview?: boolean;
}

export interface AutoMergePreview {
	/** What it would wait for, or null when it would merge straight away. */
	blocker: string | null;
	/** The same, when it does not wait for a required review. */
	blockerSkippingReview: string | null;
	/** True when the branch rules want a review it does not have yet. */
	reviewRequired: boolean;
}
