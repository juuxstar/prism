<template>
	<!-- Laid out like a review thread under Comments: where it points, then what was asked, then Claude's reply. -->
	<li class="pr-detail-comment-block claude-note-block" :class="{ draft : !('status' in note) }">
		<div class="pr-detail-comment-thread-header u-flex u-flex-wrap u-items-center u-gap-2">
			<button
				v-if="note.path"
				type="button"
				class="pr-detail-thread-path-link pr-detail-compact-btn u-inline-flex u-items-baseline u-min-w-0 u-text-left u-p-0 u-m-0 u-border-none u-bg-transparent u-cursor-pointer"
				:title="`Open ${note.path} on the PR Files tab`"
				@click="openNote"
			>
				<span class="pr-detail-thread-path-text">{{ note.path }}</span>
				<template v-if="linesLabel">
					<span class="pr-detail-comment-sep u-flex-shrink-0">&middot;</span>
					<span class="pr-detail-thread-line-snippet u-flex-shrink-0">{{ linesLabel }}</span>
				</template>
			</button>
			<span v-else class="pr-detail-comment-path">Whole PR</span>
			<span class="pr-detail-comment-badge claude-tray-type" :class="'type-' + note.type">{{ typeLabel }}</span>
			<span class="pr-detail-comment-thread-status claude-tray-status u-ml-auto" :class="'status-' + statusKey">{{ statusLabel }}</span>
		</div>
		<div class="markdown-body pr-detail-comment-body" v-html="renderMarkdown(note.body)"></div>
		<div v-if="reply" class="claude-note-block-reply">
			<div class="pr-detail-comment-meta u-flex u-flex-wrap u-items-center u-gap-2 u-mb-2">
				<span class="pr-detail-comment-author">Claude</span>
				<span class="pr-detail-comment-badge claude-note-block-reply-badge">Reply</span>
			</div>
			<div class="markdown-body pr-detail-comment-body" v-html="renderMarkdown(reply)"></div>
		</div>
	</li>
</template>

<script lang="ts">
import '@/styles/claude-notes.css';

import type { ClaudeNote, ClaudeNoteDraft } from '@/lib/claudeNotes';
import { noteStatusLabel, noteTypeLabel }   from '@/lib/claudeNotes';
import { renderGithubMarkdown }             from '@/lib/githubMarkdown';

import { Component, Prop, Vue } from 'vue-facing-decorator';

/** One note for Claude on the Overview: a draft not sent yet, or a sent one with its status and Claude's reply. */
@Component({ emits : [ 'open-note' ] })
class ClaudeNoteBlock extends Vue {

	@Prop({ required : true }) readonly note!: ClaudeNoteDraft | ClaudeNote;

	get sent(): ClaudeNote | null {
		return 'status' in this.note ? this.note : null;
	}

	get statusKey(): string {
		return this.sent?.status ?? 'draft';
	}

	get statusLabel(): string {
		return this.sent ? noteStatusLabel(this.sent.status) : 'Not sent';
	}

	get reply(): string {
		return this.sent?.reply ?? '';
	}

	get typeLabel(): string {
		return noteTypeLabel(this.note.type);
	}

	/** The line part of a comment's location, as Comments writes it: `Line 12 (RIGHT)` or `Lines 12-18 (RIGHT)`. */
	get linesLabel(): string {
		const note = this.note;
		if (note.scope !== 'lines' || note.line == null) {
			return '';
		}
		const side = note.side ?? 'RIGHT';
		return note.startLine != null && note.startLine !== note.line
			? `Lines ${note.startLine}-${note.line} (${side})`
			: `Line ${note.line} (${side})`;
	}

	renderMarkdown(body: string): string {
		return renderGithubMarkdown(body);
	}

	openNote() {
		const note = this.note;
		if (note.path) {
			this.$emit('open-note', { path : note.path, line : note.startLine ?? note.line ?? 1, side : note.side ?? 'RIGHT' });
		}
	}

}

export default ClaudeNoteBlock;
</script>

<style>
/* ds-allow-hardcode:start PRism has no spacing or type scale; these sizes match the Overview's comment threads. */

/* Comments mark a conversation with a blue edge; a note for Claude gets Claude's colour, dashed until it is sent. */
.claude-note-block {
	border-left: 3px solid var(--accent-claude);

	&.draft {
		border-left-style: dashed;
	}
}

.claude-note-block-reply {
	margin-top: 12px;
	padding-top: 12px;
	border-top: 1px solid var(--border);
}

.pr-detail-comment-badge.claude-note-block-reply-badge {
	background: var(--accent-claude-bg);
	color: var(--accent-claude);
}
/* ds-allow-hardcode:end */
</style>
