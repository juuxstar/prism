import { randomUUID } from 'crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'fs/promises';
import { join }       from 'path';

import type { GitCheckout }           from './GitService.js';
import { GitService }                 from './GitService.js';
import { BadRequestError, HttpError } from './httpErrors.js';

/** Inside the worktree, so the session Claude runs there reads the notes by a relative path. */
const NOTES_DIR          = '.prism';
const GROUPS_SUBDIR      = 'review';
const FORMAT_VERSION     = 1;
const MAX_NOTES          = 100;
const MAX_BODY_CHARS     = 8000;
const MAX_CODE_CHARS     = 20_000;
const GROUP_ID_PATTERN   = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID_PATTERN = /^local_[0-9a-f-]{36}$/i;
const NOTE_SCOPES        = new Set([ 'pr', 'file', 'lines' ]);
const NOTE_TYPES         = new Set([ 'suggestion', 'change-required', 'question' ]);
const OPEN_STATUSES      = new Set([ 'queued', 'working' ]);

/**
 * Review notes meant for Claude rather than GitHub. Sending a batch of them writes one group file into the PR's
 * worktree, which the `pr-notes` skill works through and writes each note's outcome back into; PRism reads the
 * same file to show that progress. Nothing here talks to Claude itself.
 */
export class ClaudeNotesService {

	private gitService: GitService;
	private desktopSessionsDir?: string;

	constructor(gitService: GitService, desktopSessionsDir?: string) {
		this.gitService         = gitService;
		this.desktopSessionsDir = desktopSessionsDir;
	}

	async sendGroup(rawWorktreePath: unknown, rawPr: unknown, rawNotes: unknown): Promise<SentNoteGroup> {
		const checkout = await this.requireCheckout(rawWorktreePath);
		const pr       = requirePr(rawPr);
		const notes    = requireNotes(rawNotes);

		// One commit for the whole group can only hold Claude's own edits if the worktree starts out clean.
		if (checkout.dirty) {
			throw new HttpError(409, `${checkout.label} has uncommitted changes. Commit or discard them first, so Claude's commit holds only its own edits.`);
		}
		if (checkout.branch !== pr.headRef) {
			throw new HttpError(409, `${checkout.label} is on ${checkout.branch || 'a detached HEAD'}, not ${pr.headRef}.`);
		}
		if (checkout.headSha !== pr.headSha) {
			throw new HttpError(409, `${checkout.label} is not at the PR's head commit. Pull it first, so the notes' line numbers match.`);
		}
		const open = (await this.readGroups(checkout, pr.number)).find(group => OPEN_STATUSES.has(group.status));
		if (open) {
			throw new HttpError(409, 'Claude is still working on the last group of notes for this PR. Send these once it is done.');
		}

		const group: ClaudeNoteGroup = {
			version   : FORMAT_VERSION,
			id        : randomUUID(),
			createdAt : new Date().toISOString(),
			status    : 'queued',
			pr,
			notes     : notes.map(note => ({ ...note, status : 'queued' as const })),
		};
		const dir = await ensureGroupsDir(checkout);
		await writeJsonAtomic(join(dir, `${group.id}.json`), group);

		return {
			group,
			file     : `${NOTES_DIR}/${GROUPS_SUBDIR}/${group.id}.json`,
			hostPath : checkout.hostPath || checkout.path,
			session  : await this.findDesktopSession(checkout.hostPath || checkout.path),
		};
	}

	/** Newest first. A worktree notes were never sent to has no groups, which is not an error. */
	async listGroups(rawWorktreePath: unknown, rawPrNumber: unknown): Promise<ClaudeNoteGroup[]> {
		const checkout = await this.requireCheckout(rawWorktreePath);
		const number   = Number(rawPrNumber);
		if (!Number.isInteger(number) || number <= 0) {
			throw new BadRequestError('prNumber is required');
		}
		return this.readGroups(checkout, number);
	}

	private async readGroups(checkout: GitCheckout, prNumber: number): Promise<ClaudeNoteGroup[]> {
		const dir = join(checkout.path, NOTES_DIR, GROUPS_SUBDIR);
		let names: string[];
		try {
			names = await readdir(dir);
		}
		catch (error: any) {
			if (error?.code === 'ENOENT') {
				return [];
			}
			throw error;
		}
		const groups = await Promise.all(names
			.filter(name => name.endsWith('.json') && GROUP_ID_PATTERN.test(name.slice(0, -'.json'.length)))
			.map(async name => {
				try {
					return JSON.parse(await readFile(join(dir, name), 'utf8')) as ClaudeNoteGroup;
				}
				catch {
					// Claude may be mid-write; the next poll reads it whole.
					return null;
				}
			}));
		return groups
			.filter((group): group is ClaudeNoteGroup => group !== null && group.pr?.number === prNumber && Array.isArray(group.notes))
			.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
	}

	/**
	 * The Claude desktop app's most recently active Code session in this folder, read from the per-session records it
	 * keeps under its Application Support folder (mounted read-only). That format is the app's own and undocumented, so
	 * anything unreadable means "no session" and the caller starts a new one.
	 */
	private async findDesktopSession(hostPath: string): Promise<DesktopSession | null> {
		if (!this.desktopSessionsDir) {
			return null;
		}
		let best: DesktopSession & { lastActivityAt: number } | null = null;
		for (const file of await listSessionRecords(this.desktopSessionsDir)) {
			try {
				const record = JSON.parse(await readFile(file, 'utf8'));
				if (record?.cwd !== hostPath || record.isArchived || typeof record.sessionId !== 'string' || !SESSION_ID_PATTERN.test(record.sessionId)) {
					continue;
				}
				const lastActivityAt = Number(record.lastActivityAt) || 0;
				if (!best || lastActivityAt > best.lastActivityAt) {
					best = { id : record.sessionId, title : typeof record.title === 'string' ? record.title : '', lastActivityAt };
				}
			}
			catch {
				// A record being rewritten, or one in a shape this does not know, is skipped.
			}
		}
		return best ? { id : best.id, title : best.title } : null;
	}

	/** Only detected checkouts are accepted, so a request can never write outside a worktree PRism already lists. */
	private async requireCheckout(rawWorktreePath: unknown): Promise<GitCheckout> {
		if (typeof rawWorktreePath !== 'string' || !rawWorktreePath) {
			throw new BadRequestError('worktreePath is required');
		}
		const status   = this.gitService.serializeGitWorkspaceStatus(await this.gitService.detectGitWorkspace());
		const checkout = status.checkouts.find(item => item.path === rawWorktreePath);
		if (!checkout) {
			throw new HttpError(404, 'Worktree not found');
		}
		return checkout;
	}

}

/** `.prism/.gitignore` ignores the folder itself, so the notes never show as changes or reach a commit. */
async function ensureGroupsDir(checkout: GitCheckout): Promise<string> {
	const root = join(checkout.path, NOTES_DIR);
	const dir  = join(root, GROUPS_SUBDIR);
	await mkdir(dir, { recursive : true });
	await writeFile(join(root, '.gitignore'), '*\n');
	return dir;
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
	const temp = `${file}.${process.pid}.tmp`;
	await writeFile(temp, `${JSON.stringify(value, null, '\t')}\n`);
	await rename(temp, file);
}

/** `<account>/<org>/local_<id>.json`; deleted sessions are kept under a `deleted_` prefix and skipped. */
async function listSessionRecords(root: string): Promise<string[]> {
	const files: string[] = [];
	const accounts        = await readdir(root, { withFileTypes : true }).catch(() => []);
	for (const account of accounts.filter(entry => entry.isDirectory())) {
		const orgs = await readdir(join(root, account.name), { withFileTypes : true }).catch(() => []);
		for (const org of orgs.filter(entry => entry.isDirectory())) {
			const names = await readdir(join(root, account.name, org.name)).catch(() => []);
			files.push(...names.filter(name => name.startsWith('local_') && name.endsWith('.json')).map(name => join(root, account.name, org.name, name)));
		}
	}
	return files;
}

function requirePr(raw: any): ClaudeNoteGroup['pr'] {
	const pr = {
		owner   : typeof raw?.owner === 'string' ? raw.owner.trim() : '',
		repo    : typeof raw?.repo === 'string' ? raw.repo.trim() : '',
		number  : Number(raw?.number),
		title   : typeof raw?.title === 'string' ? raw.title.slice(0, 500) : '',
		url     : typeof raw?.url === 'string' ? raw.url.slice(0, 500) : '',
		headRef : typeof raw?.headRef === 'string' ? raw.headRef.trim() : '',
		headSha : typeof raw?.headSha === 'string' ? raw.headSha.trim() : '',
	};
	if (!pr.owner || !pr.repo || !Number.isInteger(pr.number) || pr.number <= 0 || !pr.headRef || !/^[0-9a-f]{40}$/i.test(pr.headSha)) {
		throw new BadRequestError('Missing pull request details');
	}
	return pr;
}

function requireNotes(raw: unknown): ClaudeNoteInput[] {
	if (!Array.isArray(raw) || !raw.length) {
		throw new BadRequestError('There are no notes to send');
	}
	if (raw.length > MAX_NOTES) {
		throw new BadRequestError(`Send at most ${MAX_NOTES} notes at once`);
	}
	return raw.map((item: any): ClaudeNoteInput => {
		const scope = String(item?.scope);
		const type  = String(item?.type);
		const body  = typeof item?.body === 'string' ? item.body.trim() : '';
		if (!NOTE_SCOPES.has(scope) || !NOTE_TYPES.has(type) || !body || body.length > MAX_BODY_CHARS) {
			throw new BadRequestError('A note is missing its scope, type or text');
		}
		const note: ClaudeNoteInput = {
			id    : typeof item.id === 'string' && item.id ? item.id.slice(0, 64) : randomUUID(),
			scope : scope as ClaudeNoteInput['scope'],
			type  : type as ClaudeNoteInput['type'],
			body,
		};
		if (scope === 'pr') {
			return note;
		}
		const path = typeof item.path === 'string' ? item.path : '';
		if (!path || path.startsWith('/') || path.includes('\0') || path.split('/').includes('..')) {
			throw new BadRequestError('A note names an unsupported file path');
		}
		note.path = path;
		if (scope === 'file') {
			return note;
		}
		const startLine = Number(item.startLine);
		const line      = Number(item.line);
		if (!Number.isInteger(startLine) || !Number.isInteger(line) || startLine < 1 || line < startLine || (item.side !== 'LEFT' && item.side !== 'RIGHT')) {
			throw new BadRequestError('A line note has an invalid line range');
		}
		note.side      = item.side;
		note.startLine = startLine;
		note.line      = line;
		note.code      = typeof item.code === 'string' ? item.code.slice(0, MAX_CODE_CHARS) : '';
		return note;
	});
}

export interface ClaudeNoteInput {
	id: string;
	scope: 'pr' | 'file' | 'lines';
	type: 'suggestion' | 'change-required' | 'question';
	body: string;
	path?: string;
	/** LEFT is the PR's base version of the file, RIGHT its head version. */
	side?: 'LEFT' | 'RIGHT';
	startLine?: number;
	line?: number;
	/** The selected lines as they read when the note was written, for finding them again if they moved. */
	code?: string;
}

export interface ClaudeNote extends ClaudeNoteInput {
	status: 'queued' | 'working' | 'applied' | 'declined' | 'answered' | 'failed';
	/** Claude's answer, or why it declined or could not apply the note. */
	reply?: string;
}

export interface ClaudeNoteGroup {
	version: number;
	id: string;
	createdAt: string;
	status: 'queued' | 'working' | 'done' | 'failed';
	pr: { owner: string; repo: string; number: number; title: string; url: string; headRef: string; headSha: string };
	notes: ClaudeNote[];
	commit?: string;
	pushed?: boolean;
	summary?: string;
}

export interface DesktopSession {
	id: string;
	title: string;
}

export interface SentNoteGroup {
	group: ClaudeNoteGroup;
	/** Relative to the worktree. */
	file: string;
	hostPath: string;
	session: DesktopSession | null;
}
