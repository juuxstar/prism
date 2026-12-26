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

			<div v-if="notes.length" class="claude-tray-section u-flex u-items-center u-gap-2">
				<span class="u-fs-12 u-text-secondary u-flex-1">Send them to Claude from the Claude card on the Overview.</span>
				<button type="button" class="claude-tray-btn u-flex-shrink-0" @click="showOverview">Go to Overview</button>
			</div>
		</div>
	</div>
</template>

<script lang="ts">
import '@/styles/claude-notes.css';

import type { PullRequestCheckoutState }                          from '@/lib/api/gitCheckoutClient';
import type { CommentType }                              from '@/lib/api/githubClient';
import { followNoteGroups, noteGroupsFor, refreshNoteGroups }     from '@/lib/claudeNoteGroups';
import type { ClaudeNoteDraft, ClaudeNoteGroup, ClaudeNoteScope } from '@/lib/claudeNotes';
import { isOpenGroup, noteLocationLabel, noteTypeLabel }          from '@/lib/claudeNotes';

import { Component, Prop, Vue, Watch } from 'vue-facing-decorator';

/**
 * Collects review notes for Claude, from any tab: notes on the whole PR or the open file, and the line notes written
 * from the diff. Sending them, and following Claude as it works, happens on the Overview's Claude card. This follows
 * the sent group too, to show Claude at work on the trigger and refresh the PR once it is done.
 */
@Component({ emits : [ 'add-note', 'edit-note', 'remove-note', 'clear-notes', 'group-finished', 'show-overview' ] })
class ClaudeNotesTray extends Vue {

	@Prop({ required : true }) readonly notes!: ClaudeNoteDraft[];
	@Prop({ required : true }) readonly prNumber!: number;
	@Prop({ default : null }) readonly checkoutState!: PullRequestCheckoutState | null;
	/** The file open on the PR Files tab, which a file note is about; null on other tabs. */
	@Prop({ default : null }) readonly currentFilePath!: string | null;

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

	private _unfollowGroups: (() => void) | null                   = null;
	private _onDocumentClick: ((event: MouseEvent) => void) | null = null;
	private _onKeydown: ((event: KeyboardEvent) => void) | null    = null;

	get worktreePath(): string {
		return this.checkoutState?.path || '';
	}

	get groups(): ClaudeNoteGroup[] {
		return noteGroupsFor(this.worktreePath, this.prNumber);
	}

	/** What the groups are read for; a change of either follows a different file. */
	get groupsSource(): string {
		return `${this.worktreePath}#${this.prNumber}`;
	}

	get openGroup(): ClaudeNoteGroup | null {
		return this.groups.find(isOpenGroup) ?? null;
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

	get triggerTitle(): string {
		if (this.openGroup) {
			return 'Claude is working on your notes';
		}
		return this.notes.length ? `${this.notes.length} notes for Claude, not sent yet` : 'Notes for Claude';
	}

	@Watch('groupsSource', { immediate : true })
	onGroupsSourceChanged() {
		this._unfollowGroups?.();
		this._unfollowGroups = followNoteGroups(this.worktreePath, this.prNumber, () => this.$emit('group-finished'));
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
		this._unfollowGroups?.();
		this._unfollowGroups = null;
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
			if (this.currentFilePath && this.newScope === 'pr' && !this.newBody) {
				this.newScope = 'file';
			}
			void refreshNoteGroups(this.worktreePath, this.prNumber);
		}
	}

	typeLabel(type: CommentType): string {
		return noteTypeLabel(type);
	}

	locationLabel(note: ClaudeNoteDraft): string {
		return noteLocationLabel(note);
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

	showOverview() {
		this.open = false;
		this.$emit('show-overview');
	}

}

export default ClaudeNotesTray;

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

.claude-tray-notes {
	list-style: none;
}

.claude-tray-note {
	padding: 8px 0;

	& + & {
		border-top: 1px solid var(--border);
	}
}

.claude-tray-body {
	color: var(--text-primary);
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	display: -webkit-box;
	-webkit-line-clamp: 4;
	-webkit-box-orient: vertical;
	overflow: hidden;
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

/* ds-allow-hardcode:end */
</style>
