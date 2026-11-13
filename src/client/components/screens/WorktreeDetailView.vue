<template>
	<div class="pr-detail-page u-flex u-flex-col u-overflow-hidden u-h-screen u-p-0 u-m-auto">
		<div class="pr-detail-main u-flex u-flex-col u-flex-1 u-min-h-0 u-overflow-hidden">
			<header class="pr-detail-header u-flex u-items-center u-justify-between u-py-2-5 u-px-4 u-flex-shrink-0 u-sticky u-top-0 u-z-100 u-gap-4">
				<div class="pr-detail-header-left u-flex u-items-center u-gap-2-5 u-min-w-0 u-flex-1">
					<button type="button" class="pr-detail-back u-flex-shrink-0" title="Back to worktrees" aria-label="Back to worktrees" @click="$emit('close')">
						&larr;
					</button>
					<span class="pr-detail-badge pr-detail-badge-draft u-flex-shrink-0">Worktree</span>
					<div class="u-flex u-items-center u-min-w-0 u-flex-grow-1 u-gap-2">
						<h1 class="pr-detail-title u-flex-shrink-0 u-fs-15 u-fw-600 u-text-primary u-truncate u-m-0" :title="checkoutPath">
							{{ checkout?.label || worktreeLabel }}
						</h1>
						<span
							v-if="checkout"
							class="pr-detail-checkout-badge pr-detail-checkout-badge-none worktree-detail-branch u-min-w-0 u-fs-11 u-fw-600 u-font-mono u-whitespace-nowrap u-truncate"
							:title="divergenceTitle"
							>{{ checkout.branch === 'HEAD' ? 'Detached HEAD' : checkout.branch }}</span>
						<button
							v-if="pr"
							type="button"
							class="pr-detail-checkout-badge pr-detail-checkout-badge-current worktree-detail-pr-link u-flex-shrink-0 u-fs-11 u-fw-600 u-whitespace-nowrap u-cursor-pointer"
							:title="`Open #${pr.number} ${pr.title}`"
							@click="openPullRequest"
						>#{{ pr.number }}</button>
					</div>
				</div>
				<!-- Sized to the tab alone, so the equal side columns centre it exactly. -->
				<div class="pr-detail-header-center u-flex u-items-center u-justify-center">
					<div class="pr-detail-tabs u-flex u-items-center u-gap-0-5 u-p-0-5">
						<button class="pr-detail-tab" :class="{ active : activeTab === 'files' }" type="button" @click="activeTab = 'files'">
							<span>Local Files</span>
							<span class="pr-detail-tab-count">{{ files.length }}</span>
						</button>
						<button class="pr-detail-tab" :class="{ active : activeTab === 'agent' }" type="button" @click="activeTab = 'agent'">
							<span>Agent</span>
						</button>
					</div>
				</div>
				<!-- Refresh leads this column, so it sits beside the tab without counting towards its centring. -->
				<div class="pr-detail-header-right u-flex u-items-center u-justify-between u-gap-3 u-flex-1">
					<div class="pr-detail-header-tabs-aside u-flex u-items-center u-gap-2">
						<header-refresh-button :refreshing="refreshing && refreshByUser" :background="refreshing && !refreshByUser" subject="local changes" @refresh="refresh()" />
					</div>
					<div class="pr-detail-header-right-end u-flex u-items-center u-gap-3">
						<a
							v-if="cursorHref"
							:href="cursorHref"
							class="pr-detail-open-cursor-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-whitespace-nowrap"
							:title="'Open ' + cursorTargetPath + ' in Cursor'"
						>
							<span class="u-flex u-items-center u-justify-center" aria-hidden="true" v-html="$icon('externalLink', 14)"></span>
							<span>Open in Cursor</span>
						</a>
					</div>
				</div>
			</header>

			<div class="pr-detail-tab-shell u-flex u-flex-col u-flex-1 u-min-h-0 u-overflow-hidden">
				<agent-session-pane v-if="activeTab === 'agent'" :worktree-path="worktreePath" />
				<pr-files-tab
					v-else
					:files="files"
					:files-loading="filesLoading"
					owner=""
					repo=""
					:base-ref="checkout?.headSha || ''"
					:head-ref="checkout?.headSha || ''"
					:initial-file-index="fileIndex"
					:pr-number="0"
					:viewed-files="viewedFiles"
					:review-enabled="false"
					:viewed-enabled="true"
					:empty-message="filesError || 'No local changes'"
					:file-content-loader="loadFileContent"
					@update:file-index="fileIndex = $event"
					@update:viewed="onViewedChange"
				/>
			</div>
		</div>
	</div>
</template>

<script lang="ts">
import AgentSessionPane                         from '@/components/agent/AgentSessionPane.vue';
import HeaderRefreshButton                      from '@/components/pr/HeaderRefreshButton.vue';
import type { GitCheckout, GitWorkspaceStatus } from '@/lib/api/gitCheckoutClient';
import {
	checkoutMatchesPullRequest, fetchGitWorkspaceStatus, fetchWorktreeFileContent, fetchWorktreeFiles
} from '@/lib/api/gitCheckoutClient';
import type { PRFile }                              from '@/lib/api/githubClient';
import { loadLocalViewedFiles, setLocalFileViewed } from '@/lib/localViewedFiles';
import { toCursorFileHref }                         from '@/lib/utils';

import { Component, Prop, Vue } from 'vue-facing-decorator';

/**
 * A worktree's uncommitted changes in the same diff view the pull request's Local Files tab uses, for any
 * detected checkout — including one on a branch no pull request has been opened for yet. The Agent tab mirrors the
 * Claude Code sessions run in it.
 */
@Component({ components : { AgentSessionPane, HeaderRefreshButton }, emits : [ 'close', 'open-pr', 'checkout-status-changed' ] })
export default class WorktreeDetailView extends Vue {

	@Prop({ required : true }) readonly worktreePath!: string;
	/** The dashboard's copy, used until this view has read its own. */
	@Prop({ default : null }) readonly checkoutStatus!: GitWorkspaceStatus | null;
	/** Everything the dashboard knows about, so the worktree's pull request can be linked when it has one. */
	@Prop({ default : () => [] }) readonly pullRequests!: any[];

	files: PRFile[]                     = [];
	viewedFiles: Record<string, string> = {};
	filesLoading                        = true;
	filesError                          = '';
	fileIndex                           = 0;
	activeTab: 'files' | 'agent'        = 'files';
	/** A re-read is running; `refreshByUser` says whether the Refresh button asked for it. */
	refreshing                           = false;
	refreshByUser                        = false;
	ownStatus: GitWorkspaceStatus | null = null;

	_loadFilesPromise: Promise<void> | null    = null;
	_onDocumentVisibility: (() => void) | null = null;
	_originalTitle                             = '';

	get status(): GitWorkspaceStatus | null {
		return this.ownStatus || this.checkoutStatus;
	}

	get checkout(): GitCheckout | null {
		return this.status?.checkouts.find(checkout => checkout.path === this.worktreePath) || null;
	}

	/** Shown while the checkout is not in hand, and if it has vanished from the workspace since it was opened. */
	get worktreeLabel(): string {
		return this.worktreePath.split('/').filter(Boolean).pop() || this.worktreePath;
	}

	get checkoutPath(): string {
		return this.checkout?.hostPath || this.worktreePath;
	}

	get pr(): any | null {
		const checkout = this.checkout;
		return checkout ? this.pullRequests.find(pr => checkoutMatchesPullRequest(checkout, pr)) || null : null;
	}

	get divergenceTitle(): string {
		const checkout = this.checkout;
		if (!checkout || checkout.aheadCount === undefined || checkout.behindCount === undefined) {
			return 'No origin branch';
		}
		return `↑ ${checkout.aheadCount} ahead · ↓ ${checkout.behindCount} behind origin/${checkout.branch}`;
	}

	/** Deep-links to the file being reviewed; a deleted one no longer exists on disk, so the checkout opens instead. */
	get cursorTargetPath(): string {
		const root = this.checkout?.hostPath || this.checkout?.path || '';
		const file = this.files[this.fileIndex];
		return !root || !file || file.status === 'removed' ? root : `${root.replace(/\/+$/, '')}/${file.filename}`;
	}

	get cursorHref(): string {
		return this.cursorTargetPath ? toCursorFileHref(this.cursorTargetPath) : '';
	}

	mounted() {
		this._originalTitle = document.title;
		document.title      = `${this.worktreeLabel} · local changes`;
		// Edits happen in an editor, not here, so coming back to the tab is when the diff is most likely stale.
		this._onDocumentVisibility = () => {
			if (document.visibilityState === 'visible') {
				void this.refresh(false);
			}
		};
		document.addEventListener('visibilitychange', this._onDocumentVisibility);
		void this.loadFiles();
	}

	beforeUnmount() {
		if (this._onDocumentVisibility) {
			document.removeEventListener('visibilitychange', this._onDocumentVisibility);
			this._onDocumentVisibility = null;
		}
		document.title = this._originalTitle;
	}

	/** Re-reads the workspace too, so the branch and counts in the header and on the board follow the files. */
	async refresh(byUser = true): Promise<void> {
		// A click on a re-read already running makes it the user's rather than starting another.
		this.refreshByUser ||= byUser;
		if (this.refreshing) {
			return;
		}
		this.refreshing = true;
		try {
			const [ status ] = await Promise.all([ fetchGitWorkspaceStatus().catch(() => null), this.loadFiles() ]);
			if (status) {
				this.ownStatus   = status;
				this.viewedFiles = this.loadViewedState(this.files);
				this.$emit('checkout-status-changed', status);
			}
		}
		finally {
			this.refreshing    = false;
			this.refreshByUser = false;
		}
	}

	async loadFiles(): Promise<void> {
		if (this._loadFilesPromise) {
			return this._loadFilesPromise;
		}
		this.filesError        = '';
		this._loadFilesPromise = (async () => {
			try {
				this.files       = await fetchWorktreeFiles(this.worktreePath);
				this.viewedFiles = this.loadViewedState(this.files);
			}
			catch (error: any) {
				this.files       = [];
				this.viewedFiles = {};
				this.filesError  = error.message || 'Could not load local changes';
			}
			finally {
				this.filesLoading      = false;
				this._loadFilesPromise = null;
			}
		})();
		return this._loadFilesPromise;
	}

	loadFileContent(file: PRFile): Promise<{ base: string | null; head: string | null }> {
		return fetchWorktreeFileContent(this.worktreePath, file);
	}

	/** Marks are tied to the commit the worktree sits on, so committing or switching branches clears them. */
	private loadViewedState(files: PRFile[]): Record<string, string> {
		const headSha = this.checkout?.headSha;
		return headSha ? loadLocalViewedFiles({ worktreePath : this.worktreePath, headSha }, files) : {};
	}

	onViewedChange(payload: { filename: string; state: string }) {
		const file    = this.files.find(item => item.filename === payload.filename);
		const headSha = this.checkout?.headSha;
		if (!file || !headSha) {
			return;
		}
		setLocalFileViewed({ worktreePath : this.worktreePath, headSha }, file, payload.state);
		const next = { ...this.viewedFiles };
		if (payload.state === 'VIEWED') {
			next[payload.filename] = 'VIEWED';
		}
		else {
			delete next[payload.filename];
		}
		this.viewedFiles = next;
	}

	openPullRequest(): void {
		const match  = this.pr?.repository_url?.match(/repos\/([^/]+)\/([^/]+)/);
		const number = Number(this.pr?.number);
		if (match && Number.isInteger(number)) {
			this.$emit('open-pr', { owner : match[1], repo : match[2], number });
		}
	}

}
</script>

<style>
@import "@/styles/pr-detail-header.css";

.worktree-detail-branch {
	max-width: 280px;
}

.worktree-detail-pr-link {
	border: 0;
	font-family: inherit;
}

.worktree-detail-pr-link:hover {
	text-decoration: underline;
}
</style>
