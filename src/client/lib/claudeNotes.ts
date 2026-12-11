import type { CommentType } from '@/lib/api/githubClient';

const STORAGE_PREFIX  = 'prism:claudeNotes:';
const DESTINATION_KEY = 'prism:commentDestination';
const COMMENT_TYPES   = new Set<string>([ 'suggestion', 'change-required', 'question' ]);
const NOTE_SCOPES     = new Set<string>([ 'pr', 'file', 'lines' ]);
/** The skill that works through a sent group; it lives in `~/.claude/skills/pr-notes`. */
const SKILL_COMMAND = '/pr-notes';

/**
 * Review notes written for Claude instead of GitHub, held per pull request until they are sent as one group.
 * Unlike GitHub drafts they are not tied to the head commit: Claude's own commit moves the head, and notes written
 * after that still belong to the same PR.
 */
export function loadClaudeNotes(owner: string, repo: string, number: number): ClaudeNoteDraft[] {
	try {
		const raw    = localStorage.getItem(storageKey(owner, repo, number));
		const parsed = raw ? JSON.parse(raw) : [];
		return Array.isArray(parsed) ? parsed.filter(isClaudeNoteDraft) : [];
	}
	catch {
		return [];
	}
}

export function saveClaudeNotes(owner: string, repo: string, number: number, notes: ClaudeNoteDraft[]): void {
	try {
		if (notes.length) {
			localStorage.setItem(storageKey(owner, repo, number), JSON.stringify(notes));
		}
		else {
			localStorage.removeItem(storageKey(owner, repo, number));
		}
	}
	catch {
		// Storage can be full or blocked; the notes still live for this page.
	}
}

/** Where a new comment from the diff gutter goes: the last choice made, so the common case is one click. */
export function loadCommentDestination(): CommentDestination {
	try {
		return localStorage.getItem(DESTINATION_KEY) === 'claude' ? 'claude' : 'github';
	}
	catch {
		return 'github';
	}
}

export function saveCommentDestination(destination: CommentDestination): void {
	try {
		localStorage.setItem(DESTINATION_KEY, destination);
	}
	catch {
		// Only a convenience.
	}
}

export async function sendClaudeNotes(worktreePath: string, pr: ClaudeNotePr, notes: ClaudeNoteDraft[]): Promise<SentNoteGroup> {
	return postJson('/api/claude-notes/send', { worktreePath, pr, notes });
}

export async function fetchClaudeNoteGroups(worktreePath: string, prNumber: number): Promise<ClaudeNoteGroup[]> {
	return postJson('/api/claude-notes/groups', { worktreePath, prNumber });
}

/** What goes on the clipboard to paste into a Claude session in the worktree: the skill, pointed at the group's file. */
export function claudeNotesPrompt(file: string): string {
	return `${SKILL_COMMAND} ${file}`;
}

/**
 * Copies text that may still be on its way, such as a prompt that needs the server's answer first. Call it within the
 * click itself: the write starts there, while the browser still counts it as the reader's own action, and fills in
 * when the text arrives. A plain write after an `await` is refused once that moment has passed. False if it failed.
 */
export async function copyToClipboard(text: string | Promise<string>): Promise<boolean> {
	try {
		if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
			const blob = Promise.resolve(text).then(value => new Blob([ value ], { type : 'text/plain' }));
			await navigator.clipboard.write([ new ClipboardItem({ 'text/plain' : blob }) ]);
			return true;
		}
	}
	catch {
		// Some browsers take no promise in a ClipboardItem; try the plain write.
	}
	try {
		await navigator.clipboard.writeText(await text);
		return true;
	}
	catch {
		return false;
	}
}

export function isOpenGroup(group: ClaudeNoteGroup): boolean {
	return group.status === 'queued' || group.status === 'working';
}

/** A group's state in a few words, with progress while Claude is working. */
export function groupStatusLabel(group: ClaudeNoteGroup): string {
	switch (group.status) {
		case 'queued':
			return 'Waiting for Claude';
		case 'working':
			return `Working ${finishedNoteCount(group)}/${group.notes.length}`;
		case 'failed':
			return 'Failed';
		default:
			return 'Done';
	}
}

export function noteTypeLabel(type: CommentType): string {
	return NOTE_TYPE_LABELS[type] ?? type;
}

export function noteStatusLabel(status: ClaudeNoteStatus): string {
	return NOTE_STATUS_LABELS[status] ?? status;
}

/** Notes Claude has given an outcome, whatever it was. */
export function finishedNoteCount(group: ClaudeNoteGroup): number {
	return group.notes.filter(note => note.status !== 'queued' && note.status !== 'working').length;
}

/** Where a note points, in a few characters: `PR`, a file name, or `file.ts:12–18`. */
export function noteLocationLabel(note: Pick<ClaudeNoteDraft, 'scope' | 'path' | 'startLine' | 'line' | 'side'>): string {
	if (note.scope === 'pr' || !note.path) {
		return 'Whole PR';
	}
	const name = note.path.split('/').pop() || note.path;
	if (note.scope === 'file' || note.line == null) {
		return name;
	}
	const range = note.startLine != null && note.startLine !== note.line ? `${note.startLine}–${note.line}` : String(note.line);
	return `${name}:${range}${note.side === 'LEFT' ? ' (base)' : ''}`;
}

const NOTE_TYPE_LABELS: Record<CommentType, string> = {
	'suggestion'      : 'Suggestion',
	'change-required' : 'Change',
	'question'        : 'Question',
};

const NOTE_STATUS_LABELS: Record<ClaudeNoteStatus, string> = {
	queued   : 'Queued',
	working  : 'Working',
	applied  : 'Applied',
	declined : 'Declined',
	answered : 'Answered',
	failed   : 'Failed',
};

function storageKey(owner: string, repo: string, number: number): string {
	return `${STORAGE_PREFIX}${owner}:${repo}:${number}`;
}

function isClaudeNoteDraft(x: any): x is ClaudeNoteDraft {
	return Boolean(x) && typeof x.id === 'string' && NOTE_SCOPES.has(x.scope) && COMMENT_TYPES.has(x.type) && typeof x.body === 'string';
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
	const response = await fetch(url, {
		method  : 'POST',
		headers : { 'Content-Type' : 'application/json' },
		body    : JSON.stringify(body),
	});
	const json = await response.json().catch(() => ({}) as any);
	if (!response.ok) {
		throw new Error(typeof json.error === 'string' ? json.error : `Request failed: ${response.status}`);
	}
	return json;
}

export type CommentDestination = 'github' | 'claude';
export type ClaudeNoteScope    = 'pr' | 'file' | 'lines';

export interface ClaudeNoteDraft {
	id: string;
	scope: ClaudeNoteScope;
	type: CommentType;
	body: string;
	path?: string;
	side?: 'LEFT' | 'RIGHT';
	startLine?: number;
	line?: number;
	/** The selected lines as they read when the note was written. */
	code?: string;
}

export interface ClaudeNotePr {
	owner: string;
	repo: string;
	number: number;
	title: string;
	url: string;
	headRef: string;
	headSha: string;
}

export type ClaudeNoteStatus = 'queued' | 'working' | 'applied' | 'declined' | 'answered' | 'failed';

export interface ClaudeNote extends ClaudeNoteDraft {
	status: ClaudeNoteStatus;
	reply?: string;
}

export interface ClaudeNoteGroup {
	id: string;
	createdAt: string;
	status: 'queued' | 'working' | 'done' | 'failed';
	notes: ClaudeNote[];
	commit?: string;
	pushed?: boolean;
	summary?: string;
}

export interface SentNoteGroup {
	group: ClaudeNoteGroup;
	file: string;
}
