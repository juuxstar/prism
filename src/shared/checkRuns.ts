/**
 * Drops the cancelled check runs that a newer run of the same check makes moot, so they are neither shown nor
 * counted as failures.
 *
 * One head commit can carry several runs of the same check: a workflow with a concurrency group cancels the run in
 * flight when another one is queued for the same group ("Canceling since a higher priority waiting request ...
 * exists"), and a re-run adds a run beside the old one. GitHub's rollup lists every one of them, so the cancelled
 * ones used to read as failures and held auto-merge back while the run that replaced them passed.
 *
 * Within each check name, a cancelled run is dropped when any run of that name was not cancelled. When every run
 * was cancelled, only the newest is kept: nothing replaced it, so it still stands as a failure. Runs without a name,
 * such as commit statuses (which GitHub already keeps one of per context), are left alone, and order is kept.
 */
export function dropSupersededRuns<T>(runs: T[], describe: (run: T) => CheckRunIdentity): T[] {
	const groups = new Map<string, { run: T; identity: CheckRunIdentity }[]>();
	for (const run of runs) {
		const identity = describe(run);
		if (identity.name) {
			const group = groups.get(identity.name) ?? [];
			group.push({ run, identity });
			groups.set(identity.name, group);
		}
	}

	const dropped = new Set<T>();
	for (const group of groups.values()) {
		const cancelled = group.filter(item => item.identity.cancelled);
		if (!cancelled.length) {
			continue;
		}
		const keep = cancelled.length === group.length ? newest(cancelled) : null;
		for (const item of cancelled) {
			if (item !== keep) {
				dropped.add(item.run);
			}
		}
	}
	return dropped.size ? runs.filter(run => !dropped.has(run)) : runs;
}

/** Whether a check run's conclusion, in either the GraphQL (`CANCELLED`) or the REST (`cancelled`) spelling, is a cancellation. */
export function isCancelledConclusion(conclusion: string | null | undefined): boolean {
	return String(conclusion || '').toUpperCase() === 'CANCELLED';
}

/** The latest started of the runs; a run that never started counts as the oldest, and a tie goes to the later listed. */
function newest<T extends { identity: CheckRunIdentity }>(items: T[]): T {
	let best     = items[0];
	let bestTime = startTime(best.identity);
	for (const item of items.slice(1)) {
		const time = startTime(item.identity);
		if (time >= bestTime) {
			best     = item;
			bestTime = time;
		}
	}
	return best;
}

function startTime(identity: CheckRunIdentity): number {
	const time = identity.startedAt ? Date.parse(identity.startedAt) : NaN;
	return Number.isFinite(time) ? time : -Infinity;
}

export interface CheckRunIdentity {
	/** The check run's name; null for a status context or anything else that should never be dropped. */
	name: string | null;
	cancelled: boolean;
	startedAt?: string | null;
}
