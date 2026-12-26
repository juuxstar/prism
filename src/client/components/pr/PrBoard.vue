<template>
	<section class="screen">
		<div v-if="!isDraftMode && !isWorktreesMode" class="pr-columns u-grid u-gap-4 u-py-4 u-px-6 u-m-auto u-w-full u-flex-1 u-min-h-0">
			<div v-for="column in boardColumns" :key="column.key" class="u-flex u-flex-col">
				<create-pr-section v-if="column.key === 'toReview' && branches.length > 0" :branches="branches" @create-pr="$emit('create-pr', $event)" />
				<div class="pr-column u-flex-1">
					<pr-column
						:title="column.title"
						:prs="columnPrs[column.key]"
						:hidden-labels="column.hiddenLabels"
						:column="column.key"
						:show-repo="showRepo"
						:checkout-status="checkoutStatus"
						:stacks="stacks"
						:stack-locations="stackLocations"
						@drop="handleDrop"
						@open-pr="$emit('open-pr', $event)"
					/>
				</div>
			</div>
		</div>
		<div v-if="isDraftMode" class="drafts-view u-py-4 u-px-6 u-m-auto u-w-full">
			<div class="pr-column drafts-column">
				<pr-column
					title="Drafts"
					:prs="columnPrs.drafts"
					column="drafts"
					:show-repo="showRepo"
					:checkout-status="checkoutStatus"
					:stacks="stacks"
					:stack-locations="stackLocations"
					@drop="handleDrop"
					@open-pr="$emit('open-pr', $event)"
				/>
			</div>
		</div>
		<div v-if="isWorktreesMode" class="worktrees-view u-py-4 u-px-6 u-m-auto u-w-full" :class="{ 'worktrees-view-split' : splitWorktreeList }">
			<section class="worktrees-panel">
				<div class="worktrees-panel-header u-flex u-items-center u-justify-between u-gap-3">
					<div>
						<h2 class="u-m-0 u-fs-16 u-fw-600 u-text-primary">Worktrees</h2>
						<p class="u-m-0 u-mt-1 u-fs-12 u-text-tertiary">
							Local checkouts in
							<span class="worktree-workspace-path u-font-mono" :title="worktreeWorkspacePath">{{ worktreeWorkspacePath || "the configured worktree directory" }}</span>
						</p>
					</div>
					<span v-if="checkoutStatusLoading" class="skeleton-line worktree-skeleton-count"></span>
					<span v-else-if="hasWorktreeParent" class="u-fs-12 u-text-tertiary">{{ worktreeRows.length }}</span>
				</div>
				<div v-if="checkoutStatusLoading" class="worktree-list" aria-busy="true" aria-label="Loading worktrees">
					<div v-for="(widths, idx) in worktreeSkeletonRows" :key="'worktree-skeleton-' + idx" class="worktree-row">
						<div class="u-min-w-0">
							<span class="skeleton-line worktree-skeleton-label" :style="{ width : widths.label + 'px' }"></span>
							<span class="skeleton-line worktree-skeleton-path" :style="{ width : widths.path + 'px' }"></span>
						</div>
						<div class="worktree-details">
							<div class="worktree-detail">
								<span class="skeleton-line worktree-skeleton-detail-label"></span>
								<div class="u-flex u-items-center u-gap-2">
									<span class="skeleton-block worktree-skeleton-chip" :style="{ width : widths.branch + 'px' }"></span>
									<span class="skeleton-line worktree-skeleton-divergence"></span>
								</div>
							</div>
							<div class="worktree-detail">
								<span class="skeleton-line worktree-skeleton-detail-label"></span>
								<div class="u-flex u-items-center u-gap-2">
									<span class="skeleton-block worktree-skeleton-chip" :style="{ width : widths.pr + 'px' }"></span>
									<span class="skeleton-block worktree-skeleton-chip worktree-skeleton-status"></span>
								</div>
							</div>
						</div>
					</div>
				</div>
				<div v-else-if="hasWorktreeParent" class="worktree-list">
					<div
						v-for="row in worktreeRows"
						:key="row.checkout.path"
						class="worktree-row worktree-row-openable"
						role="button"
						tabindex="0"
						:title="`Show local changes in ${row.checkout.label}`"
						@click="openWorktree($event, row.checkout.path)"
						@keydown.enter.self="$emit('open-worktree', row.checkout.path)"
						@keydown.space.self.prevent="$emit('open-worktree', row.checkout.path)"
					>
						<div class="u-min-w-0">
							<div class="u-fs-14 u-fw-600 u-text-primary u-truncate">{{ row.checkout.label }}</div>
							<div v-if="row.displayPath" class="worktree-path u-fs-12 u-font-mono u-text-tertiary u-truncate" :title="row.checkout.hostPath || row.checkout.path">
								{{ row.displayPath }}
							</div>
						</div>
						<div class="worktree-details">
							<div class="worktree-detail">
								<span class="worktree-detail-label worktree-branch-label">Branch:</span>
								<div class="worktree-branch-content u-flex u-items-center u-gap-2 u-flex-wrap">
									<span class="worktree-branch u-fs-12 u-font-mono" :title="row.checkout.branch">{{ row.checkout.branch || "Detached HEAD" }}</span>
									<span
										v-if="hasOriginCounterpart(row.checkout)"
										class="worktree-divergence u-fs-11 u-font-mono"
										:title="branchDivergenceText(row.checkout)"
									>{{ branchDivergenceText(row.checkout) }}</span>
									<span v-else class="worktree-divergence worktree-divergence-unavailable u-fs-11">No origin branch</span>
									<button
										v-if="row.checkout.behindCount"
										class="worktree-pull u-fs-11 u-fw-600"
										:disabled="pullingWorktreePath === row.checkout.path"
										@click="pullWorktree(row.checkout)"
									>
										<span v-if="pullingWorktreePath === row.checkout.path" class="async-loader"></span>
										<template v-else>Pull {{ row.checkout.behindCount }} commit{{ row.checkout.behindCount === 1 ? '' : 's' }}</template>
									</button>
									<button
										v-if="canResetWorktree(row.checkout)"
										class="worktree-reset u-fs-11 u-fw-600"
										:disabled="resettingWorktreePath === row.checkout.path"
										:title="`Reset the ${row.checkout.label} worktree to its ${row.checkout.label} branch at origin/dev`"
										@click="resetWorktree(row.checkout)"
									>
										<span v-if="resettingWorktreePath === row.checkout.path" class="async-loader"></span>
										<template v-else>Reset</template>
									</button>
								</div>
							</div>
							<div v-if="row.checkout.dirty" class="worktree-detail">
								<span class="worktree-detail-label worktree-changes-label">Changes:</span>
								<div class="worktree-changes-content u-flex u-items-center u-gap-2 u-flex-wrap">
									<span
										v-if="row.checkout.stagedCount"
										class="worktree-change-count worktree-change-staged u-fs-11 u-fw-600"
										:title="`${row.checkout.stagedCount} staged ${row.checkout.stagedCount === 1 ? 'file' : 'files'}`"
									>{{ row.checkout.stagedCount }} staged</span>
									<span
										v-if="row.checkout.unstagedCount"
										class="worktree-change-count worktree-change-unstaged u-fs-11 u-fw-600"
										:title="`${row.checkout.unstagedCount} unstaged ${row.checkout.unstagedCount === 1 ? 'file' : 'files'}`"
									>{{ row.checkout.unstagedCount }} unstaged</span>
									<span
										v-if="!row.checkout.stagedCount && !row.checkout.unstagedCount"
										class="worktree-change-count worktree-change-unstaged u-fs-11 u-fw-600"
									>Uncommitted changes</span>
								</div>
							</div>
							<div class="worktree-detail">
								<span class="worktree-detail-label worktree-pr-label">Pull request:</span>
								<div v-if="row.pr" class="worktree-pr-content u-flex u-items-center u-gap-2 u-flex-wrap">
									<button class="worktree-pr u-fs-12 u-fw-600" @click="openWorktreePullRequest(row.pr)">#{{ row.pr.number }} {{ row.pr.title }}</button>
									<span class="worktree-pr-status u-fs-11 u-fw-600" :class="`worktree-pr-status-${worktreePrStatus(row.pr).toLowerCase()}`">{{ worktreePrStatus(row.pr) }}</span>
								</div>
								<span v-else class="worktree-no-pr u-fs-12">No PR</span>
							</div>
						</div>
					</div>
				</div>
				<div v-else class="worktrees-empty u-text-center u-fs-14 u-text-tertiary">
					{{ checkoutStatus?.error || "No worktree directory is configured." }}
				</div>
			</section>
		</div>
		<div v-if="!isWorktreesMode && isEmpty" class="empty-state u-flex u-flex-col u-items-center u-justify-center u-text-center u-gap-3-5 u-fs-15 u-text-tertiary u-py-25 u-px-8">
			<span class="u-opacity-30" v-html="$icon('gitBranch', 32)"></span>
			<p class="u-m-0">No pull requests found</p>
		</div>
	</section>
</template>

<script lang="ts">
import type { GitCheckout, GitWorkspaceStatus } from '@/lib/api/gitCheckoutClient';
import { checkoutMatchesPullRequest, pullWorktreeBranch, resetWorktreeToNaturalBranch } from '@/lib/api/gitCheckoutClient';
import GitHubClient                             from '@/lib/api/githubClient';
import { boardLayout, moveOnBoard, setBoardLayout } from '@/lib/boardLayout';
import type { BoardColumn }                     from '@/lib/boardOrder';
import { boardColumnOf, hasReadyToMergeLabel, READY_TO_MERGE_LABEL, sortByOrder }       from '@/lib/boardOrder';
import type { PrStack }                         from '@/lib/prStacks';
import { findStacks }                           from '@/lib/prStacks';

import { Component, Prop, Vue } from 'vue-facing-decorator';

/** The Ready board's columns, left to right. */
const BOARD_COLUMNS: { key: BoardColumn; title: string; hiddenLabels?: Set<string> }[] = [
	{ key : 'toReview', title : 'To Review' },
	{ key : 'reviewing', title : 'Reviewing' },
	{ key : 'checks', title : 'Waiting on Checks', hiddenLabels : new Set([ READY_TO_MERGE_LABEL ]) },
];

/** Row count above which the worktree list flows into two columns, when the window is wide enough for them. */
const WORKTREE_SPLIT_THRESHOLD = 8;

/** Placeholder bar widths (px) for the loading worktree rows; varied so the skeleton does not read as a table. */
const WORKTREE_SKELETON_ROWS = [
	{ label : 132, path : 214, branch : 148, pr : 244 },
	{ label : 104, path : 178, branch : 192, pr : 198 },
	{ label : 150, path : 236, branch : 122, pr : 270 },
	{ label : 118, path : 196, branch : 168, pr : 216 },
];

/** Main board layout that categorizes PRs into columns and handles drag-and-drop reordering. */
@Component({
	emits : [ 'create-pr', 'api-error', 'show-error', 'prs-changed', 'open-pr', 'open-worktree', 'checkout-status-changed' ],
})
class PrBoard extends Vue {

	@Prop({ required : true }) readonly allPrs!: any[];
	@Prop({ required : true }) readonly currentTypeFilter!: string;
	@Prop({ required : true }) readonly currentRepo!: string;
	@Prop({ required : true }) readonly branches!: any[];
	@Prop({ required : true }) readonly user!: any;
	@Prop({ default : null }) readonly checkoutStatus!: GitWorkspaceStatus | null;
	@Prop({ default : false }) readonly checkoutStatusLoading!: boolean;
	@Prop({ default : () => [] }) readonly worktreePrs!: any[];

	boardColumns                         = BOARD_COLUMNS;
	worktreeSkeletonRows                 = WORKTREE_SKELETON_ROWS;
	resettingWorktreePath: string | null = null;
	pullingWorktreePath: string | null   = null;

	get isDraftMode(): boolean {
		return this.currentTypeFilter === 'draft';
	}

	get isWorktreesMode(): boolean {
		return this.currentTypeFilter === 'worktrees';
	}

	get hasWorktreeParent(): boolean {
		return this.checkoutStatus?.mode === 'worktree-parent';
	}

	get worktreeWorkspacePath(): string {
		return this.checkoutStatus?.hostWorkspaceDir || this.checkoutStatus?.workspaceDir || '';
	}

	/**
	 * Long lists are what actually outgrow the viewport, so the split keys off the row count rather than the
	 * window height: at this many worktrees a single column overflows every realistic window anyway.
	 */
	get splitWorktreeList(): boolean {
		return this.worktreeRows.length > WORKTREE_SPLIT_THRESHOLD;
	}

	get worktreeRows(): WorktreeRow[] {
		if (!this.hasWorktreeParent) {
			return [];
		}
		const pullRequests = [ ...this.allPrs, ...this.worktreePrs ];
		return this.checkoutStatus!.checkouts.map(checkout => ({
			checkout,
			displayPath : displayWorktreePath(checkout, this.worktreeWorkspacePath),
			pr          : pullRequests.find(pr => checkoutMatchesPullRequest(checkout, pr)) || null,
		}));
	}

	get filteredPRs(): any[] {
		let prs = this.allPrs;
		if (this.currentRepo) {
			prs = prs.filter(pr => {
				const m = pr.repository_url.match(/repos\/([^/]+\/[^/]+)/);
				return m && m[1] === this.currentRepo;
			});
		}
		return this.currentTypeFilter === 'draft' ? prs.filter(pr => pr.draft) : prs.filter(pr => !pr.draft);
	}

	/** Every column's PRs, in the order they are shown. */
	get columnPrs(): Record<BoardColumn, any[]> {
		const columns: Record<BoardColumn, any[]> = { toReview : [], reviewing : [], checks : [], drafts : [] };
		for (const pr of this.filteredPRs) {
			if (pr.state === 'open') {
				columns[boardColumnOf(pr, boardLayout)].push(pr);
			}
		}
		for (const key of Object.keys(columns) as BoardColumn[]) {
			columns[key] = sortByOrder(columns[key], boardLayout[key]);
		}
		return columns;
	}

	/**
	 * Stacks are found across drafts and ready PRs alike, so a draft in the middle of a stack does not split it,
	 * and it shows as a stand-in row pointing at the Draft board.
	 */
	get stacks(): Map<number, PrStack> {
		let prs = this.allPrs.filter(pr => pr.state === 'open');
		if (this.currentRepo) {
			prs = prs.filter(pr => (pr.repository_url.match(/repos\/([^/]+\/[^/]+)/) || [])[1] === this.currentRepo);
		}
		return findStacks(prs);
	}

	/** The column each stacked PR is listed in, for the stand-in rows that point at it from other columns. */
	get stackLocations(): Map<number, string> {
		const locations = new Map<number, string>();
		if (this.isDraftMode) {
			return locations;
		}
		for (const { key, title } of BOARD_COLUMNS) {
			for (const pr of this.columnPrs[key]) {
				if (this.stacks.has(pr.id)) {
					locations.set(pr.id, title);
				}
			}
		}
		for (const pr of this.allPrs) {
			if (pr.draft && this.stacks.has(pr.id)) {
				locations.set(pr.id, 'Drafts');
			}
		}
		return locations;
	}

	get showRepo(): boolean {
		return !this.currentRepo;
	}

	get isEmpty(): boolean {
		return this.filteredPRs.length === 0;
	}

	/**
	 * Put a dropped PR where it was let go. A column shows the members of a stack together, so the ones it holds
	 * move as one block; coming from another column, only the dragged PR changes column. Waiting on Checks is a
	 * label on GitHub, which is written after the card has moved and undone if that fails.
	 */
	async handleDrop({ prId, column, following }: { prId: string; column: BoardColumn; following: number[] }) {
		const pr = this.filteredPRs.find(p => String(p.id) === prId);
		if (!pr) {
			return;
		}

		const shownIds = this.columnPrs[column].map(p => p.id);
		const stackIds = this.stacks.get(pr.id)?.members.map(member => member.id) ?? [ pr.id ];
		const moving   = stackIds.filter(id => id === pr.id || shownIds.includes(id));
		const previous = { ...boardLayout };
		moveOnBoard(moving, column, shownIds, following.find(id => !moving.includes(id)) ?? null);

		const labelled = hasReadyToMergeLabel(pr);
		if (column === 'drafts' || labelled === (column === 'checks')) {
			return;
		}

		const labels = pr.labels ?? [];
		const repo   = pr.repository_url.match(/repos\/([^/]+\/[^/]+)/)[1];
		pr.labels    = labelled
			? labels.filter((l: any) => l.name.toLowerCase() !== READY_TO_MERGE_LABEL)
			: [ ...labels, { name : READY_TO_MERGE_LABEL, color : '6e7681' } ];
		try {
			await (labelled ? GitHubClient.removeLabel(repo, pr.number, READY_TO_MERGE_LABEL) : GitHubClient.addLabel(repo, pr.number, READY_TO_MERGE_LABEL));
			this.$emit('prs-changed');
		}
		catch (error) {
			pr.labels = labels;
			setBoardLayout(previous);
			this.$emit('api-error', error);
		}
	}

	/**
	 * The row opens its worktree, but it also hosts its own buttons. A click that started on one of those belongs
	 * to the button, including while it sits disabled mid-request — Safari and Firefox still bubble that click to
	 * the row, where `.stop` on the button can no longer intercept it, and the row would navigate away.
	 */
	openWorktree(event: MouseEvent, worktreePath: string): void {
		if ((event.target as HTMLElement | null)?.closest('button')) {
			return;
		}
		this.$emit('open-worktree', worktreePath);
	}

	openWorktreePullRequest(pr: any): void {
		const match  = pr?.repository_url?.match(/repos\/([^/]+)\/([^/]+)/);
		const number = Number(pr?.number);
		if (!match || !Number.isInteger(number)) {
			return;
		}
		this.$emit('open-pr', { owner : match[1], repo : match[2], number });
	}

	worktreePrStatus(pr: any): string {
		if (pr?.merged) {
			return 'Merged';
		}
		if (pr?.draft) {
			return 'Draft';
		}
		return pr?.state === 'open' ? 'Open' : 'Closed';
	}

	hasOriginCounterpart(checkout: GitCheckout): boolean {
		return checkout.aheadCount !== undefined && checkout.behindCount !== undefined;
	}

	branchDivergenceText(checkout: GitCheckout): string {
		return `↑ ${checkout.aheadCount} ahead · ↓ ${checkout.behindCount} behind`;
	}

	canResetWorktree(checkout: GitCheckout): boolean {
		return checkout.branch !== checkout.label;
	}

	async resetWorktree(checkout: GitCheckout): Promise<void> {
		if (this.resettingWorktreePath === checkout.path) {
			return;
		}
		if (!window.confirm(`Reset the ${checkout.label} worktree to its ${checkout.label} branch at the latest origin/dev? This permanently discards all uncommitted changes, including unstaged files.`)) {
			return;
		}

		this.resettingWorktreePath = checkout.path;
		try {
			this.$emit('checkout-status-changed', await resetWorktreeToNaturalBranch(checkout.path));
		}
		catch (error) {
			this.$emit('api-error', error);
		}
		finally {
			this.resettingWorktreePath = null;
		}
	}

	async pullWorktree(checkout: GitCheckout): Promise<void> {
		if (this.pullingWorktreePath === checkout.path) {
			return;
		}
		this.pullingWorktreePath = checkout.path;
		try {
			this.$emit('checkout-status-changed', await pullWorktreeBranch(checkout.path));
		}
		catch (error) {
			this.$emit('api-error', error);
		}
		finally {
			this.pullingWorktreePath = null;
		}
	}

}

export default PrBoard;

function relativeWorktreePath(path: string, workspaceDir: string): string {
	const prefix = `${workspaceDir.replace(/\/+$/, '')}/`;
	return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function displayWorktreePath(checkout: GitCheckout, workspaceDir: string): string {
	const path = relativeWorktreePath(checkout.hostPath || checkout.path, workspaceDir);
	return path === checkout.label ? '' : path;
}

interface WorktreeRow {
	checkout: GitCheckout;
	displayPath: string;
	pr: any | null;
}
</script>

<style>
.pr-columns {
	grid-template-columns: repeat(3, minmax(0, 1fr));
	/* The row fills the viewport when the board is short and grows with the tallest column when it is not. */
	grid-template-rows: minmax(min-content, 1fr);
	align-content: start;
	max-width: var(--content-max-width);
	overflow-y: auto;
	/* `none` rather than `contain`: contain still rubber-bands this scroller at its own edges. */
	overscroll-behavior: none;
}

/* Three columns stay side by side for as long as a card is readable in one, then stack in the same order. */
@media (max-width: 820px) {
	.pr-columns {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: none;
		grid-auto-rows: min-content;
	}
}

.drafts-view,
.worktrees-view {
	flex: 1;
	min-height: 0;
	max-width: var(--content-max-width);
	overflow-y: auto;
	overscroll-behavior: none;
}

.drafts-column {
	max-width: 600px;
}

.worktrees-view {
	max-width: 1160px;
	font-size: 15px;
}

.worktrees-view .u-fs-12 {
	font-size: 13px;
}

.worktrees-view .u-fs-14 {
	font-size: 15px;
}

.worktrees-view .u-fs-16 {
	font-size: 17px;
}

.worktrees-panel {
	background: var(--bg-secondary);
	border: 1px solid var(--border);
	border-radius: var(--radius-md);
	overflow: hidden;
}

.worktrees-panel-header,
.worktree-row {
	padding: var(--u-4) var(--u-5);
}

.worktrees-panel-header {
	border-bottom: 1px solid var(--border);
}

.worktree-row-openable {
	cursor: pointer;
	transition: background var(--transition);
}

.worktree-row-openable:hover {
	background: var(--bg-tertiary);
}

.worktree-row-openable:focus-visible {
	outline: 2px solid var(--accent-blue);
	outline-offset: -2px;
}

.worktree-row + .worktree-row {
	border-top: 1px solid var(--border);
}

.worktree-row {
	display: grid;
	grid-template-columns: minmax(260px, 1fr) minmax(460px, 640px);
	align-items: center;
	gap: var(--u-4);
}

@media (max-width: 820px) {
	.worktree-row {
		grid-template-columns: minmax(0, 1fr);
	}
}

/*
 * Short viewports have width to spare, so flow the list into two balanced columns rather than scrolling it.
 * `columns` takes the second column only when both still clear its width, so narrow windows stay single-column
 * on their own without a second breakpoint; the rows stack internally to fit the halved width.
 */
/*
 * A long list has width to spare, so flow it into balanced columns rather than one tall scroll. `columns` takes
 * the highest count whose columns all still clear the stated width, stepping 3 -> 2 -> 1 as the window narrows
 * (at ~1490px and ~1010px here), so the whole ladder needs no breakpoints; rows stack to fit the split width.
 */
.worktrees-view-split {
	max-width: 2000px;
}

.worktrees-view-split .worktree-list {
	columns: 3 480px;
	column-gap: 0;
	column-rule: 1px solid var(--border);
}

.worktrees-view-split .worktree-row {
	grid-template-columns: minmax(0, 1fr);
	break-inside: avoid;
}

.worktree-workspace-path {
	color: var(--accent-purple);
}

.worktree-path {
	margin-top: var(--u-1);
	max-width: 620px;
}

.worktree-details {
	display: flex;
	flex-direction: column;
	gap: var(--u-1-5);
	min-width: 0;
	width: 100%;
}

.worktree-detail {
	display: grid;
	grid-template-columns: 104px minmax(0, 1fr);
	align-items: center;
	text-align: left;
	gap: var(--u-2);
}

.worktree-detail-label {
	font-size: 11px;
	font-weight: 700;
	letter-spacing: 0.06em;
	text-transform: uppercase;
}

.worktree-branch-label {
	color: var(--accent-green);
}

.worktree-pr-label {
	color: var(--accent-blue);
}

.worktree-changes-label {
	color: var(--accent-orange);
}

.worktree-change-count {
	padding: 3px var(--u-2);
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	white-space: nowrap;
}

.worktree-change-staged {
	border-color: var(--accent-green);
	background: var(--chip-green-bg);
	color: var(--accent-green);
}

.worktree-change-unstaged {
	border-color: var(--accent-orange);
	background: var(--chip-orange-bg);
	color: var(--accent-orange);
}

.worktree-branch {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	text-align: left;
	padding: 3px var(--u-2);
	border-radius: var(--radius-sm);
	background: var(--chip-green-bg);
	color: var(--accent-green);
}

.worktree-divergence {
	color: var(--text-secondary);
}

.worktree-divergence-unavailable {
	color: var(--text-tertiary);
}

.worktree-pull {
	padding: 3px var(--u-2);
	border: 1px solid var(--accent-green);
	border-radius: var(--radius-sm);
	background: var(--accent-green-faint-bg);
	color: var(--accent-green);
	cursor: pointer;
	font-family: inherit;
}

.worktree-pull:hover:not(:disabled) {
	background: var(--accent-green-selected-bg);
}

.worktree-pull:disabled {
	cursor: wait;
	opacity: 0.7;
}

.worktree-pull .async-loader {
	width: 32px;
	height: 6px;
}

.worktree-pr {
	width: fit-content;
	max-width: 100%;
	text-align: left;
	white-space: normal;
	border: 1px solid var(--accent-blue);
	border-radius: var(--radius-sm);
	background: var(--chip-blue-bg);
	color: var(--accent-blue);
	cursor: pointer;
	font-family: inherit;
	padding: 3px var(--u-2);
}

.worktree-pr-status,
.worktree-reset {
	padding: 3px var(--u-2);
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	white-space: nowrap;
}

.worktree-pr-status-open {
	border-color: var(--accent-blue);
	background: var(--chip-blue-bg);
	color: var(--accent-blue);
}

.worktree-pr-status-draft {
	border-color: var(--accent-orange);
	background: var(--chip-orange-bg);
	color: var(--accent-orange);
}

.worktree-pr-status-merged {
	border-color: var(--accent-purple);
	background: var(--chip-purple-bg);
	color: var(--accent-purple);
}

.worktree-pr-status-closed {
	background: var(--muted-bg);
	color: var(--text-tertiary);
}

.worktree-reset {
	background: var(--btn-secondary-bg);
	color: var(--text-secondary);
	cursor: pointer;
	font-family: inherit;
}

.worktree-reset:hover:not(:disabled) {
	border-color: var(--accent-green);
	color: var(--accent-green);
}

.worktree-reset:disabled {
	cursor: wait;
	opacity: 0.7;
}

.worktree-reset .async-loader {
	width: 32px;
	height: 6px;
}

.worktree-pr:hover {
	text-decoration: underline;
}

.worktree-no-pr {
	width: fit-content;
	padding: 3px var(--u-2);
	border-radius: var(--radius-sm);
	background: var(--muted-bg);
	color: var(--text-tertiary);
	text-align: left;
}

.worktrees-empty {
	padding: var(--u-8) var(--u-5);
}

.worktree-skeleton-count {
	width: 18px;
	height: 13px;
}

.worktree-skeleton-label {
	height: 15px;
}

.worktree-skeleton-path {
	height: 13px;
	margin-top: var(--u-1-5);
}

.worktree-skeleton-detail-label {
	width: 76px;
	height: 11px;
}

.worktree-skeleton-chip {
	height: 21px;
	border-radius: var(--radius-sm);
}

.worktree-skeleton-status {
	width: 58px;
}

.worktree-skeleton-divergence {
	width: 118px;
	height: 11px;
}

.pr-column {
	background: var(--bg-secondary);
	border: 1px solid var(--border);
	border-radius: var(--radius-md);
	display: flex;
	flex-direction: column;
	min-height: 200px;
}

.pr-column-header {
	border-bottom: 1px solid var(--border);
	position: sticky;
	top: 0;
	background: var(--bg-secondary);
	border-radius: var(--radius-md) var(--radius-md) 0 0;
	z-index: 1;
}

html[data-color-scheme="light"] .pr-column-header {
	background: #eceef2;
}
</style>
