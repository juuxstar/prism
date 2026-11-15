<template>
	<div class="claude-tray u-relative u-flex-shrink-0" ref="root">
		<button
			type="button"
			class="claude-tray-trigger u-inline-flex u-items-center u-gap-1-5 u-cursor-pointer u-whitespace-nowrap"
			:class="{ 'has-notes' : notes.length, working : openGroup }"
			:aria-expanded="open ? 'true' : 'false'"
			aria-haspopup="dialog"
			:title="triggerTitle"
			@click="toggle"
		>
			<span v-if="openGroup" class="async-loader"></span>
			<span>Claude</span>
			<span v-if="notes.length" class="claude-tray-count u-fs-11 u-fw-700">{{ notes.length }}</span>
		</button>

		<div v-if="open" class="claude-tray-panel u-absolute u-flex u-flex-col" ref="panel" role="dialog" aria-label="Notes for Claude" @click.stop>
			<div class="claude-tray-section">
				<div class="claude-tray-heading u-flex u-items-center u-justify-between u-mb-2">
					<span class="u-fs-11 u-fw-700 u-uppercase u-text-tertiary">Notes for Claude</span>
					<button v-if="notes.length" type="button" class="claude-tray-link u-fs-11" @click="discardAll">Discard all</button>
				</div>

				<p v-if="!notes.length" class="claude-tray-empty u-fs-12 u-text-tertiary u-m-0 u-mb-2">
					Click a line number in the diff and switch the comment to Claude. Shift-click a second line number to note a range. Or note the whole PR or file below.
				</p>

				<ul v-else class="claude-tray-notes u-m-0 u-p-0">
					<li v-for="note in notes" :key="note.id" class="claude-tray-note">
						<div class="u-flex u-items-center u-gap-1-5 u-mb-1">
							<span class="claude-tray-type u-fs-10 u-fw-700" :class="'type-' + note.type">{{ typeLabel(note.type) }}</span>
							<span class="u-fs-11 u-text-secondary u-truncate u-min-w-0" :title="note.path || ''">{{ locationLabel(note) }}</span>
							<span class="u-ml-auto u-flex u-gap-1 u-flex-shrink-0">
								<button type="button" class="claude-tray-link u-fs-11" @click="startEdit(note)">Edit</button>
								<button type="button" class="claude-tray-link claude-tray-link-danger u-fs-11" @click="$emit('remove-note', note.id)">Delete</button>
							</span>
						</div>
						<template v-if="editingId === note.id">
							<textarea v-model="editBody" class="claude-tray-textarea" rows="3" @keydown.meta.enter="saveEdit(note)" @keydown.ctrl.enter="saveEdit(note)"></textarea>
							<div class="u-flex u-justify-end u-gap-1-5 u-mt-1">
								<button type="button" class="claude-tray-btn" @click="editingId = ''">Cancel</button>
								<button type="button" class="claude-tray-btn claude-tray-btn-primary" :disabled="!editBody.trim()" @click="saveEdit(note)">Save</button>
							</div>
						</template>
						<p v-else class="claude-tray-body u-fs-12 u-m-0">{{ note.body }}</p>
					</li>
				</ul>

				<div class="claude-tray-add u-mt-2">
					<div class="u-flex u-items-center u-gap-1 u-mb-1-5 u-flex-wrap">
						<button
							v-for="option in scopeOptions"
							:key="option.value"
							type="button"
							class="claude-tray-pill"
							:class="{ active : newScope === option.value }"
							:disabled="option.disabled"
							:title="option.title"
							@click="newScope = option.value"
						>{{ option.label }}</button>
						<span class="u-ml-auto"></span>
						<button
							v-for="t in commentTypes"
							:key="t.value"
							type="button"
							class="claude-tray-pill"
							:class="{ active : newType === t.value }"
							@click="newType = t.value"
						>{{ t.label }}</button>
					</div>
					<textarea
						v-model="newBody"
						class="claude-tray-textarea"
						rows="2"
						:placeholder="newScope === 'file' ? 'A note about this whole file...' : 'A note about the whole PR...'"
						@keydown.meta.enter="addNote"
						@keydown.ctrl.enter="addNote"
					></textarea>
					<div class="u-flex u-justify-end u-mt-1">
						<button type="button" class="claude-tray-btn" :disabled="!newBody.trim()" @click="addNote">Add note</button>
					</div>
				</div>
			</div>

			<div class="claude-tray-section claude-tray-send">
				<button
					type="button"
					class="claude-tray-btn claude-tray-btn-primary u-w-full u-inline-flex u-items-center u-justify-center u-gap-1-5"
					:disabled="!canSend"
					@click="send"
				>
					<span v-if="sending" class="async-loader"></span>
					{{ notes.length ? `Send ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} to Claude` : 'Send to Claude' }}
				</button>
				<p v-if="sendBlockedReason" class="u-fs-11 u-text-tertiary u-m-0 u-mt-1-5">{{ sendBlockedReason }}</p>
				<p v-if="error" class="claude-tray-error u-fs-12 u-m-0 u-mt-1-5" role="alert">{{ error }}</p>
				<div v-if="handoff" class="claude-tray-handoff u-fs-12 u-mt-2" role="status">
					<p class="u-m-0">{{ handoff.message }}</p>
					<div class="u-flex u-items-center u-gap-1-5 u-mt-1-5">
						<code class="claude-tray-prompt u-truncate u-min-w-0 u-flex-1">{{ handoff.prompt }}</code>
						<button type="button" class="claude-tray-btn" @click="copyPrompt(handoff.prompt)">{{ copied ? 'Copied' : 'Copy' }}</button>
						<button type="button" class="claude-tray-btn" @click="openLink(handoff.link)">Open again</button>
					</div>
				</div>
			</div>

			<div v-if="visibleGroups.length" class="claude-tray-section claude-tray-groups">
				<div v-for="group in visibleGroups" :key="group.id" class="claude-tray-group">
					<div class="u-flex u-items-center u-gap-1-5 u-mb-1-5">
						<span class="claude-tray-status u-fs-10 u-fw-700" :class="'status-' + group.status">{{ groupStatusLabel(group) }}</span>
						<span class="u-fs-11 u-text-tertiary">Sent {{ timeAgo(group.createdAt) }}</span>
						<span v-if="group.commit" class="u-fs-11 u-text-tertiary u-ml-auto u-font-mono" :title="group.commit">
							{{ group.commit.slice(0, 7) }}{{ group.pushed ? ' pushed' : ' not pushed' }}
						</span>
					</div>
					<p v-if="group.summary" class="u-fs-12 u-text-secondary u-m-0 u-mb-1-5">{{ group.summary }}</p>
					<ul class="u-m-0 u-p-0">
						<li v-for="note in group.notes" :key="note.id" class="claude-tray-sent-note">
							<div class="u-flex u-items-center u-gap-1-5">
								<span class="claude-tray-status u-fs-10 u-fw-700" :class="'status-' + note.status">{{ noteStatusLabel(note.status) }}</span>
								<span class="u-fs-11 u-text-secondary u-truncate u-min-w-0" :title="note.body">{{ locationLabel(note) }} &middot; {{ note.body }}</span>
							</div>
							<p v-if="note.reply" class="claude-tray-reply u-fs-12 u-m-0 u-mt-1">{{ note.reply }}</p>
						</li>
					</ul>
				</div>
			</div>
		</div>
	</div>
</template>

<script lang="ts">
import type { PullRequestCheckoutState } from '@/lib/api/gitCheckoutClient';
import type { CommentType }              from '@/lib/api/githubClient';
import type { ClaudeNote, ClaudeNoteDraft, ClaudeNoteGroup, ClaudeNoteScope, ClaudeNoteStatus } from '@/lib/claudeNotes';
import {
	claudeNotesPrompt, desktopSessionLink, fetchClaudeNoteGroups, isOpenGroup, newDesktopSessionLink, noteLocationLabel, sendClaudeNotes
} from '@/lib/claudeNotes';
import { timeAgo } from '@/lib/utils';

import { Component, Prop, Vue, Watch } from 'vue-facing-decorator';

/** How often a group Claude is still working on is read back from the worktree. */
const POLL_MS = 3000;
/** Finished groups shown under the open ones; older ones stay in the worktree's `.prism/review` folder. */
const FINISHED_GROUPS_SHOWN = 2;

/**
 * Collects review notes for Claude and hands them to the Claude desktop app as one group: the group goes into the PR's
 * worktree as a file, and the app is opened on the worktree's latest Code session with the prompt on the clipboard, or
 * on a new session with the prompt typed in. Then it follows the file as Claude marks each note done.
 */
@Component({ emits : [ 'add-note', 'edit-note', 'remove-note', 'clear-notes', 'group-finished' ] })
export default class ClaudeNotesTray extends Vue {

	@Prop({ required : true }) readonly notes!: ClaudeNoteDraft[];
	@Prop({ required : true }) readonly pr!: any;
	@Prop({ required : true }) readonly owner!: string;
	@Prop({ required : true }) readonly repo!: string;
	@Prop({ required : true }) readonly prNumber!: number;
	@Prop({ default : null }) readonly checkoutState!: PullRequestCheckoutState | null;
	/** The file open on the PR Files tab, which a file note is about; null on other tabs. */
	@Prop({ default : null }) readonly currentFilePath!: string | null;

	readonly timeAgo = timeAgo;
	readonly commentTypes = [
		{ value : 'suggestion' as CommentType, label : 'Suggestion' },
		{ value : 'change-required' as CommentType, label : 'Change' },
		{ value : 'question' as CommentType, label : 'Question' },
	];

	open                      = false;
	newBody                   = '';
	newType: CommentType      = 'change-required';
	newScope: ClaudeNoteScope = 'pr';
	editingId                 = '';
	editBody                  = '';
	sending                   = false;
	error                     = '';
	copied                    = false;
	groups: ClaudeNoteGroup[] = [];
	handoff: { message: string; prompt: string; link: string } | null = null;

	private _pollTimer: ReturnType<typeof setTimeout> | null       = null;
	private _onDocumentClick: ((event: MouseEvent) => void) | null = null;
	private _onKeydown: ((event: KeyboardEvent) => void) | null    = null;

	get worktreePath(): string {
		return this.checkoutState?.path || '';
	}

	get openGroup(): ClaudeNoteGroup | null {
		return this.groups.find(isOpenGroup) ?? null;
	}

	get visibleGroups(): ClaudeNoteGroup[] {
		const open     = this.groups.filter(isOpenGroup);
		const finished = this.groups.filter(group => !isOpenGroup(group)).slice(0, FINISHED_GROUPS_SHOWN);
		return [ ...open, ...finished ];
	}

	get scopeOptions(): { value: ClaudeNoteScope; label: string; disabled: boolean; title: string }[] {
		const file = this.currentFilePath;
		return [
			{ value : 'pr', label : 'Whole PR', disabled : false, title : 'A note about the pull request as a whole' },
			{
				value    : 'file',
				label    : file ? `File: ${file.split('/').pop()}` : 'This file',
				disabled : !file,
				title    : file || 'Open a file on the PR Files tab to note it as a whole',
			},
		];
	}

	get sendBlockedReason(): string {
		if (!this.checkoutState) {
			return 'Check this PR out into a worktree first. Claude works in that worktree.';
		}
		if (!this.checkoutState.shaMatches) {
			return `${this.checkoutState.label} is behind the PR's head. Pull it first.`;
		}
		if (!this.checkoutState.hostPath) {
			return 'PRism does not know where the worktree is on your Mac (PRISM_CHECKOUT_HOST_DIR is unset).';
		}
		return this.openGroup ? 'Claude is still working on the last group. Send these once it is done.' : '';
	}

	get canSend(): boolean {
		return this.notes.length > 0 && !this.sending && !this.sendBlockedReason;
	}

	get triggerTitle(): string {
		if (this.openGroup) {
			return 'Claude is working on your notes';
		}
		return this.notes.length ? `${this.notes.length} notes for Claude, not sent yet` : 'Notes for Claude';
	}

	@Watch('worktreePath', { immediate : true })
	onWorktreeChanged() {
		this.groups = [];
		void this.refreshGroups();
	}

	@Watch('currentFilePath')
	onCurrentFileChanged(path: string | null) {
		if (!path && this.newScope === 'file') {
			this.newScope = 'pr';
		}
	}

	mounted() {
		this._onDocumentClick = (event: MouseEvent) => {
			const root = this.$refs.root as HTMLElement | undefined;
			if (this.open && root && !root.contains(event.target as Node)) {
				this.open = false;
			}
		};
		this._onKeydown = (event: KeyboardEvent) => {
			if (event.key === 'Escape' && this.open) {
				this.open = false;
			}
		};
		document.addEventListener('click', this._onDocumentClick);
		document.addEventListener('keydown', this._onKeydown);
	}

	beforeUnmount() {
		this.stopPolling();
		if (this._onDocumentClick) {
			document.removeEventListener('click', this._onDocumentClick);
		}
		if (this._onKeydown) {
			document.removeEventListener('keydown', this._onKeydown);
		}
	}

	toggle() {
		this.open = !this.open;
		if (this.open) {
			this.error = '';
			if (this.currentFilePath && this.newScope === 'pr' && !this.newBody) {
				this.newScope = 'file';
			}
			void this.refreshGroups();
		}
	}

	typeLabel(type: CommentType): string {
		return TYPE_LABELS[type];
	}

	locationLabel(note: ClaudeNoteDraft): string {
		return noteLocationLabel(note);
	}

	groupStatusLabel(group: ClaudeNoteGroup): string {
		const done = group.notes.filter(note => !OPEN_NOTE_STATUSES.has(note.status)).length;
		switch (group.status) {
			case 'queued':
				return 'Waiting for Claude';
			case 'working':
				return `Working ${done}/${group.notes.length}`;
			case 'failed':
				return 'Failed';
			default:
				return 'Done';
		}
	}

	noteStatusLabel(status: ClaudeNoteStatus): string {
		return NOTE_STATUS_LABELS[status] ?? status;
	}

	addNote() {
		const body = this.newBody.trim();
		if (!body) {
			return;
		}
		const note: ClaudeNoteDraft = { id : crypto.randomUUID(), scope : this.newScope, type : this.newType, body };
		if (this.newScope === 'file' && this.currentFilePath) {
			note.path = this.currentFilePath;
		}
		this.$emit('add-note', note);
		this.newBody = '';
	}

	startEdit(note: ClaudeNoteDraft) {
		this.editingId = note.id;
		this.editBody  = note.body;
	}

	saveEdit(note: ClaudeNoteDraft) {
		if (!this.editBody.trim()) {
			return;
		}
		this.$emit('edit-note', { ...note, body : this.editBody.trim() });
		this.editingId = '';
	}

	discardAll() {
		this.$emit('clear-notes');
		this.editingId = '';
	}

	async send() {
		const checkout = this.checkoutState;
		if (!this.canSend || !checkout?.hostPath) {
			return;
		}
		this.sending = true;
		this.error   = '';
		this.handoff = null;
		try {
			const sent = await sendClaudeNotes(checkout.path, {
				owner   : this.owner,
				repo    : this.repo,
				number  : this.prNumber,
				title   : this.pr?.title || '',
				url     : this.pr?.html_url || '',
				headRef : this.pr?.head?.ref || '',
				headSha : this.pr?.head?.sha || '',
			}, this.notes);
			const prompt = claudeNotesPrompt(sent.file);
			const copied = await writeClipboard(prompt);
			if (sent.session) {
				const name   = sent.session.title ? `"${sent.session.title}"` : "the worktree's latest session";
				this.handoff = {
					prompt,
					link    : desktopSessionLink(sent.session.id),
					message : copied
						? `The prompt is on your clipboard. Paste it into ${name} in Claude and press Enter.`
						: `Copy the prompt below, paste it into ${name} in Claude and press Enter.`,
				};
			}
			else {
				this.handoff = {
					prompt,
					link    : newDesktopSessionLink(sent.hostPath, prompt),
					message : `${checkout.label} has no Claude session yet, so a new one opens with the prompt typed in. Press Enter there.`,
				};
			}
			this.openLink(this.handoff.link);
			this.groups = [ sent.group, ...this.groups.filter(group => group.id !== sent.group.id) ];
			this.$emit('clear-notes');
			this.schedulePoll();
		}
		catch (e: any) {
			this.error = e?.message || 'Could not send the notes';
		}
		finally {
			this.sending = false;
		}
	}

	openLink(link: string) {
		// A custom scheme hands off to the app; the page itself does not navigate.
		window.location.href = link;
	}

	async copyPrompt(prompt: string) {
		this.copied = await writeClipboard(prompt);
		setTimeout(() => {
			this.copied = false;
		}, 1500);
	}

	private async refreshGroups(): Promise<void> {
		const path = this.worktreePath;
		if (!path) {
			this.stopPolling();
			return;
		}
		const wasOpen = this.groups.filter(isOpenGroup).map(group => group.id);
		try {
			const groups = await fetchClaudeNoteGroups(path, this.prNumber);
			if (path !== this.worktreePath) {
				return;
			}
			this.groups = groups;
		}
		catch {
			// The worktree may have gone; the next open of the tray tries again.
		}
		if (wasOpen.some(id => this.groups.some(group => group.id === id && !isOpenGroup(group)))) {
			this.$emit('group-finished');
		}
		this.schedulePoll();
	}

	private schedulePoll() {
		this.stopPolling();
		if (this.openGroup) {
			this._pollTimer = setTimeout(() => void this.refreshGroups(), POLL_MS);
		}
	}

	private stopPolling() {
		if (this._pollTimer) {
			clearTimeout(this._pollTimer);
			this._pollTimer = null;
		}
	}

}

const TYPE_LABELS: Record<CommentType, string> = {
	'suggestion'      : 'Suggestion',
	'change-required' : 'Change',
	'question'        : 'Question',
};

const OPEN_NOTE_STATUSES = new Set<ClaudeNote['status']>([ 'queued', 'working' ]);

const NOTE_STATUS_LABELS: Record<ClaudeNoteStatus, string> = {
	queued   : 'Queued',
	working  : 'Working',
	applied  : 'Applied',
	declined : 'Declined',
	answered : 'Answered',
	failed   : 'Failed',
};

async function writeClipboard(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	}
	catch {
		return false;
	}
}
</script>

<style>
/* ds-allow-hardcode:start PRism defines colour, radius and shadow tokens but no spacing or type scale; these sizes match CommentPopover's. */
.claude-tray-trigger {
	padding: 5px 12px;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--text-secondary);
	font-size: 12px;
	font-weight: 600;
	font-family: inherit;
	transition: all var(--transition);

	&:hover {
		border-color: var(--accent-claude);
		color: var(--accent-claude);
	}
	&.has-notes,
	&.working {
		border-color: var(--accent-claude);
		color: var(--accent-claude);
		background: var(--accent-claude-bg);
	}
	&:focus-visible {
		outline: 2px solid var(--accent-blue);
		outline-offset: 2px;
	}
}

.claude-tray-count {
	min-width: 18px;
	padding: 0 5px;
	border-radius: 9px;
	background: var(--accent-claude);
	color: var(--bg-primary);
	text-align: center;
	line-height: 18px;
}

.claude-tray-panel {
	top: calc(100% + 6px);
	right: 0;
	z-index: 300;
	width: 420px;
	max-height: min(70vh, 640px);
	overflow-y: auto;
	background: var(--bg-secondary);
	border: 1px solid var(--border);
	border-radius: var(--radius-md);
	box-shadow: var(--shadow-lg);
	text-align: left;
}

.claude-tray-section {
	padding: 12px;

	& + & {
		border-top: 1px solid var(--border);
	}
}

.claude-tray-notes,
.claude-tray-groups ul {
	list-style: none;
}

.claude-tray-note,
.claude-tray-sent-note {
	padding: 8px 0;

	& + & {
		border-top: 1px solid var(--border);
	}
}

.claude-tray-body,
.claude-tray-reply {
	color: var(--text-primary);
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	display: -webkit-box;
	-webkit-line-clamp: 4;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.claude-tray-reply {
	padding-left: 8px;
	border-left: 2px solid var(--accent-claude);
	color: var(--text-secondary);
	-webkit-line-clamp: 8;
}

.claude-tray-type,
.claude-tray-status {
	flex-shrink: 0;
	padding: 1px 6px;
	border-radius: 8px;
	text-transform: uppercase;
	letter-spacing: 0.4px;
	border: 1px solid currentColor;

	&.type-suggestion {
		color: var(--accent-purple);
	}
	&.type-change-required {
		color: var(--accent-orange);
	}
	&.type-question {
		color: var(--accent-blue);
	}
	&.status-queued,
	&.status-working {
		color: var(--accent-claude);
	}
	&.status-applied,
	&.status-done {
		color: var(--accent-green);
	}
	&.status-answered {
		color: var(--accent-blue);
	}
	&.status-declined {
		color: var(--text-tertiary);
	}
	&.status-failed {
		color: var(--accent-red);
	}
}

.claude-tray-group + .claude-tray-group {
	margin-top: 12px;
	padding-top: 12px;
	border-top: 1px solid var(--border);
}

.claude-tray-textarea {
	width: 100%;
	min-height: 40px;
	padding: 6px 8px;
	background: var(--bg-primary);
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	color: var(--text-primary);
	font-family: inherit;
	font-size: 12px;
	line-height: 1.4;
	resize: vertical;
	box-sizing: border-box;

	&:focus {
		outline: none;
		border-color: var(--accent-claude);
	}
	&::placeholder {
		color: var(--text-tertiary);
	}
}

.claude-tray-pill {
	padding: 2px 8px;
	border: 1px solid var(--border);
	border-radius: 12px;
	background: transparent;
	color: var(--text-tertiary);
	font-size: 11px;
	font-family: inherit;
	cursor: pointer;
	white-space: nowrap;
	max-width: 180px;
	overflow: hidden;
	text-overflow: ellipsis;
	transition: all var(--transition);

	&:hover:not(:disabled) {
		color: var(--text-secondary);
		border-color: var(--border-hover);
	}
	&.active {
		color: var(--accent-claude);
		border-color: var(--accent-claude);
		background: var(--accent-claude-bg);
	}
	&:disabled {
		opacity: 0.5;
		cursor: default;
	}
}

.claude-tray-btn {
	padding: 4px 10px;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--text-secondary);
	font-size: 12px;
	font-weight: 600;
	font-family: inherit;
	cursor: pointer;
	white-space: nowrap;
	transition: all var(--transition);

	&:hover:not(:disabled) {
		border-color: var(--border-hover);
		color: var(--text-primary);
	}
	&:disabled {
		opacity: 0.5;
		cursor: default;
	}
}

.claude-tray-btn-primary {
	padding: 6px 12px;
	border-color: transparent;
	background: var(--btn-primary-bg);
	color: var(--btn-primary-fg);

	&:hover:not(:disabled) {
		background: var(--btn-primary-hover);
		color: var(--btn-primary-fg);
		border-color: transparent;
	}
}

.claude-tray-link {
	padding: 0;
	border: none;
	background: none;
	color: var(--text-tertiary);
	font-family: inherit;
	cursor: pointer;

	&:hover {
		color: var(--text-primary);
		text-decoration: underline;
	}
}

.claude-tray-link-danger:hover {
	color: var(--accent-red);
}

.claude-tray-error {
	color: var(--accent-red);
}

.claude-tray-handoff {
	padding: 8px;
	border-radius: var(--radius-sm);
	background: var(--accent-claude-bg);
	color: var(--text-primary);
}

.claude-tray-prompt {
	padding: 2px 6px;
	border-radius: var(--radius-sm);
	background: var(--bg-primary);
	font-size: 11px;
}
/* ds-allow-hardcode:end */
</style>
