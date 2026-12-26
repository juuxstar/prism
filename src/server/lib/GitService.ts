import { execFile }                    from 'child_process';
import { readdir, readFile, stat }     from 'fs/promises';
import { basename, relative, resolve } from 'path';
import { promisify }                   from 'util';

import { mapWithLimit }                 from '../../shared/mapWithLimit.js';
import { bufferToBase64, bufferToText } from './bufferUtils.js';
import { BadGatewayError, BadRequestError, CheckoutConflictError } from './httpErrors.js';

const execFileAsync = promisify(execFile);

/** Checkouts inspected at once. Each one runs up to four Git commands side by side. */
const INSPECT_CONCURRENCY = 4;

/** Orders `worktree9` ahead of `worktree10` by comparing trailing digits as numbers rather than as text. */
const labelCollator = new Intl.Collator(undefined, { numeric : true, sensitivity : 'base' });

/** Scratch branches a stack rebase fetches into; nothing else lives under this name and each run deletes its own. */
const RESTACK_REF_PREFIX = 'prism-restack/';

/**
 * Coordinates local Git checkouts used by PRism's server-side review workflow.
 */
export class GitService {

	private workspaceDir: string;
	private authorization?: unknown;
	private checkoutHostDir?: string;

	constructor(workspaceDir: string, authorization?: unknown, checkoutHostDir?: string) {
		this.workspaceDir    = workspaceDir;
		this.authorization   = authorization;
		this.checkoutHostDir = checkoutHostDir?.trim() || undefined;
	}

	/** Strip internal checkout metadata before returning workspace status to the client. */
	serializeGitWorkspaceStatus(status: GitWorkspaceStatus): GitWorkspaceStatus {
		return {
			...status,
			hostWorkspaceDir : this.checkoutHostDir,
			checkouts        : status.checkouts.map(checkout => ({
				path          : checkout.path,
				hostPath      : this.checkoutHostDir ? mapToHostCheckoutPath(checkout.path, status.workspaceDir, this.checkoutHostDir) : undefined,
				label         : checkout.label,
				branch        : checkout.branch,
				headSha       : checkout.headSha,
				aheadCount    : checkout.aheadCount,
				behindCount   : checkout.behindCount,
				dirty         : checkout.dirty,
				stagedCount   : checkout.stagedCount,
				unstagedCount : checkout.unstagedCount,
				remoteRepos   : checkout.remoteRepos,
				isMain        : checkout.isMain,
			})),
		};
	}

	/** Validate and normalize the pull request branch identity supplied by the client. */
	static requireCheckoutTarget(raw: CheckoutTarget): Required<CheckoutTarget> {
		const target = {
			headRepo : typeof raw?.headRepo === 'string' ? raw.headRepo.trim() : '',
			headRef  : typeof raw?.headRef === 'string' ? raw.headRef.trim() : '',
			headSha  : typeof raw?.headSha === 'string' ? raw.headSha.trim() : '',
		};
		if (!target.headRepo || !target.headRef || !target.headSha) {
			throw new BadRequestError('Missing pull request branch details');
		}
		if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(target.headRepo)) {
			throw new BadRequestError('Unsupported GitHub repository name');
		}
		return target;
	}

	/** Discover whether the configured workspace is a checkout or a parent of worktrees. */
	async detectGitWorkspace(): Promise<GitWorkspaceStatus> {
		const workspacePath = resolve(this.workspaceDir);
		const info          = await stat(workspacePath).catch(() => null);
		if (!info?.isDirectory()) {
			return {
				workspaceDir : workspacePath,
				mode         : 'none',
				checkouts    : [],
				error        : 'Workspace directory does not exist or is not visible to the PRism server',
			};
		}

		try {
			await execFileAsync('git', [ '--version' ], { timeout : 10_000, maxBuffer : 1024 * 1024 });
		}
		catch (error: any) {
			return {
				workspaceDir : workspacePath,
				mode         : 'none',
				checkouts    : [],
				error        : error?.code === 'ENOENT' ? 'Git is not installed in the PRism server container' : error?.message || 'Git is not available',
			};
		}

		const direct = await inspectCheckout(workspacePath, true, workspacePath);
		if (direct) {
			return { workspaceDir : workspacePath, mode : 'single', checkouts : [ direct ] };
		}

		const children                 = (await readdir(workspacePath, { withFileTypes : true })).filter(child => child.isDirectory());
		const inspected                = await mapWithLimit(children, INSPECT_CONCURRENCY, child => inspectCheckout(resolve(workspacePath, child.name), false, workspacePath));
		const checkouts: GitCheckout[] = [];
		const seen                     = new Set<string>();
		for (const checkout of inspected) {
			if (!checkout || seen.has(checkout.path)) {
				continue;
			}
			seen.add(checkout.path);
			checkouts.push(checkout);
		}
		checkouts.sort((a, b) => labelCollator.compare(a.label, b.label));
		return {
			workspaceDir : workspacePath,
			mode         : checkouts.length ? 'worktree-parent' : 'none',
			checkouts,
			error        : checkouts.length ? undefined : 'No Git checkouts found in this directory',
		};
	}

	/** Fetch and check out a pull request branch into the selected local checkout. */
	async checkoutPullRequestBranch(rawTarget: CheckoutTarget, worktreePath: unknown): Promise<{ status: GitWorkspaceStatus; checkoutPath: string }> {
		const target = GitService.requireCheckoutTarget(rawTarget);
		const status = await this.detectGitWorkspace();
		if (!status.checkouts.length) {
			throw new BadRequestError(status.error || 'No Git checkout found for this workspace');
		}

		const existing = status.checkouts.find(checkout => matchesCheckout(checkout, target));
		if (existing) {
			return { status : this.serializeGitWorkspaceStatus(status), checkoutPath : existing.path };
		}

		const requestedPath = typeof worktreePath === 'string' ? resolve(worktreePath) : '';
		const checkout      = status.mode === 'single'
			? status.checkouts[0]
			: status.checkouts.find(item => item.path === requestedPath);

		if (!checkout) {
			throw new BadRequestError('Choose one of the detected worktree directories');
		}
		if (checkout.dirty) {
			throw new CheckoutConflictError(`${checkout.label} has uncommitted changes`);
		}

		const checkoutEnv = gitEnv(checkout);
		const fetchEnv    = gitEnvWithGithubAuth(checkout, this.authorization);
		await runGit(checkout.path, [ 'check-ref-format', '--branch', target.headRef ], checkoutEnv);
		await runGit(checkout.path, [ 'fetch', '--no-tags', `https://github.com/${target.headRepo}.git`, `refs/heads/${target.headRef}` ], fetchEnv);
		if ((await tryRunGit(checkout.path, [ 'show-ref', '--verify', '--quiet', `refs/heads/${target.headRef}` ], gitEnv(checkout))) !== null) {
			await runGit(checkout.path, [ 'checkout', target.headRef ], checkoutEnv);
			await runGit(checkout.path, [ 'merge', '--ff-only', 'FETCH_HEAD' ], checkoutEnv);
		}
		else {
			await runGit(checkout.path, [ 'checkout', '-b', target.headRef, 'FETCH_HEAD' ], checkoutEnv);
		}

		return { status : this.serializeGitWorkspaceStatus(await this.detectGitWorkspace()), checkoutPath : checkout.path };
	}

	/** Reset a worktree to its directory-named branch at the current origin/dev revision. */
	async resetWorktreeToNaturalBranch(worktreePath: unknown): Promise<GitWorkspaceStatus> {
		const status = await this.detectGitWorkspace();
		if (status.mode !== 'worktree-parent') {
			throw new BadRequestError('A worktree parent directory is required');
		}

		const requestedPath = typeof worktreePath === 'string' ? resolve(worktreePath) : '';
		const checkout      = status.checkouts.find(item => item.path === requestedPath);
		if (!checkout) {
			throw new BadRequestError('Choose one of the detected worktree directories');
		}

		const env = gitEnv(checkout);
		await runGit(checkout.path, [ 'check-ref-format', '--branch', checkout.label ], env);
		await fetchRemoteBranch(checkout, 'origin', 'dev', this.authorization);
		await runGit(checkout.path, [ 'rev-parse', '--verify', 'origin/dev^{commit}' ], env);

		const branchRef = `refs/heads/${checkout.label}`;
		if ((await tryRunGit(checkout.path, [ 'show-ref', '--verify', '--quiet', branchRef ], env)) === null) {
			await runGit(checkout.path, [ 'checkout', '-B', checkout.label, 'origin/dev' ], env);
		}
		else {
			await runGit(checkout.path, [ 'checkout', '--force', checkout.label ], env);
			await runGit(checkout.path, [ 'reset', '--hard', 'origin/dev' ], env);
		}

		return this.serializeGitWorkspaceStatus(await this.detectGitWorkspace());
	}

	/** Fast-forward a worktree branch from its origin counterpart. */
	async pullWorktreeBranch(worktreePath: unknown): Promise<GitWorkspaceStatus> {
		const status = await this.detectGitWorkspace();
		if (status.mode !== 'worktree-parent') {
			throw new BadRequestError('A worktree parent directory is required');
		}

		const requestedPath = typeof worktreePath === 'string' ? resolve(worktreePath) : '';
		const checkout      = status.checkouts.find(item => item.path === requestedPath);
		if (!checkout || checkout.branch === 'HEAD') {
			throw new BadRequestError('Choose a worktree on a named branch');
		}

		await fetchRemoteBranch(checkout, 'origin', checkout.branch, this.authorization);
		await runGit(checkout.path, [ 'merge', '--ff-only', `origin/${checkout.branch}` ], gitEnv(checkout));
		return this.serializeGitWorkspaceStatus(await this.detectGitWorkspace());
	}

	/** Build a GitHub-style file list for current uncommitted local changes. */
	async fetchLocalPullRequestFiles(rawTarget: CheckoutTarget): Promise<LocalPrFile[]> {
		const { checkout, target } = await this.findCheckoutForTarget(rawTarget);
		await runGit(checkout.path, [ 'cat-file', '-e', `${target.headSha}^{commit}` ], gitEnv(checkout));
		return listLocalChanges(checkout);
	}

	/** Return base/head file contents from Git and the local worktree for diff viewing. */
	async fetchLocalPullRequestFileContent(
		rawTarget: CheckoutTarget,
		rawPath: unknown,
		rawPreviousPath: unknown,
		rawStatus: unknown
	): Promise<LocalPrFileContent> {
		const { checkout, target } = await this.findCheckoutForTarget(rawTarget);
		await runGit(checkout.path, [ 'cat-file', '-e', `${target.headSha}^{commit}` ], gitEnv(checkout));
		return readLocalFileContent(checkout, rawPath, rawPreviousPath, rawStatus);
	}

	/** The uncommitted changes in one detected checkout, whichever branch it is on and whether or not a PR has it. */
	async fetchWorktreeFiles(worktreePath: unknown): Promise<LocalPrFile[]> {
		return listLocalChanges(await this.findCheckoutByPath(worktreePath));
	}

	/** Base/head contents of one file changed in a detected checkout, for the worktree's diff view. */
	async fetchWorktreeFileContent(worktreePath: unknown, rawPath: unknown, rawPreviousPath: unknown, rawStatus: unknown): Promise<LocalPrFileContent> {
		return readLocalFileContent(await this.findCheckoutByPath(worktreePath), rawPath, rawPreviousPath, rawStatus);
	}

	/**
	 * Report whether the local checkout has uncommitted changes or commits absent from the remote PR branch.
	 * Given the repository's default branch, also report how many of its commits the checkout is missing.
	 */
	async fetchLocalPullRequestStatus(rawTarget: CheckoutTarget, rawDefaultBranch?: unknown): Promise<LocalPrStatus> {
		const { checkout, target } = await this.findCheckoutForTarget(rawTarget);
		const env                  = gitEnv(checkout);
		const fetchEnv             = gitEnvWithGithubAuth(checkout, this.authorization);
		await runGit(checkout.path, [ 'cat-file', '-e', `${target.headSha}^{commit}` ], env);
		const dirtyRaw = await runGit(checkout.path, [ 'status', '--porcelain' ], env, { trim : false });
		await runGit(checkout.path, [ 'fetch', '--no-tags', `https://github.com/${target.headRepo}.git`, `refs/heads/${target.headRef}` ], fetchEnv);
		const aheadRaw    = await runGit(checkout.path, [ 'rev-list', '--count', 'FETCH_HEAD..HEAD' ], env);
		const aheadCount  = parseInt(aheadRaw, 10);
		const behindCount = await countCommitsBehindRemoteBranch(checkout, rawDefaultBranch, this.authorization);
		return {
			hasLocalChanges          : dirtyRaw.trim().length > 0,
			hasUnpushedCommits       : Number.isFinite(aheadCount) && aheadCount > 0,
			aheadCount               : Number.isFinite(aheadCount) ? aheadCount : 0,
			checkoutPath             : checkout.path,
			behindDefaultBranchCount : behindCount,
		};
	}

	/** Commit all local pull request changes using the authenticated GitHub user identity. */
	async commitLocalPullRequestChanges(rawTarget: CheckoutTarget, rawMessage: unknown, rawDefaultBranch?: unknown): Promise<LocalPrStatus> {
		const { checkout, target } = await this.findCheckoutForTarget(rawTarget);
		const env                  = await gitEnvWithGithubIdentity(checkout, this.authorization);
		const message              = typeof rawMessage === 'string' ? rawMessage.trim() : '';
		if (!message) {
			throw new BadRequestError('Commit message is required');
		}
		await runGit(checkout.path, [ 'add', '-A' ], env);
		const dirtyRaw = await runGit(checkout.path, [ 'status', '--porcelain' ], env, { trim : false });
		if (!dirtyRaw.trim()) {
			throw new BadRequestError('There are no local changes to commit');
		}
		await runGit(checkout.path, [ 'commit', '-m', message ], env);
		return this.fetchLocalPullRequestStatus(target, rawDefaultBranch);
	}

	/** Push local commits back to the pull request source branch. */
	async pushLocalPullRequestChanges(rawTarget: CheckoutTarget, rawDefaultBranch?: unknown): Promise<LocalPrStatus> {
		const { checkout, target } = await this.findCheckoutForTarget(rawTarget);
		const env                  = gitEnvWithGithubAuth(checkout, this.authorization);
		const status               = await this.fetchLocalPullRequestStatus(target, rawDefaultBranch);
		if (!status.hasUnpushedCommits) {
			throw new BadRequestError('There are no committed changes to push');
		}
		await runGit(checkout.path, [ 'push', `https://github.com/${target.headRepo}.git`, `HEAD:refs/heads/${target.headRef}` ], env);
		return { ...status, hasUnpushedCommits : false, aheadCount : 0 };
	}

	/**
	 * Pull the pull request branch, then merge the latest origin default branch into it, so the local
	 * checkout picks up both its own new commits and whatever landed on the default branch since.
	 */
	async mergeDefaultBranchIntoPullRequest(rawTarget: CheckoutTarget, rawDefaultBranch: unknown): Promise<LocalPrStatus> {
		const { checkout, target } = await this.findCheckoutForTarget(rawTarget);
		const branch               = typeof rawDefaultBranch === 'string' ? rawDefaultBranch.trim() : '';
		if (!branch) {
			throw new BadRequestError('Default branch name is required');
		}
		const env = await gitEnvWithGithubIdentity(checkout, this.authorization);
		await runGit(checkout.path, [ 'check-ref-format', '--branch', branch ], env);

		const dirtyRaw = await runGit(checkout.path, [ 'status', '--porcelain' ], env, { trim : false });
		if (dirtyRaw.trim()) {
			throw new CheckoutConflictError(`${checkout.label} has uncommitted changes; commit or discard them before merging origin/${branch}`);
		}

		// Pull the pull request's own branch first: merging into a stale local copy would otherwise build a
		// merge commit on top of commits the PR has already moved past. `env` already carries the GitHub
		// credentials, and --ff-only keeps a diverged local branch from being silently merged with itself.
		await runGit(checkout.path, [ 'fetch', '--no-tags', `https://github.com/${target.headRepo}.git`, `refs/heads/${target.headRef}` ], env);
		try {
			await runGit(checkout.path, [ 'merge', '--ff-only', 'FETCH_HEAD' ], env);
		}
		catch (error: any) {
			const reason = error?.message || 'the pull failed';
			throw new CheckoutConflictError(`Could not pull the latest ${target.headRef} into ${checkout.label}: ${reason}`, { cause : error });
		}

		await fetchRemoteBranch(checkout, 'origin', branch, this.authorization);
		try {
			await runGit(checkout.path, [ 'merge', '--no-edit', `origin/${branch}` ], env);
		}
		catch (error: any) {
			// A failed merge leaves the worktree mid-merge and nothing in PRism can finish or undo that,
			// so roll it back and let the conflicts be resolved in a real editor instead.
			await tryRunGit(checkout.path, [ 'merge', '--abort' ], env);
			const reason = error?.message || 'the merge failed';
			throw new CheckoutConflictError(`Could not merge origin/${branch} into ${target.headRef}: ${reason}`, { cause : error });
		}

		return this.fetchLocalPullRequestStatus(target, branch);
	}

	/**
	 * Once the bottom PR of a stack is squash-merged, the PRs above it still carry its original commits, which the
	 * squash replaced. Rebase each layer onto the new state of the layer below it — the first onto the merged base
	 * branch — and force-push it, so every remaining PR shows only its own changes again.
	 *
	 * `git replay` does the rebasing without a working tree, so no checkout is disturbed. A layer that conflicts,
	 * or that someone pushed to since the merge was planned, is left as it is, and so is everything above it.
	 */
	async restackPullRequests(rawRequest: RestackRequest): Promise<RestackResult[]> {
		const request = requireRestackRequest(rawRequest);
		const status  = await this.detectGitWorkspace();
		const repo    = request.repo.toLowerCase();
		const home    = status.checkouts.find(item => item.isMain && item.remoteRepos.includes(repo))
			|| status.checkouts.find(item => item.remoteRepos.includes(repo))
			|| status.checkouts[0];
		if (!home) {
			throw new BadRequestError(status.error || 'No Git checkout found to rebase the stack in');
		}

		const env     = await gitEnvWithGithubIdentity(home, this.authorization);
		const url     = `https://github.com/${request.repo}.git`;
		const scratch = (name: string) => `refs/heads/${RESTACK_REF_PREFIX}${name}`;
		for (const ref of [ request.baseRef, ...request.layers.map(layer => layer.headRef) ]) {
			await runGit(home.path, [ 'check-ref-format', '--branch', ref ], env);
		}

		// `git replay` only reports the new tip of a range that ends at a branch, so each layer is fetched into
		// a scratch branch of its own; they are all deleted again below.
		await runGit(home.path, [
			'fetch', '--no-tags', '--force', url,
			`refs/heads/${request.baseRef}:${scratch('base')}`,
			`refs/pull/${request.mergedNumber}/head:${scratch('merged')}`,
			...request.layers.map((layer, index) => `refs/heads/${layer.headRef}:${scratch(String(index))}`),
		], env);

		const results: RestackResult[] = [];
		const newTips: string[]        = [];
		try {
			for (const [ index, layer ] of request.layers.entries()) {
				const result: RestackResult = { number : layer.number, headRef : layer.headRef, status : 'skipped' };
				results.push(result);
				const parent = layer.parent >= 0 ? request.layers[layer.parent] : null;
				if (parent && !newTips[layer.parent]) {
					result.message = `#${parent.number} was not rebased`;
					continue;
				}

				const fetched = await runGit(home.path, [ 'rev-parse', scratch(String(index)) ], env);
				if (fetched !== layer.headSha) {
					result.status  = 'changed';
					result.message = `${layer.headRef} was pushed to after the merge started`;
					continue;
				}

				const onto     = parent ? newTips[layer.parent] : await runGit(home.path, [ 'rev-parse', scratch('base') ], env);
				const upstream = parent ? parent.headSha : request.mergedHeadSha;
				let replayed: string;
				try {
					replayed = await runGit(home.path, [ 'replay', '--onto', onto, `${upstream}..${scratch(String(index))}` ], env);
				}
				catch (error: any) {
					// `git replay` exits on a conflict without saying where, so find the commit and files it stopped at.
					const ontoRef  = parent ? parent.headRef : request.baseRef;
					const conflict = await describeReplayConflict(home.path, onto, upstream, layer.headSha, env);
					const stale    = (await tryRunGit(home.path, [ 'merge-base', '--is-ancestor', upstream, layer.headSha ], env)) === null;
					result.status  = 'conflict';
					result.message = [
						conflict
							? `${layer.headRef} conflicts with ${ontoRef} at ${conflict}.`
							: `${layer.headRef} conflicts with ${ontoRef}: ${error?.message || 'rebase failed'}.`,
						stale ? `It was never updated with the last push to ${parent ? parent.headRef : `#${request.mergedNumber}`}, which it has to be rebased past.` : '',
						`Rebase it by hand with: git fetch origin && git rebase --onto origin/${ontoRef} ${upstream.slice(0, 12)} ${layer.headRef}`,
					].filter(Boolean).join(' ');
					continue;
				}
				// A layer with no commits of its own has nothing to replay and simply moves to `onto`.
				const tip = replayed.split('\n').map(line => line.trim().split(/\s+/)).find(parts => parts[0] === 'update')?.[2] || onto;

				try {
					await runGit(home.path, [ 'push', `--force-with-lease=refs/heads/${layer.headRef}:${layer.headSha}`, url, `${tip}:refs/heads/${layer.headRef}` ], env);
				}
				catch (error: any) {
					result.status  = 'failed';
					result.message = `Could not push ${layer.headRef}: ${error?.message || 'push failed'}`;
					continue;
				}
				newTips[index] = tip;
				result.status  = 'rebased';
				result.newSha  = tip;
				result.message = await followLocalBranch(status.checkouts, home, layer.headRef, layer.headSha, tip, env);
			}
		}
		finally {
			const refs = await tryRunGit(home.path, [ 'for-each-ref', '--format=%(refname)', `refs/heads/${RESTACK_REF_PREFIX}` ], env);
			for (const ref of (refs || '').split('\n').filter(Boolean)) {
				await tryRunGit(home.path, [ 'update-ref', '-d', ref ], env);
			}
		}
		return results;
	}

	private async findCheckoutForTarget(rawTarget: CheckoutTarget): Promise<{ checkout: GitCheckout; target: Required<CheckoutTarget> }> {
		const target = GitService.requireCheckoutTarget(rawTarget);
		const status = await this.detectGitWorkspace();
		if (!status.checkouts.length) {
			throw new BadRequestError(status.error || 'No Git checkout found for this workspace');
		}
		const checkout = status.checkouts.find(item => matchesCheckout(item, target));
		if (!checkout) {
			throw new BadRequestError('Check out this pull request before reviewing local files');
		}
		return { checkout, target };
	}

	private async findCheckoutByPath(worktreePath: unknown): Promise<GitCheckout> {
		const status        = await this.detectGitWorkspace();
		const requestedPath = typeof worktreePath === 'string' ? resolve(worktreePath) : '';
		const checkout      = status.checkouts.find(item => item.path === requestedPath);
		if (!checkout) {
			throw new BadRequestError(status.error || 'Choose one of the detected worktree directories');
		}
		return checkout;
	}

}

export { CheckoutConflictError };

/** Every uncommitted change in a checkout, tracked and untracked, as a GitHub-style file list diffed against HEAD. */
async function listLocalChanges(checkout: GitCheckout): Promise<LocalPrFile[]> {
	const env     = gitEnv(checkout);
	const tracked = await listChangedTrackedFiles(checkout, 'HEAD', env);
	const files   = await Promise.all(tracked.map(async file => {
		const diffPaths = file.previous_filename ? [ file.previous_filename, file.filename ] : [ file.filename ];
		const statsRaw  = await runGit(checkout.path, [ 'diff', '--find-renames', '--numstat', 'HEAD', '--', ...diffPaths ], env, {
			trim : false,
		});
		const firstStats     = statsRaw.split('\n').find(Boolean);
		const [ adds, dels ] = firstStats?.split('\t') ?? [];
		const additions      = parseInt(adds ?? '', 10);
		const deletions      = parseInt(dels ?? '', 10);
		const patchRaw       = await runGit(checkout.path, [ 'diff', '--find-renames', '--unified=3', 'HEAD', '--', ...diffPaths ], env, {
			trim : false,
		});
		const hunkStart = patchRaw.indexOf('@@');
		const patch     = hunkStart < 0 ? undefined : patchRaw.slice(hunkStart).trimEnd();
		return {
			...file,
			sha       : '',
			additions : Number.isFinite(additions) ? additions : 0,
			deletions : Number.isFinite(deletions) ? deletions : 0,
			changes   : (Number.isFinite(additions) ? additions : 0) + (Number.isFinite(deletions) ? deletions : 0),
			...(patch ? { patch } : {}),
		};
	}));

	const seenPaths      = new Set(files.map(file => file.filename));
	const untrackedRaw   = await runGit(checkout.path, [ 'ls-files', '--others', '--exclude-standard', '-z' ], env, { trim : false });
	const untrackedPaths = untrackedRaw.split('\0').filter(Boolean);
	const untrackedFiles = await Promise.all(untrackedPaths.filter(path => !seenPaths.has(path)).map(async path => {
		const content = bufferToText(await readFile(resolveWorktreePath(checkout, path)).catch(() => null));
		let additions = 0;
		if (content) {
			additions = content.endsWith('\n') ? content.split('\n').length - 1 : content.split('\n').length;
		}
		return { sha : '', filename : path, status : 'added', additions, deletions : 0, changes : additions };
	}));

	return [ ...files, ...untrackedFiles ].sort((a, b) => a.filename.localeCompare(b.filename));
}

/** One changed file's HEAD version and its version on disk, base64 for renderable media and text otherwise. */
async function readLocalFileContent(checkout: GitCheckout, rawPath: unknown, rawPreviousPath: unknown, rawStatus: unknown): Promise<LocalPrFileContent> {
	const env = gitEnv(checkout);
	await runGit(checkout.path, [ 'cat-file', '-e', 'HEAD^{commit}' ], env);

	const path         = requireRelativePath(rawPath);
	const previousPath = typeof rawPreviousPath === 'string' && rawPreviousPath ? requireRelativePath(rawPreviousPath) : path;
	const status       = typeof rawStatus === 'string' ? rawStatus : '';
	const isMedia      = [ path, previousPath ].some(mediaPath => {
		const base = mediaPath.split('/').pop() ?? mediaPath;
		const dot  = base.lastIndexOf('.');
		return dot >= 0 && RENDERABLE_MEDIA_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
	});
	const decode = isMedia ? bufferToBase64 : bufferToText;

	const [ base, head ] = await Promise.all([
		status === 'added'
			? Promise.resolve(null)
			: runGit(checkout.path, [ 'show', `HEAD:${previousPath}` ], env, { encoding : 'buffer' }).then(decode).catch(() => null),
		status === 'removed'
			? Promise.resolve(null)
			: readFile(resolveWorktreePath(checkout, path)).then(decode).catch(() => null),
	]);
	return { base, head, encoding : isMedia ? 'base64' : 'text' };
}

async function listChangedTrackedFiles(checkout: GitCheckout, sha: string, env?: NodeJS.ProcessEnv): Promise<{ filename: string; status: string; previous_filename?: string }[]> {
	const raw    = await runGit(checkout.path, [ 'diff', '--name-status', '--find-renames', '-z', sha, '--' ], env, { trim : false });
	const tokens = raw.split('\0').filter(Boolean);
	const files: { filename: string; status: string; previous_filename?: string }[] = [];
	for (let i = 0; i < tokens.length;) {
		const code = tokens[i++];
		if (!code) {
			continue;
		}
		if (code.startsWith('R')) {
			const previous = tokens[i++];
			const current  = tokens[i++];
			if (previous && current) {
				files.push({ filename : current, previous_filename : previous, status : 'renamed' });
			}
			continue;
		}
		if (code.startsWith('C')) {
			const previous = tokens[i++];
			const current  = tokens[i++];
			if (previous && current) {
				files.push({ filename : current, previous_filename : previous, status : 'copied' });
			}
			continue;
		}
		const path = tokens[i++];
		if (!path) {
			continue;
		}
		let status = 'modified';
		switch (code[0]) {
			case 'A':
				status = 'added';
				break;
			case 'D':
				status = 'removed';
				break;
		}
		files.push({ filename : path, status });
	}
	return files;
}

/**
 * How many commits on a remote branch the checkout's HEAD is missing. Returns undefined rather than
 * throwing when the branch is unusable or unreachable: this only drives a button's label, and a PR is
 * still reviewable when the count cannot be worked out.
 */
async function countCommitsBehindRemoteBranch(checkout: GitCheckout, rawBranch: unknown, authorization: unknown): Promise<number | undefined> {
	const branch = typeof rawBranch === 'string' ? rawBranch.trim() : '';
	if (!branch || (await tryRunGit(checkout.path, [ 'check-ref-format', '--branch', branch ], gitEnv(checkout))) === null) {
		return undefined;
	}
	try {
		await fetchRemoteBranch(checkout, 'origin', branch, authorization);
	}
	catch {
		return undefined;
	}
	const raw   = await tryRunGit(checkout.path, [ 'rev-list', '--count', `HEAD..origin/${branch}` ], gitEnv(checkout));
	const count = parseInt(raw ?? '', 10);
	return Number.isFinite(count) ? count : undefined;
}

function requireRelativePath(rawPath: unknown): string {
	if (typeof rawPath !== 'string' || !rawPath) {
		throw new BadRequestError('Missing file path');
	}
	if (rawPath.includes('\0') || rawPath.startsWith('/') || rawPath.split('/').includes('..')) {
		throw new BadRequestError('Unsupported file path');
	}
	return rawPath;
}

function resolveWorktreePath(checkout: GitCheckout, path: string): string {
	const absolute = resolve(checkout.path, path);
	const rel      = relative(checkout.path, absolute);
	if (rel.startsWith('..') || rel === '..' || resolve(checkout.path, rel) !== absolute) {
		throw new BadRequestError('Unsupported file path');
	}
	return absolute;
}

const RENDERABLE_MEDIA_EXTENSIONS = new Set([
	'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'tiff', 'tif', 'pdf',
]);

function gitEnv(checkout: Pick<GitCheckout, 'gitDir' | 'workTree'>): NodeJS.ProcessEnv | undefined {
	if (!checkout.gitDir || !checkout.workTree) {
		return undefined;
	}
	return { ...process.env, GIT_DIR : checkout.gitDir, GIT_WORK_TREE : checkout.workTree };
}

function gitEnvWithGithubAuth(checkout: Pick<GitCheckout, 'gitDir' | 'workTree'>, authorization: unknown): NodeJS.ProcessEnv | undefined {
	const env   = gitEnv(checkout) || process.env;
	const token = typeof authorization === 'string' ? authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() : '';
	if (!token) {
		return env === process.env ? undefined : env;
	}
	const basicAuth = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
	return {
		...env,
		GIT_CONFIG_COUNT   : '1',
		GIT_CONFIG_KEY_0   : 'http.https://github.com/.extraheader',
		GIT_CONFIG_VALUE_0 : `Authorization: Basic ${basicAuth}`,
	};
}

async function gitEnvWithGithubIdentity(checkout: Pick<GitCheckout, 'gitDir' | 'workTree'>, authorization: unknown): Promise<NodeJS.ProcessEnv | undefined> {
	const env   = gitEnvWithGithubAuth(checkout, authorization) || process.env;
	const token = typeof authorization === 'string' ? authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '' : '';
	if (!token) {
		return env === process.env ? undefined : env;
	}
	const user = await fetchGithubUserForGitIdentity(token);
	return {
		...env,
		GIT_AUTHOR_NAME     : user.name,
		GIT_AUTHOR_EMAIL    : user.email,
		GIT_COMMITTER_NAME  : user.name,
		GIT_COMMITTER_EMAIL : user.email,
	};
}

async function fetchGithubUserForGitIdentity(token: string): Promise<{ name: string; email: string }> {
	const response = await fetch('https://api.github.com/user', {
		headers : {
			'Accept'        : 'application/vnd.github+json',
			'Authorization' : `Bearer ${token}`,
			'User-Agent'    : 'PRism',
		},
	});
	if (!response.ok) {
		throw new BadGatewayError(`Could not load GitHub user for git commit identity (${response.status})`);
	}
	const user  = await response.json() as { id?: number; login?: string; name?: string | null; email?: string | null };
	const login = typeof user.login === 'string' && user.login ? user.login : 'github-user';
	const name  = typeof user.name === 'string' && user.name.trim() ? user.name.trim() : login;
	const email = typeof user.email === 'string' && user.email.trim()
		? user.email.trim()
		: `${user.id || login}+${login}@users.noreply.github.com`;
	return { name, email };
}

/**
 * Fetch one branch from a named remote, going through an authenticated HTTPS URL rather than the remote
 * itself: the PRism container ships git without an ssh client, so a git@github.com remote cannot be
 * reached at all. The refspec still updates the remote-tracking ref so origin/<branch> stays usable.
 */
async function fetchRemoteBranch(checkout: GitCheckout, remote: string, branch: string, authorization: unknown): Promise<void> {
	const url    = await tryRunGit(checkout.path, [ 'remote', 'get-url', remote ], gitEnv(checkout));
	const repo   = url ? normalizeGithubRepo(url) : null;
	const source = repo ? `https://github.com/${repo}.git` : remote;
	await runGit(
		checkout.path,
		[ 'fetch', '--no-tags', source, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}` ],
		gitEnvWithGithubAuth(checkout, authorization)
	);
}

async function runGit(cwd: string, args: string[], env: NodeJS.ProcessEnv | undefined, options: GitRunBufferOptions): Promise<Buffer>;
async function runGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv, options?: GitRunTextOptions): Promise<string>;
async function runGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv, options: GitRunOptions = {}): Promise<string | Buffer> {
	const encoding  = options.encoding || 'utf8';
	const maxBuffer = options.maxBuffer || (encoding === 'buffer' ? 10 * 1024 * 1024 : 1024 * 1024);
	try {
		const { stdout } = await execFileAsync('git', [ '-c', 'safe.directory=*', '-C', cwd, ...args ], {
			timeout : 30_000,
			maxBuffer,
			env,
			encoding,
		});
		if (options.encoding === 'buffer') {
			return Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? ''));
		}
		const output = String(stdout ?? '');
		return options.trim === false ? output : output.trim();
	}
	catch (error: any) {
		const stderr = gitOutputToString(error.stderr).trim();
		const stdout = gitOutputToString(error.stdout).trim();
		const msg    = stderr || stdout || error.message || 'Git command failed';
		throw new BadRequestError(msg, { cause : error });
	}
}

function gitOutputToString(output: unknown): string {
	if (Buffer.isBuffer(output)) {
		return output.toString('utf8');
	}
	return typeof output === 'string' ? output : '';
}

async function tryRunGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string | null> {
	try {
		return await runGit(cwd, args, env);
	}
	catch {
		return null;
	}
}

function normalizeGithubRepo(url: string): string | null {
	const trimmed = url.trim().replace(/\.git$/, '').replace(/\/$/, '');
	const match   = trimmed.match(/github\.com[:/]([^/\s:]+)\/([^/\s]+)$/i);
	return !match ? null : `${match[1]}/${match[2]}`.toLowerCase();
}

async function resolveMountedWorktreeGitEnv(path: string, workspacePath: string): Promise<NodeJS.ProcessEnv | undefined> {
	const dotGitPath = resolve(path, '.git');
	const dotGitInfo = await stat(dotGitPath).catch(() => null);
	if (!dotGitInfo?.isFile()) {
		return undefined;
	}

	const dotGit = await readFile(dotGitPath, 'utf8').catch(() => '');
	const match  = dotGit.match(/^gitdir:\s*(.+)\s*$/m);
	if (!match) {
		return undefined;
	}

	const worktreeName = basename(match[1]);
	const children     = await readdir(workspacePath, { withFileTypes : true }).catch(() => []);
	for (const child of children) {
		if (!child.isDirectory()) {
			continue;
		}
		const candidate = resolve(workspacePath, child.name, '.git', 'worktrees', worktreeName);
		const info      = await stat(candidate).catch(() => null);
		if (info?.isDirectory()) {
			return { ...process.env, GIT_DIR : candidate, GIT_WORK_TREE : path };
		}
	}
	return undefined;
}

async function inspectCheckout(path: string, isMain: boolean, workspacePath: string): Promise<GitCheckout | null> {
	const translatedEnv = await resolveMountedWorktreeGitEnv(path, workspacePath);
	const topLevel      = await tryRunGit(path, [ 'rev-parse', '--show-toplevel' ], translatedEnv);
	if (!topLevel) {
		return null;
	}
	const checkoutPath                                 = resolve(topLevel);
	const env: NodeJS.ProcessEnv | undefined           = translatedEnv ? { ...translatedEnv, GIT_WORK_TREE : checkoutPath } : undefined;
	const [ branchRaw, headSha, dirtyRaw, remotesRaw ] = await Promise.all([
		tryRunGit(checkoutPath, [ 'branch', '--show-current' ], env),
		runGit(checkoutPath, [ 'rev-parse', 'HEAD' ], env),
		runGit(checkoutPath, [ 'status', '--porcelain' ], env, { trim : false }),
		tryRunGit(checkoutPath, [ 'remote', '-v' ], env),
	]);
	const remoteRepos = [
		...new Set(
			(remotesRaw || '')
				.split('\n')
				.map(line => line.split(/\s+/)[1] || '')
				.map(normalizeGithubRepo)
				.filter((repo): repo is string => Boolean(repo))
		),
	];
	const branch                         = branchRaw || 'HEAD';
	const divergenceRaw                  = branchRaw ? await tryRunGit(checkoutPath, [ 'rev-list', '--left-right', '--count', `origin/${branchRaw}...HEAD` ], env) : null;
	const { aheadCount, behindCount }    = parseDivergence(divergenceRaw);
	const { stagedCount, unstagedCount } = parseWorkingTreeCounts(dirtyRaw);
	return {
		path     : checkoutPath,
		label    : isMain ? 'main directory' : basename(checkoutPath),
		branch,
		headSha,
		aheadCount,
		behindCount,
		dirty    : stagedCount + unstagedCount > 0,
		stagedCount,
		unstagedCount,
		remoteRepos,
		isMain,
		gitDir   : env?.GIT_DIR,
		workTree : env?.GIT_WORK_TREE,
	};
}

function parseDivergence(raw: string | null): { aheadCount?: number; behindCount?: number } {
	if (!raw) {
		return {};
	}
	const [ behind, ahead ] = raw.split(/\s+/).map(value => parseInt(value, 10));
	return !Number.isFinite(ahead) || !Number.isFinite(behind) ? {} : { aheadCount : ahead, behindCount : behind };
}

/**
 * Count the files `git status --porcelain` reports as staged and as unstaged. Each line's first column is the
 * index status and the second is the working-tree status, so a file edited on both sides counts once for each;
 * untracked files (`??`) are unstaged only.
 */
function parseWorkingTreeCounts(raw: string): { stagedCount: number; unstagedCount: number } {
	let stagedCount   = 0;
	let unstagedCount = 0;
	for (const line of raw.split('\n')) {
		if (line.length < 2) {
			continue;
		}
		const [ index, workTree ] = line;
		if (index === '?') {
			unstagedCount++;
			continue;
		}
		if (index !== ' ') {
			stagedCount++;
		}
		if (workTree !== ' ') {
			unstagedCount++;
		}
	}
	return { stagedCount, unstagedCount };
}

function requireRestackRequest(raw: RestackRequest): RestackRequest {
	const repo          = typeof raw?.repo === 'string' ? raw.repo.trim() : '';
	const baseRef       = typeof raw?.baseRef === 'string' ? raw.baseRef.trim() : '';
	const mergedHeadSha = typeof raw?.mergedHeadSha === 'string' ? raw.mergedHeadSha.trim() : '';
	const mergedNumber  = Number(raw?.mergedNumber);
	if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
		throw new BadRequestError('Unsupported GitHub repository name');
	}
	if (!baseRef || !/^[0-9a-f]{40}$/i.test(mergedHeadSha) || !Number.isInteger(mergedNumber) || mergedNumber <= 0) {
		throw new BadRequestError('Missing details of the merged pull request');
	}
	const rawLayers = Array.isArray(raw?.layers) ? raw.layers : [];
	const layers    = rawLayers.map((layer, index) => {
		const parent = Number(layer?.parent);
		const item   = {
			number  : Number(layer?.number),
			headRef : typeof layer?.headRef === 'string' ? layer.headRef.trim() : '',
			headSha : typeof layer?.headSha === 'string' ? layer.headSha.trim() : '',
			parent  : Number.isInteger(parent) ? parent : -1,
		};
		// Parents come first, so a layer's new base is always settled before the layer itself is rebased.
		if (!Number.isInteger(item.number) || !item.headRef || !/^[0-9a-f]{40}$/i.test(item.headSha) || item.parent >= index || item.parent < -1) {
			throw new BadRequestError('Invalid stack layer');
		}
		return item;
	});
	return { repo, baseRef, mergedNumber, mergedHeadSha, layers };
}

/**
 * Keep the local copy of a rebased branch in step with GitHub: a clean worktree still at the old tip follows it to
 * the new one, and so does the branch itself when nothing has it checked out. Returns a note when a worktree with
 * changes or commits of its own had to be left behind.
 */
async function followLocalBranch(checkouts: GitCheckout[], home: GitCheckout, branch: string, oldSha: string, newSha: string, env?: NodeJS.ProcessEnv): Promise<string | undefined> {
	await tryRunGit(home.path, [ 'update-ref', `refs/remotes/origin/${branch}`, newSha ], env);
	const holders = checkouts.filter(checkout => checkout.branch === branch);
	if (!holders.length) {
		await tryRunGit(home.path, [ 'update-ref', `refs/heads/${branch}`, newSha, oldSha ], env);
		return undefined;
	}
	const left: string[] = [];
	for (const checkout of holders) {
		if (checkout.dirty || checkout.headSha !== oldSha) {
			left.push(checkout.label);
			continue;
		}
		if ((await tryRunGit(checkout.path, [ 'reset', '--hard', newSha ], gitEnv(checkout))) === null) {
			left.push(checkout.label);
		}
	}
	return left.length ? `${left.join(', ')} still ${left.length === 1 ? 'has' : 'have'} the old ${branch}; reset ${left.length === 1 ? 'it' : 'them'} to origin/${branch}` : undefined;
}

/**
 * Replay `upstream..tip` onto `onto` one commit at a time, without touching any ref, and describe the first commit
 * that does not apply cleanly: its short SHA, subject and conflicting files. Returns undefined when none conflicts.
 */
async function describeReplayConflict(cwd: string, onto: string, upstream: string, tip: string, env?: NodeJS.ProcessEnv): Promise<string | undefined> {
	const commitEnv = {
		...(env || process.env),
		GIT_AUTHOR_NAME     : env?.GIT_AUTHOR_NAME || 'PRism',
		GIT_AUTHOR_EMAIL    : env?.GIT_AUTHOR_EMAIL || 'prism@localhost',
		GIT_COMMITTER_NAME  : env?.GIT_COMMITTER_NAME || 'PRism',
		GIT_COMMITTER_EMAIL : env?.GIT_COMMITTER_EMAIL || 'prism@localhost',
	};
	const commits = (await tryRunGit(cwd, [ 'rev-list', '--reverse', '--parents', `${upstream}..${tip}` ], env) || '').split('\n').filter(Boolean);
	let base      = onto;
	for (const line of commits) {
		const [ commit, ...parents ] = line.split(' ');
		const subject                = await tryRunGit(cwd, [ 'log', '-1', '--format=%s', commit ], env);
		const label                  = `${commit.slice(0, 8)} “${subject}”`;
		if (parents.length !== 1) {
			return `${label}, a merge commit, which cannot be replayed`;
		}
		let tree: string;
		try {
			tree = await runGit(cwd, [ 'merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${parents[0]}`, base, commit ], env);
		}
		catch (error: any) {
			// A conflicted merge-tree exits 1 and lists the tree, then each conflicting file, on stdout.
			const files = gitOutputToString(error?.cause?.stdout).trim().split('\n').slice(1).filter(Boolean);
			return files.length ? `${label} in ${files.join(', ')}` : label;
		}
		const next = await tryRunGit(cwd, [ 'commit-tree', tree, '-p', base, '-m', subject || 'replay' ], commitEnv);
		if (!next) {
			return undefined;
		}
		base = next;
	}
	return undefined;
}

function matchesCheckout(checkout: GitCheckout, target: Required<CheckoutTarget>): boolean {
	const repo = target.headRepo.toLowerCase();
	return checkout.headSha === target.headSha || (checkout.branch === target.headRef && (checkout.remoteRepos.includes(repo) || checkout.remoteRepos.length === 0));
}

function mapToHostCheckoutPath(containerPath: string, workspaceDir: string, hostDir: string): string {
	const resolvedWorkspace = resolve(workspaceDir);
	const resolvedPath      = resolve(containerPath);
	const relativePath      = relative(resolvedWorkspace, resolvedPath);
	if (relativePath.startsWith('..') || resolve(resolvedWorkspace, relativePath) !== resolvedPath) {
		return resolvedPath;
	}
	return resolve(hostDir, relativePath);
}

export interface GitCheckout {
	path: string;
	hostPath?: string;
	label: string;
	branch: string;
	headSha: string;
	aheadCount?: number;
	behindCount?: number;
	dirty: boolean;
	stagedCount?: number;
	unstagedCount?: number;
	remoteRepos: string[];
	isMain: boolean;
	gitDir?: string;
	workTree?: string;
}

export interface GitWorkspaceStatus {
	workspaceDir: string;
	hostWorkspaceDir?: string;
	mode: 'none' | 'single' | 'worktree-parent';
	checkouts: GitCheckout[];
	error?: string;
}

export interface RestackRequest {
	/** The repository every layer lives in, as owner/name. */
	repo: string;
	/** Where the merged PR landed; the lowest remaining layers move onto it. */
	baseRef: string;
	mergedNumber: number;
	/** The merged PR's head before the merge; the lowest layers drop everything up to it. */
	mergedHeadSha: string;
	/** Parents before children. `parent` is the index of the layer below, or -1 for one that sat on the merged PR. */
	layers: RestackLayer[];
}

export interface RestackLayer {
	number: number;
	headRef: string;
	headSha: string;
	parent: number;
}

export interface RestackResult {
	number: number;
	headRef: string;
	status: 'rebased' | 'conflict' | 'changed' | 'failed' | 'skipped';
	newSha?: string;
	message?: string;
}

export interface CheckoutTarget {
	headRepo?: string;
	headRef?: string;
	headSha?: string;
}

export interface LocalPrFile {
	sha: string;
	filename: string;
	status: string;
	additions: number;
	deletions: number;
	changes: number;
	patch?: string;
	previous_filename?: string;
}

export interface LocalPrFileContent {
	base: string | null;
	head: string | null;
	encoding?: 'text' | 'base64';
}

export interface LocalPrStatus {
	hasLocalChanges: boolean;
	hasUnpushedCommits: boolean;
	aheadCount: number;
	checkoutPath: string;
	/** Commits on the repository's default branch that HEAD is missing; undefined when it could not be read. */
	behindDefaultBranchCount?: number;
}

interface GitRunTextOptions {
	encoding?: 'utf8';
	trim?: boolean;
	maxBuffer?: number;
}

interface GitRunBufferOptions {
	encoding: 'buffer';
	maxBuffer?: number;
}

type GitRunOptions = GitRunTextOptions | GitRunBufferOptions;
