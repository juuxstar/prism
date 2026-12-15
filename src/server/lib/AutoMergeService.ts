import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import { join } from 'path';

import { dropSupersededRuns, isCancelledConclusion } from '../../shared/checkRuns.js';
import type { RestackLayer, RestackResult } from './GitService.js';
import { GitService }                       from './GitService.js';
import { BadRequestError }                  from './httpErrors.js';

const STATE_DIR  = '.prism';
const STATE_FILE = 'auto-merge.json';
/** How often armed pull requests are looked at; a merge in flight is looked at on every tick as well. */
const TICK_MS = 20_000;
/** A merge GitHub refuses this many times in a row stops being retried, so a lasting refusal is not hammered. */
const MAX_MERGE_ATTEMPTS = 3;

/**
 * Merges armed pull requests once every check on them passes and GitHub allows the merge, then does what a merge
 * from the PR page does: frees the worktree on the merged branch, rebases the PRs stacked on it, and points the
 * lowest of those at the branch it merged into.
 *
 * It runs in the server, so it keeps going with no PRism tab open. The GitHub token is held in memory only, taken
 * from each request PRism's own pages make; after a restart nothing merges until a page has been opened again.
 * What is armed survives restarts in `.prism/auto-merge.json` in the checkout workspace.
 */
export class AutoMergeService {

	private entries                      = new Map<string, AutoMergeEntry>();
	private authorization: string | null = null;
	private loaded: Promise<void>;
	private ticking                      = false;
	private timer: ReturnType<typeof setInterval> | null = null;

	private workspaceDir: string;
	private checkoutHostDir?: string;

	constructor(workspaceDir: string, checkoutHostDir?: string) {
		this.workspaceDir    = workspaceDir;
		this.checkoutHostDir = checkoutHostDir;
		this.loaded          = this.load();
	}

	start(): void {
		this.timer ??= setInterval(() => void this.tick(), TICK_MS);
		this.timer.unref?.();
	}

	/** Every authenticated request from a PRism page refreshes the token the watcher merges with. */
	useAuthorization(authorization: unknown): void {
		if (typeof authorization === 'string' && /^Bearer\s+\S+/i.test(authorization)) {
			const resumed      = !this.authorization;
			this.authorization = authorization;
			if (resumed && this.entries.size) {
				void this.tick();
			}
		}
	}

	async list(): Promise<AutoMergeStatus> {
		await this.loaded;
		return { paused : !this.authorization, entries : [ ...this.entries.values() ] };
	}

	/**
	 * With `skipReview`, a review the branch rules require is not waited for: once every check passes, the merge goes
	 * in with the signed-in user's bypass permission, as the PR page's "merge without waiting" does. GitHub still
	 * decides; without that permission it refuses, and the entry says so.
	 */
	async arm(rawRepo: unknown, rawNumber: unknown, rawSkipReview?: unknown): Promise<AutoMergeEntry> {
		await this.loaded;
		const { repo, number } = requirePr(rawRepo, rawNumber);
		if (!this.authorization) {
			throw new BadRequestError('Sign in to GitHub before turning on auto-merge');
		}
		const pr = await this.fetchPullRequest(repo, number);
		if (!pr || pr.merged || pr.state !== 'OPEN') {
			throw new BadRequestError(`#${number} is not open`);
		}
		const entry: AutoMergeEntry = {
			repo,
			number,
			title         : pr.title,
			headRef       : pr.headRefName,
			state         : 'waiting',
			message       : 'Checking whether it can merge',
			armedAt       : new Date().toISOString(),
			updatedAt     : new Date().toISOString(),
			mergeAttempts : 0,
			skipReview    : rawSkipReview === true || undefined,
		};
		this.entries.set(entryKey(repo, number), entry);
		await this.save();
		void this.tick();
		return entry;
	}

	/**
	 * What auto-merge would wait for on this pull request right now, or null when it would merge straight away; with
	 * the same reading when the required review is skipped, and whether a review is what the branch rules ask for.
	 */
	async preview(rawRepo: unknown, rawNumber: unknown): Promise<AutoMergePreview> {
		const { repo, number } = requirePr(rawRepo, rawNumber);
		if (!this.authorization) {
			throw new BadRequestError('Sign in to GitHub first');
		}
		const pr = await this.fetchPullRequest(repo, number);
		if (!pr || pr.merged || pr.state !== 'OPEN') {
			throw new BadRequestError(`#${number} is not open`);
		}
		return {
			blocker               : await this.findBlocker(repo, pr, false),
			blockerSkippingReview : await this.findBlocker(repo, pr, true),
			reviewRequired        : pr.reviewDecision === 'REVIEW_REQUIRED' || pr.reviewDecision === 'CHANGES_REQUESTED',
		};
	}

	/** Turns auto-merge off, or clears a finished entry once its outcome has been seen. */
	async remove(rawRepo: unknown, rawNumber: unknown): Promise<void> {
		await this.loaded;
		const { repo, number } = requirePr(rawRepo, rawNumber);
		const entry            = this.entries.get(entryKey(repo, number));
		if (entry?.state === 'merging') {
			throw new BadRequestError(`#${number} is already being merged`);
		}
		this.entries.delete(entryKey(repo, number));
		await this.save();
	}

	private async tick(): Promise<void> {
		if (this.ticking || !this.authorization) {
			return;
		}
		this.ticking = true;
		try {
			await this.loaded;
			for (const entry of [ ...this.entries.values() ]) {
				if (entry.state !== 'waiting' && entry.state !== 'merging') {
					continue;
				}
				try {
					await this.advance(entry);
				}
				catch (error: any) {
					if (error instanceof GithubAuthError) {
						this.authorization = null;
						break;
					}
					entry.message = `Could not check it: ${error?.message || 'unknown error'}`;
				}
				entry.updatedAt = new Date().toISOString();
			}
			await this.save();
		}
		finally {
			this.ticking = false;
		}
	}

	/** One look at an armed pull request: merge it if it is ready, finish up if it merged, or say what it waits for. */
	private async advance(entry: AutoMergeEntry): Promise<void> {
		if (entry.state === 'merging' && entry.mergeUuid) {
			const result = await this.github('GET', `/repos/${entry.repo}/pulls/${entry.number}/merge-async/${encodeURIComponent(entry.mergeUuid)}`);
			if (result?.status === 'failed') {
				this.mergeRefused(entry, result.details?.message || 'GitHub could not merge it');
				return;
			}
		}

		const pr = await this.fetchPullRequest(entry.repo, entry.number);
		if (!pr) {
			entry.state   = 'failed';
			entry.message = 'The pull request could not be found';
			return;
		}
		entry.title   = pr.title;
		entry.headRef = pr.headRefName;
		if (pr.merged) {
			await this.finishMerge(entry, pr);
			return;
		}
		if (pr.state !== 'OPEN') {
			entry.state   = 'failed';
			entry.message = 'It was closed without merging';
			return;
		}
		if (entry.state === 'merging') {
			entry.message = entry.mergeUuid ? 'GitHub is merging it' : 'Waiting in the merge queue';
			return;
		}

		const blocker = await this.findBlocker(entry.repo, pr, Boolean(entry.skipReview));
		if (blocker) {
			entry.message = blocker;
			return;
		}
		await this.merge(entry, pr);
	}

	/**
	 * What keeps the pull request from merging right now, or null when nothing does. With `skipReview`, rules that
	 * block only for want of a review do not count, since the merge then goes in with the user's bypass permission;
	 * a review that asks for changes still does.
	 */
	private async findBlocker(repo: string, pr: PullRequestState, skipReview: boolean): Promise<string | null> {
		if (pr.isDraft) {
			return 'Waiting for it to leave draft';
		}
		if (pr.baseRefName !== pr.defaultBranch) {
			const below = await this.fetchOpenPullRequestForBranch(repo, pr.baseRefName);
			if (below) {
				return `Waiting for #${below}, which it is stacked on, to merge first`;
			}
		}
		const checks = summarizeChecks(pr.checks);
		if (checks.failed.length) {
			return `Waiting for ${listNames(checks.failed)} to pass: ${checks.failed.length === 1 ? 'it' : 'they'} failed`;
		}
		if (checks.pending) {
			return `Waiting for checks: ${checks.passed} of ${checks.total} passed`;
		}
		if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') {
			return `Waiting for its conflicts with ${pr.baseRefName} to be resolved`;
		}
		switch (pr.mergeStateStatus) {
			case 'CLEAN':
			case 'HAS_HOOKS':
				return null;
			case 'BEHIND':
				return `Waiting for it to be brought up to date with ${pr.baseRefName}, which the branch rules require`;
			case 'BLOCKED':
				if (skipReview && pr.reviewDecision === 'REVIEW_REQUIRED') {
					return null;
				}
				if (pr.reviewDecision === 'CHANGES_REQUESTED') {
					return 'Waiting for a reviewer who asked for changes to approve it';
				}
				return pr.reviewDecision === 'REVIEW_REQUIRED' ? 'Waiting for a required review' : 'Waiting for the branch rules';
			case 'UNSTABLE':
				return 'Waiting for every check to pass';
			default:
				return 'Waiting for GitHub to work out whether it can merge';
		}
	}

	/**
	 * Squash-merge through GitHub's async endpoint, which also merges native stacks. What the restack needs is
	 * taken first, because once the branch is merged and deleted GitHub moves the PRs above it elsewhere.
	 */
	private async merge(entry: AutoMergeEntry, pr: PullRequestState): Promise<void> {
		entry.plan = {
			mergedHeadSha : pr.headRefOid,
			baseRef       : pr.baseRefName,
			layers        : await this.fetchStackLayersAbove(entry.repo, pr.headRefName),
		};
		entry.state         = 'merging';
		entry.message       = 'Merging';
		entry.mergeAttempts = (entry.mergeAttempts || 0) + 1;
		await this.save();

		// Only a merge the rules hold back for a review goes past them; anything else merges as usual.
		const bypassRules = Boolean(entry.skipReview) && pr.mergeStateStatus === 'BLOCKED';
		let result: any;
		try {
			// Classic branch protection yields to an admin only on the synchronous endpoint; rulesets only to the
			// async one's bypass_rules. So the synchronous merge goes first, as on the PR page.
			result   = bypassRules ? await this.mergeAsAdmin(entry) : null;
			result ??= await this.github('PUT', `/repos/${entry.repo}/pulls/${entry.number}/merge-async`, {
				merge_method : 'squash',
				merge_action : bypassRules ? 'direct_merge' : 'default',
				bypass_rules : bypassRules,
			}, [ 409 ]);
		}
		catch (error: any) {
			if (error instanceof GithubAuthError) {
				throw error;
			}
			this.mergeRefused(entry, error?.message || 'GitHub refused the merge');
			return;
		}

		if (result?.status === 'merged') {
			await this.finishMerge(entry, { ...pr, merged : true });
		}
		else if (result?.status === 'failed') {
			this.mergeRefused(entry, result.details?.message || 'GitHub could not merge it');
		}
		else {
			entry.mergeUuid = result?.status === 'pending' ? result.details?.uuid : undefined;
			entry.message   = entry.mergeUuid ? 'GitHub is merging it' : 'Waiting in the merge queue';
		}
	}

	/** The synchronous squash merge, which lets an admin past classic branch protection; null when GitHub refuses it. */
	private async mergeAsAdmin(entry: AutoMergeEntry): Promise<{ status: 'merged' } | null> {
		try {
			const body = await this.github('PUT', `/repos/${entry.repo}/pulls/${entry.number}/merge`, { merge_method : 'squash' });
			return body?.merged === false ? null : { status : 'merged' };
		}
		catch (error) {
			if (error instanceof GithubAuthError) {
				throw error;
			}
			return null;
		}
	}

	private mergeRefused(entry: AutoMergeEntry, reason: string): void {
		entry.mergeUuid = undefined;
		if ((entry.mergeAttempts || 0) >= MAX_MERGE_ATTEMPTS) {
			entry.state   = 'failed';
			entry.message = `GitHub refused the merge ${entry.mergeAttempts} times; the last time: ${reason}`;
			return;
		}
		entry.state   = 'waiting';
		entry.message = `GitHub refused the merge, trying again: ${reason}`;
	}

	/** Free the worktree on the merged branch, then rebase and retarget the PRs that were stacked on it. */
	private async finishMerge(entry: AutoMergeEntry, pr: PullRequestState): Promise<void> {
		const git                = new GitService(this.workspaceDir, this.authorization, this.checkoutHostDir);
		const problems: string[] = [];
		entry.mergedAt           = new Date().toISOString();
		entry.state              = 'merged';
		entry.message            = 'Merged';
		await this.save();

		try {
			const status = await git.detectGitWorkspace();
			for (const checkout of status.checkouts) {
				if (checkout.branch !== pr.headRefName || checkout.isMain || checkout.branch === checkout.label) {
					continue;
				}
				// Nobody is there to agree to losing work, so a worktree with uncommitted changes is left alone.
				if (checkout.dirty) {
					problems.push(`The ${checkout.label} worktree was left on ${checkout.branch}: it has uncommitted changes`);
					continue;
				}
				await git.resetWorktreeToNaturalBranch(checkout.path).catch((error: any) => {
					problems.push(`The ${checkout.label} worktree could not be reset: ${error?.message || 'reset failed'}`);
				});
			}
		}
		catch (error: any) {
			problems.push(`The worktrees could not be read: ${error?.message || 'unknown error'}`);
		}

		// Merged by someone else: there was no plan taken before the merge, so take what can still be found.
		const plan = entry.plan || {
			mergedHeadSha : pr.headRefOid,
			baseRef       : pr.baseRefName,
			layers        : await this.fetchStackLayersAbove(entry.repo, pr.headRefName).catch(() => []),
		};
		if (plan.layers.length) {
			problems.push(...await this.restack(git, entry, plan));
		}

		entry.plan      = undefined;
		entry.mergeUuid = undefined;
		entry.problems  = problems.length ? problems : undefined;
		entry.message   = problems.length ? 'Merged, but the stack needs a hand' : 'Merged';
	}

	private async restack(git: GitService, entry: AutoMergeEntry, plan: MergePlan): Promise<string[]> {
		const problems: string[] = [];
		let results: RestackResult[];
		try {
			results = await git.restackPullRequests({
				repo          : entry.repo,
				baseRef       : plan.baseRef,
				mergedNumber  : entry.number,
				mergedHeadSha : plan.mergedHeadSha,
				layers        : plan.layers,
			});
		}
		catch (error: any) {
			const numbers = plan.layers.map(layer => `#${layer.number}`).join(', ');
			return [ `The PRs stacked on it (${numbers}) were not rebased: ${error?.message || 'unknown error'}` ];
		}
		for (const result of results) {
			const layer = plan.layers.find(item => item.number === result.number);
			if (result.status !== 'rebased') {
				problems.push(`#${result.number} not rebased: ${result.message || result.status}`);
				continue;
			}
			if (result.message) {
				problems.push(`#${result.number}: ${result.message}`);
			}
			// GitHub retargets a native stack itself, and a hand-made one only when the merged branch is deleted.
			if (layer?.parent === -1) {
				try {
					const detail = await this.github('GET', `/repos/${entry.repo}/pulls/${result.number}`);
					if (detail?.base?.ref !== plan.baseRef) {
						await this.github('PATCH', `/repos/${entry.repo}/pulls/${result.number}`, { base : plan.baseRef });
					}
				}
				catch (error: any) {
					problems.push(`#${result.number} was rebased but still targets ${entry.headRef}: ${error?.message || 'retarget failed'}`);
				}
			}
		}
		return problems;
	}

	private async fetchPullRequest(repo: string, number: number): Promise<PullRequestState | null> {
		const [ owner, name ] = repo.split('/');
		const data            = await this.graphql(`
			query($owner: String!, $name: String!, $number: Int!) {
				repository(owner: $owner, name: $name) {
					defaultBranchRef { name }
					pullRequest(number: $number) {
						title state merged isDraft mergeable mergeStateStatus reviewDecision
						headRefName headRefOid baseRefName
						commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
							__typename
							... on CheckRun { name status conclusion startedAt }
							... on StatusContext { context state }
						} } } } } }
					}
				}
			}`, { owner, name, number });
		const node = data?.repository?.pullRequest;
		if (!node) {
			return null;
		}
		const contexts = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes || [];
		return {
			title            : node.title,
			state            : node.state,
			merged           : Boolean(node.merged),
			isDraft          : Boolean(node.isDraft),
			mergeable        : node.mergeable,
			mergeStateStatus : node.mergeStateStatus,
			reviewDecision   : node.reviewDecision ?? null,
			headRefName      : node.headRefName,
			headRefOid       : node.headRefOid,
			baseRefName      : node.baseRefName,
			defaultBranch    : data.repository.defaultBranchRef?.name || '',
			checks           : currentChecks(contexts),
		};
	}

	private async fetchOpenPullRequestForBranch(repo: string, branch: string): Promise<number | null> {
		const [ owner, name ] = repo.split('/');
		const data            = await this.graphql(`
			query($owner: String!, $name: String!, $branch: String!) {
				repository(owner: $owner, name: $name) {
					pullRequests(headRefName: $branch, states: OPEN, first: 1) { nodes { number } }
				}
			}`, { owner, name, branch });
		return data?.repository?.pullRequests?.nodes?.[0]?.number ?? null;
	}

	/** Every open PR stacked on `headRef`, directly or further up, parents before children. */
	private async fetchStackLayersAbove(repo: string, headRef: string): Promise<RestackLayer[]> {
		const layers: RestackLayer[] = [];
		const queue                  = [ { ref : headRef, parent : -1 } ];
		const seen                   = new Set([ headRef ]);
		for (let next = 0; next < queue.length; next++) {
			const { ref, parent } = queue[next];
			const children        = await this.github('GET', `/repos/${repo}/pulls?state=open&per_page=100&base=${encodeURIComponent(ref)}&sort=created&direction=asc`);
			for (const child of Array.isArray(children) ? children : []) {
				if (child.head?.repo?.full_name?.toLowerCase() !== repo || seen.has(child.head.ref)) {
					continue;
				}
				seen.add(child.head.ref);
				layers.push({ number : child.number, headRef : child.head.ref, headSha : child.head.sha, parent });
				queue.push({ ref : child.head.ref, parent : layers.length - 1 });
			}
		}
		return layers;
	}

	private async graphql(query: string, variables: Record<string, unknown>): Promise<any> {
		const body = await this.github('POST', '/graphql', { query, variables });
		if (Array.isArray(body?.errors) && body.errors.length) {
			throw new Error(body.errors.map((error: any) => error.message).join('; '));
		}
		return body?.data;
	}

	private async github(method: string, path: string, body?: unknown, acceptStatuses: number[] = []): Promise<any> {
		if (!this.authorization) {
			throw new GithubAuthError('Not signed in');
		}
		const response = await fetch(`https://api.github.com${path}`, {
			method,
			headers : {
				'Accept'        : 'application/vnd.github+json',
				'Authorization' : this.authorization,
				'Content-Type'  : 'application/json',
				'User-Agent'    : 'PRism',
			},
			body : body === undefined ? undefined : JSON.stringify(body),
		});
		const json = await response.json().catch(() => ({}) as any);
		if (response.status === 401) {
			throw new GithubAuthError('GitHub sign-in expired');
		}
		if (!response.ok && !acceptStatuses.includes(response.status)) {
			throw new Error(typeof json?.message === 'string' ? `${json.message} (${response.status})` : `GitHub returned ${response.status}`);
		}
		return json;
	}

	private get stateFile(): string {
		return join(this.workspaceDir, STATE_DIR, STATE_FILE);
	}

	private async load(): Promise<void> {
		try {
			const saved = JSON.parse(await readFile(this.stateFile, 'utf8'));
			for (const entry of Array.isArray(saved?.entries) ? saved.entries : []) {
				if (typeof entry?.repo === 'string' && Number.isInteger(entry?.number)) {
					this.entries.set(entryKey(entry.repo, entry.number), entry);
				}
			}
		}
		catch {
			// Nothing armed yet, or an unreadable file: start empty.
		}
	}

	/** `.prism/.gitignore` ignores the folder itself, so the file never shows as a change where the workspace is a checkout. */
	private async save(): Promise<void> {
		const dir = join(this.workspaceDir, STATE_DIR);
		try {
			await mkdir(dir, { recursive : true });
			await writeFile(join(dir, '.gitignore'), '*\n');
			const temp = `${this.stateFile}.${process.pid}.tmp`;
			await writeFile(temp, `${JSON.stringify({ entries : [ ...this.entries.values() ] }, null, '\t')}\n`);
			await rename(temp, this.stateFile);
		}
		catch (error) {
			console.error('Could not save the auto-merge state:', error);
		}
	}

}

class GithubAuthError extends Error {}

function requirePr(rawRepo: unknown, rawNumber: unknown): { repo: string; number: number } {
	const repo   = typeof rawRepo === 'string' ? rawRepo.trim().toLowerCase() : '';
	const number = Number(rawNumber);
	if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(number) || number <= 0) {
		throw new BadRequestError('repo (owner/name) and number are required');
	}
	return { repo, number };
}

function entryKey(repo: string, number: number): string {
	return `${repo.toLowerCase()}#${number}`;
}

/** The rollup's checks, less the cancelled runs a newer run of the same check replaced. */
export function currentChecks(contexts: any[]): CheckState[] {
	return dropSupersededRuns(contexts, node => ({
		name      : node?.__typename === 'CheckRun' ? node.name || 'check' : null,
		cancelled : node?.__typename === 'CheckRun' && isCancelledConclusion(node.conclusion),
		startedAt : node?.startedAt,
	})).map(toCheck);
}

function toCheck(node: any): CheckState {
	if (node?.__typename === 'StatusContext') {
		const state = String(node.state || '');
		if (state === 'SUCCESS') {
			return { name : node.context || 'status', outcome : 'passed' };
		}
		return { name : node.context || 'status', outcome : state === 'PENDING' || state === 'EXPECTED' ? 'pending' : 'failed' };
	}
	if (node?.status !== 'COMPLETED') {
		return { name : node?.name || 'check', outcome : 'pending' };
	}
	const passed = [ 'SUCCESS', 'NEUTRAL', 'SKIPPED' ].includes(String(node.conclusion));
	return { name : node.name || 'check', outcome : passed ? 'passed' : 'failed' };
}

export function summarizeChecks(checks: CheckState[]): { total: number; passed: number; pending: number; failed: string[] } {
	return {
		total   : checks.length,
		passed  : checks.filter(check => check.outcome === 'passed').length,
		pending : checks.filter(check => check.outcome === 'pending').length,
		failed  : checks.filter(check => check.outcome === 'failed').map(check => check.name),
	};
}

function listNames(names: string[]): string {
	return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
}

export interface AutoMergeEntry {
	repo: string;
	number: number;
	title: string;
	headRef: string;
	/** `waiting` until it can merge, `merging` while GitHub works on it, then `merged` or `failed`. */
	state: 'waiting' | 'merging' | 'merged' | 'failed';
	/** What it is waiting for, or how it ended. */
	message: string;
	armedAt: string;
	updatedAt: string;
	mergedAt?: string;
	mergeAttempts?: number;
	mergeUuid?: string;
	/** Merge once the checks pass without waiting for a review the branch rules require, using bypass permission. */
	skipReview?: boolean;
	/** What the restack needs, taken just before the merge request goes in. */
	plan?: MergePlan;
	/** What went wrong after the merge: a PR left unrebased, a worktree left alone. */
	problems?: string[];
}

export interface AutoMergeStatus {
	/** True when no PRism page has signed in since the server started, so nothing can merge. */
	paused: boolean;
	entries: AutoMergeEntry[];
}

export interface AutoMergePreview {
	/** What it would wait for when armed as usual, or null when it would merge straight away. */
	blocker: string | null;
	/** The same, when armed not to wait for a required review. */
	blockerSkippingReview: string | null;
	/** True when the branch rules want a review it does not have yet. */
	reviewRequired: boolean;
}

interface MergePlan {
	mergedHeadSha: string;
	baseRef: string;
	layers: RestackLayer[];
}

interface PullRequestState {
	title: string;
	state: string;
	merged: boolean;
	isDraft: boolean;
	mergeable: string;
	mergeStateStatus: string;
	/** APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or null when the branch rules ask for no review. */
	reviewDecision: string | null;
	headRefName: string;
	headRefOid: string;
	baseRefName: string;
	defaultBranch: string;
	checks: CheckState[];
}

export interface CheckState {
	name: string;
	outcome: 'passed' | 'pending' | 'failed';
}
