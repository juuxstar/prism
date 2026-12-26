<template>
	<div v-if="drafts.length || group" class="claude-card card pr-detail-overview-gutter u-flex u-flex-col u-flex-shrink-0 u-m-0" :class="{ collapsed : groupCollapsed && !drafts.length }">
		<!-- A direct child of the card, so it gets the same heading band as Comments and Checks. -->
		<h2 class="claude-card-heading u-flex u-items-center u-gap-2 u-flex-shrink-0">
			<span class="u-truncate u-min-w-0">Claude ({{ headingCount }})</span>
			<span v-if="group" class="claude-tray-status u-fs-10 u-fw-700 u-ml-auto" :class="'status-' + group.status">{{ statusLabel }}</span>
			<button
				v-if="group && !isOpen"
				type="button"
				class="claude-card-toggle pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
				:aria-expanded="groupCollapsed ? 'false' : 'true'"
				@click="expanded = !expanded"
			>{{ toggleLabel }}</button>
		</h2>

		<template v-if="drafts.length">
			<p v-if="group" class="claude-card-subheading u-fs-11 u-fw-700 u-uppercase u-text-tertiary u-m-0 u-mt-2">Not sent yet</p>
			<ul class="claude-card-notes u-flex u-flex-col u-gap-3 u-m-0 u-p-0 u-mt-2">
				<claude-note-block v-for="note in drafts" :key="note.id" :note="note" @open-note="$emit('open-note', $event)" />
			</ul>
			<div class="u-flex u-flex-wrap u-items-center u-gap-2 u-mt-2">
				<button
					type="button"
					class="claude-card-send pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer u-flex-shrink-0"
					:disabled="!canSend"
					title="Save the notes to the worktree and copy the /pr-notes line to paste into Claude"
					@click="send"
				>
					<span v-if="sending" class="async-loader"></span>
					Copy /pr-notes for {{ drafts.length }} {{ drafts.length === 1 ? 'note' : 'notes' }}
				</button>
				<span v-if="sendBlockedReason" class="u-fs-12 u-text-tertiary u-min-w-0">{{ sendBlockedReason }}</span>
				<span v-else-if="headWarning" class="claude-card-warning u-fs-12 u-min-w-0">{{ headWarning }}</span>
			</div>
			<p v-if="error" class="claude-card-error u-fs-12 u-m-0 u-mt-1-5" role="alert">{{ error }}</p>
		</template>

		<!-- The line just copied, until Claude picks the group up: the clipboard is easy to overwrite before pasting. -->
		<div v-if="handoffShown" class="claude-card-handoff u-fs-12 u-mt-2" role="status">
			<p class="u-m-0">{{ handoffMessage }}</p>
			<div class="u-flex u-items-center u-gap-1-5 u-mt-1-5">
				<code class="claude-card-prompt u-truncate u-min-w-0 u-flex-1">{{ handoff?.prompt }}</code>
				<button
					type="button"
					class="pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer u-flex-shrink-0"
					@click="copyAgain"
				>{{ copied ? 'Copied' : 'Copy again' }}</button>
			</div>
		</div>

		<template v-if="group && !groupCollapsed">
			<p v-if="drafts.length" class="claude-card-subheading u-fs-11 u-fw-700 u-uppercase u-text-tertiary u-m-0 u-mt-3">Sent to Claude</p>
			<div
				v-if="isOpen"
				class="claude-card-progress u-mt-2"
				role="progressbar"
				:aria-valuenow="finishedCount"
				aria-valuemin="0"
				:aria-valuemax="group.notes.length"
				:aria-label="`${finishedCount} of ${group.notes.length} notes done`"
			>
				<span :style="{ width : progressPercent + '%' }"></span>
			</div>

			<ul class="claude-card-notes u-flex u-flex-col u-gap-3 u-m-0 u-p-0 u-mt-2">
				<claude-note-block v-for="note in group.notes" :key="note.id" :note="note" @open-note="$emit('open-note', $event)" />
			</ul>

			<p v-if="group.summary" class="u-fs-12 u-text-secondary u-m-0 u-mt-2">{{ group.summary }}</p>
		</template>

		<div v-if="footer" class="claude-card-footer u-flex u-items-center u-gap-2 u-fs-12 u-flex-shrink-0" :class="{ 'u-mt-2' : !groupCollapsed || drafts.length }">
			<span class="u-text-secondary u-min-w-0">{{ footer }}</span>
			<button
				v-if="reviewable"
				type="button"
				class="pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer u-ml-auto u-flex-shrink-0"
				@click="$emit('open-local-files')"
			>Review in Local Files</button>
		</div>
	</div>
</template>

<script lang="ts">
import '@/styles/claude-notes.css';

import type { PullRequestCheckoutState }                       from '@/lib/api/gitCheckoutClient';
import { addSentGroup, followNoteGroups, noteGroupsFor }       from '@/lib/claudeNoteGroups';
import type { ClaudeNoteDraft, ClaudeNoteGroup, ClaudeNotePr } from '@/lib/claudeNotes';
import {
	claudeNotesPrompt, copyToClipboard, finishedNoteCount, groupStatusLabel, isOpenGroup, noteLocationLabel, sendClaudeNotes
} from '@/lib/claudeNotes';
import { timeAgo } from '@/lib/utils';

import { Component, Prop, Vue, Watch } from 'vue-facing-decorator';

import ClaudeNoteBlock from './ClaudeNoteBlock.vue';

/**
 * Notes for Claude beside the PR's comments: the ones written but not sent yet, with the button that sends them, then
 * the latest group sent, with each note's progress and Claude's reply while it works and what became of the group
 * after. Sending saves the group into the PR's worktree and copies the `/pr-notes` line that points Claude at it.
 * A finished group folds to its header so the comments get the room.
 */
@Component({ components : { ClaudeNoteBlock }, emits : [ 'open-note', 'open-local-files', 'notes-sent' ] })
class ClaudeNotesCard extends Vue {

	@Prop({ required : true }) readonly owner!: string;
	@Prop({ required : true }) readonly repo!: string;
	@Prop({ required : true }) readonly prNumber!: number;
	@Prop({ default : null }) readonly pr!: any;
	@Prop({ default : null }) readonly checkoutState!: PullRequestCheckoutState | null;
	/** Notes written for this PR and not sent yet. */
	@Prop({ default : () => [] }) readonly drafts!: ClaudeNoteDraft[];

	readonly timeAgo = timeAgo;

	/** Whether a finished group is shown in full; an open one always is. */
	expanded = false;
	sending  = false;
	error    = '';
	copied   = false;
	handoff: { groupId: string; prompt: string; copied: boolean } | null = null;

	private _unfollow: (() => void) | null = null;

	get worktreePath(): string {
		return this.checkoutState?.path || '';
	}

	get groupsSource(): string {
		return `${this.worktreePath}#${this.prNumber}`;
	}

	/** The group in progress, or else the last one sent. */
	get group(): ClaudeNoteGroup | null {
		const groups = noteGroupsFor(this.worktreePath, this.prNumber);
		return groups.find(isOpenGroup) ?? groups[0] ?? null;
	}

	get isOpen(): boolean {
		return Boolean(this.group && isOpenGroup(this.group));
	}

	get sendBlockedReason(): string {
		if (!this.checkoutState) {
			return 'Check this PR out into a worktree first. Claude works in that worktree.';
		}
		const { label, branch, dirty } = this.checkoutState;
		if (dirty) {
			return `${label} has uncommitted changes. Commit or discard them first, so Claude's commit holds only its own edits.`;
		}
		const headRef = this.pr?.head?.ref;
		if (headRef && branch !== headRef) {
			return `${label} is on ${branch}, not ${headRef}. Switch it to the PR's branch first.`;
		}
		return this.isOpen ? 'Claude is still working on the last group. Send these once it is done.' : '';
	}

	/** Sending still works when the worktree is not at the PR's head; this says what Claude will do about it. */
	get headWarning(): string {
		const state = this.checkoutState;
		if (!state || state.shaMatches) {
			return '';
		}
		const { label, aheadCount, behindCount } = state;
		if (aheadCount && behindCount) {
			return `${label} and the PR have both moved on (${commits(aheadCount)} here, ${commits(behindCount)} on GitHub). Claude pulls first, which may stop on a conflict.`;
		}
		if (aheadCount) {
			return `${label} has ${commits(aheadCount)} the PR does not. Claude's commit goes on top of them.`;
		}
		if (behindCount) {
			return `${label} is ${commits(behindCount)} behind the PR. Claude pulls before it starts.`;
		}
		return `${label} is not at the PR's head commit. Claude pulls before it starts.`;
	}

	get canSend(): boolean {
		return this.drafts.length > 0 && !this.sending && !this.sendBlockedReason && Boolean(this.pr);
	}

	/** Until Claude starts on the group the line was copied for. */
	get handoffShown(): boolean {
		return Boolean(this.handoff && this.group?.id === this.handoff.groupId && this.group.status === 'queued');
	}

	get handoffMessage(): string {
		const where = this.checkoutState?.label || 'this worktree';
		return this.handoff?.copied
			? `Copied. Paste it into a Claude session in ${where} and press Enter.`
			: `Copy this line, paste it into a Claude session in ${where} and press Enter.`;
	}

	/** Whether the sent group shows only its footer; the notes not sent yet always show. */
	get groupCollapsed(): boolean {
		return !this.isOpen && !this.expanded;
	}

	get toggleLabel(): string {
		const label = this.groupCollapsed ? 'Show' : 'Hide';
		return this.drafts.length ? `${label} sent` : label;
	}

	/** Like the other cards' headings, the count goes in brackets after the name. */
	get headingCount(): string {
		const parts = [];
		if (this.drafts.length) {
			parts.push(`${this.drafts.length} not sent`);
		}
		if (this.group) {
			const total = this.group.notes.length;
			if (this.isOpen) {
				parts.push(`${this.finishedCount} of ${total} done`);
			}
			else {
				parts.push(this.drafts.length ? `${total} sent` : `${total} ${total === 1 ? 'note' : 'notes'}`);
			}
		}
		return parts.join(', ');
	}

	get statusLabel(): string {
		return this.group ? groupStatusLabel(this.group) : '';
	}

	get finishedCount(): number {
		return this.group ? finishedNoteCount(this.group) : 0;
	}

	get progressPercent(): number {
		const total = this.group?.notes.length || 0;
		return total ? Math.round((this.finishedCount / total) * 100) : 0;
	}

	get appliedCount(): number {
		return this.group?.notes.filter(note => note.status === 'applied').length ?? 0;
	}

	/** Claude's edits are on disk but not committed, so they are only visible on the Local Files tab. */
	get reviewable(): boolean {
		return Boolean(this.group && !this.isOpen && !this.group.commit && this.appliedCount > 0);
	}

	get footer(): string {
		const group = this.group;
		if (!group) {
			return '';
		}
		const detail = this.footerDetail;
		return `Sent ${timeAgo(group.createdAt)}${detail ? `. ${detail}` : '.'}`;
	}

	private get footerDetail(): string {
		const group = this.group;
		if (!group) {
			return '';
		}
		if (group.status === 'queued') {
			return 'Waiting for the /pr-notes prompt to be sent in Claude.';
		}
		if (group.status === 'working') {
			const current = group.notes.find(note => note.status === 'working');
			return current ? `Working on ${noteLocationLabel(current)}.` : 'Claude is working.';
		}
		if (group.commit) {
			return `Committed ${group.commit.slice(0, 7)}, ${group.pushed ? 'pushed' : 'not pushed'}.`;
		}
		if (this.reviewable) {
			return `${this.appliedCount} ${this.appliedCount === 1 ? 'change' : 'changes'} not committed yet.`;
		}
		return group.status === 'failed' ? '' : 'No code changed.';
	}

	@Watch('groupsSource', { immediate : true })
	onGroupsSourceChanged() {
		this._unfollow?.();
		this._unfollow = followNoteGroups(this.worktreePath, this.prNumber);
		this.expanded  = false;
	}

	beforeUnmount() {
		this._unfollow?.();
		this._unfollow = null;
	}

	/** Saves the notes to the worktree as one group and copies the line that points Claude at it. */
	async send() {
		const checkout = this.checkoutState;
		if (!this.canSend || !checkout) {
			return;
		}
		this.sending = true;
		this.error   = '';
		this.handoff = null;
		// Both start inside the click, so the browser still allows the copy once the server names the file.
		const saving  = sendClaudeNotes(checkout.path, this.notePr(), this.drafts);
		const copying = copyToClipboard(saving.then(sent => claudeNotesPrompt(sent.file)));
		try {
			const sent   = await saving;
			this.handoff = { groupId : sent.group.id, prompt : claudeNotesPrompt(sent.file), copied : await copying };
			addSentGroup(checkout.path, this.prNumber, sent.group);
			this.$emit('notes-sent');
		}
		catch (e: any) {
			this.error = e?.message || 'Could not save the notes';
		}
		finally {
			this.sending = false;
		}
	}

	async copyAgain() {
		if (!this.handoff) {
			return;
		}
		this.copied = await copyToClipboard(this.handoff.prompt);
		setTimeout(() => {
			this.copied = false;
		}, 1500);
	}

	private notePr(): ClaudeNotePr {
		return {
			owner   : this.owner,
			repo    : this.repo,
			number  : this.prNumber,
			title   : this.pr?.title || '',
			url     : this.pr?.html_url || '',
			headRef : this.pr?.head?.ref || '',
			headSha : this.pr?.head?.sha || '',
		};
	}

}

export default ClaudeNotesCard;

function commits(count: number): string {
	return `${count} ${count === 1 ? 'commit' : 'commits'}`;
}
</script>

<style>
/* ds-allow-hardcode:start PRism has no spacing or type scale; these sizes match the Overview's other cards. */
.claude-card {
	max-height: 50%;
	overflow-y: auto;
	border-color: var(--accent-claude);
}

.claude-card.collapsed {
	max-height: none;
}

.claude-card-toggle {
	text-transform: none;
	letter-spacing: normal;
}

.claude-card-progress {
	height: 4px;
	border-radius: 2px;
	background: var(--bg-tertiary);
	overflow: hidden;

	& > span {
		display: block;
		height: 100%;
		background: var(--accent-claude);
		transition: width var(--transition);
	}
}

.claude-card-notes {
	list-style: none;
}

.claude-card-send {
	border-color: var(--accent-claude);
	background: var(--accent-claude-bg);
	color: var(--accent-claude);

	&:hover:not(:disabled) {
		border-color: var(--accent-claude);
		color: var(--accent-claude);
	}
}

.claude-card-warning {
	color: var(--accent-orange);
}

.claude-card-error {
	color: var(--accent-red);
}

.claude-card-handoff {
	padding: 8px 10px;
	border-radius: var(--radius-sm);
	background: var(--accent-claude-bg);
	color: var(--text-primary);
}

.claude-card-prompt {
	padding: 2px 6px;
	border-radius: var(--radius-sm);
	background: var(--bg-primary);
	font-size: 12px;
}

.claude-card-subheading {
	letter-spacing: 0.4px;
}

.claude-card-footer {
	padding-top: 8px;
	border-top: 1px solid var(--border);
}

.claude-card.collapsed .claude-card-footer {
	padding-top: 0;
	border-top: none;
}
/* ds-allow-hardcode:end */
</style>
