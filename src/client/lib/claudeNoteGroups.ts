import { reactive } from 'vue';

import type { ClaudeNoteGroup }               from './claudeNotes';
import { fetchClaudeNoteGroups, isOpenGroup } from './claudeNotes';

/** How often a group Claude is still working on is read back from the worktree. */
const POLL_MS = 3000;

/** The groups sent for each worktree and PR, newest first; shared so every view showing them reads the file once. */
const entries   = reactive(new Map<string, ClaudeNoteGroup[]>());
const followers = new Map<string, Set<Follower>>();
const timers    = new Map<string, ReturnType<typeof setTimeout>>();

/** The groups last read for this PR's worktree; reactive, so a getter that calls this re-renders on each read. */
export function noteGroupsFor(worktreePath: string, prNumber: number): ClaudeNoteGroup[] {
	return worktreePath ? entries.get(groupsKey(worktreePath, prNumber)) ?? [] : [];
}

/**
 * Reads the groups now, then again every few seconds while one is still open, for as long as anything follows them.
 * `onFinished` runs when a group this has seen open is read back as finished. Returns a function that stops following.
 */
export function followNoteGroups(worktreePath: string, prNumber: number, onFinished?: () => void): () => void {
	if (!worktreePath) {
		return () => undefined;
	}
	const key      = groupsKey(worktreePath, prNumber);
	const follower = { onFinished };
	let set        = followers.get(key);
	if (!set) {
		set = new Set();
		followers.set(key, set);
	}
	set.add(follower);
	void refreshNoteGroups(worktreePath, prNumber);
	return () => {
		set.delete(follower);
		if (!set.size) {
			followers.delete(key);
			stopPolling(key);
		}
	};
}

export async function refreshNoteGroups(worktreePath: string, prNumber: number): Promise<void> {
	if (!worktreePath) {
		return;
	}
	const key        = groupsKey(worktreePath, prNumber);
	const openBefore = (entries.get(key) ?? []).filter(isOpenGroup).map(group => group.id);
	try {
		entries.set(key, await fetchClaudeNoteGroups(worktreePath, prNumber));
	}
	catch {
		// The worktree may have gone; whoever follows it next reads it again.
	}
	const now = entries.get(key) ?? [];
	if (openBefore.some(id => now.some(group => group.id === id && !isOpenGroup(group)))) {
		for (const follower of followers.get(key) ?? []) {
			follower.onFinished?.();
		}
	}
	schedulePoll(worktreePath, prNumber);
}

/** A group just sent, shown at once rather than after the next read. */
export function addSentGroup(worktreePath: string, prNumber: number, group: ClaudeNoteGroup): void {
	const key = groupsKey(worktreePath, prNumber);
	entries.set(key, [ group, ...(entries.get(key) ?? []).filter(item => item.id !== group.id) ]);
	schedulePoll(worktreePath, prNumber);
}

function schedulePoll(worktreePath: string, prNumber: number): void {
	const key = groupsKey(worktreePath, prNumber);
	stopPolling(key);
	if (followers.get(key)?.size && (entries.get(key) ?? []).some(isOpenGroup)) {
		timers.set(key, setTimeout(() => void refreshNoteGroups(worktreePath, prNumber), POLL_MS));
	}
}

function stopPolling(key: string): void {
	const timer = timers.get(key);
	if (timer) {
		clearTimeout(timer);
		timers.delete(key);
	}
}

function groupsKey(worktreePath: string, prNumber: number): string {
	return `${worktreePath}#${prNumber}`;
}

interface Follower {
	onFinished?: () => void;
}
