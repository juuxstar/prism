<template>
	<div class="pr-number-search u-relative u-flex-shrink-0" role="search" @focusout="onFocusOut">
		<span class="search-icon u-absolute u-flex u-items-center u-text-tertiary u-pointer-none" aria-hidden="true" v-html="$icon('search', 13)"></span>
		<input
			v-model="query"
			class="u-fs-13 u-w-full u-box-border"
			type="text"
			inputmode="numeric"
			placeholder="PR number"
			spellcheck="false"
			autocomplete="off"
			role="combobox"
			aria-label="Find a pull request by number"
			aria-controls="pr-number-results"
			:aria-expanded="showPanel"
			:aria-activedescendant="showPanel && activeIndex >= 0 ? 'pr-number-result-' + activeIndex : undefined"
			@focus="open = true"
			@keydown.enter.prevent="onEnter"
			@keydown.down.prevent="moveActive(1)"
			@keydown.up.prevent="moveActive(-1)"
			@keydown.escape="reset"
		/>
		<!-- Pressing the mouse here must not blur the input, or the panel would close before the click lands. -->
		<div v-if="showPanel" class="panel u-absolute u-top-full u-left-0 u-mt-1 u-overflow-y-auto" @mousedown.prevent>
			<div v-if="results.length" id="pr-number-results" role="listbox" aria-label="Pull requests">
				<a
					v-for="(pr, index) in results"
					:id="'pr-number-result-' + index"
					:key="keyOf(pr)"
					class="result u-flex u-items-center u-gap-2 u-py-2 u-px-3 u-fs-13 u-text-secondary"
					:class="{ active : index === activeIndex }"
					:href="`/pull-request/${pr.owner}/${pr.repo}/${pr.number}`"
					role="option"
					tabindex="-1"
					:aria-selected="index === activeIndex"
					@mousemove="activeKey = keyOf(pr)"
					@click="onResultClick($event, pr)"
				>
					<span class="u-fw-600 u-text-primary">#{{ pr.number }}</span>
					<span class="u-flex-1 u-min-w-0">
						<span class="u-block u-truncate">{{ pr.title }}</span>
						<span v-if="!currentRepo" class="u-block u-truncate u-fs-11 u-text-tertiary">{{ pr.owner }}/{{ pr.repo }}</span>
					</span>
					<span class="u-fs-11 u-fw-600" :class="'state-' + pr.state.toLowerCase()">{{ pr.state }}</span>
				</a>
			</div>
			<div v-if="message" class="u-py-2 u-px-3 u-fs-12 u-text-tertiary" role="status">{{ message }}</div>
		</div>
	</div>
</template>

<script lang="ts">
import GitHubClient            from '@/lib/api/githubClient';
import type { PrSearchResult } from '@/lib/prSearch';
import { findOnBoard, mergeResults, parsePrNumber, resultKey } from '@/lib/prSearch';

import { Component, Prop, Vue, Watch } from 'vue-facing-decorator';

/** Lets a number be typed to its end before GitHub is asked about it. */
const LOOKUP_DELAY_MS = 300;

/**
 * Finds a pull request by its number. The board answers as the digits are typed, but it only holds open PRs, so
 * GitHub is asked for the exact number as well, which is what turns up merged and closed ones.
 */
@Component({ emits : [ 'open-pr', 'api-error' ] })
export default class PrNumberSearch extends Vue {

	@Prop({ required : true }) readonly prs!: any[];
	@Prop({ required : true }) readonly repos!: string[];
	/** Limits the search to one repository; empty searches them all. */
	@Prop({ required : true }) readonly currentRepo!: string;

	query                   = '';
	open                    = false;
	found: PrSearchResult[] = [];
	looking                 = false;
	lookupError             = '';
	/** The result picked with the arrows or the mouse, by key so that a late answer cannot shift it onto another. */
	activeKey = '';
	keyOf     = resultKey;

	private _lookupTimer: ReturnType<typeof setTimeout> | null = null;
	/** Claims each lookup, so an answer for a number since typed over is dropped. */
	private _lookupRequest                                     = 0;
	/** Enter came before GitHub's answer, which then opens the PR itself if it is the only one. */
	private _openWhenFound                                     = false;

	get number(): number | null {
		return parsePrNumber(this.query);
	}

	get results(): PrSearchResult[] {
		return this.number === null ? [] : mergeResults(findOnBoard(this.prs, this.number, this.currentRepo), this.found, this.number);
	}

	/** Without a pick, the first result with exactly the number typed; a longer number has to be picked. */
	get activeIndex(): number {
		const picked = this.results.findIndex(pr => resultKey(pr) === this.activeKey);
		return picked >= 0 ? picked : this.results.findIndex(pr => pr.number === this.number);
	}

	get showPanel(): boolean {
		return this.open && this.query.trim() !== '';
	}

	get message(): string {
		if (this.number === null) {
			return 'Type a PR number, such as 123';
		}
		if (this.looking) {
			return 'Searching GitHub…';
		}
		if (this.lookupError) {
			return `Could not search GitHub: ${this.lookupError}`;
		}
		return this.results.some(pr => pr.number === this.number) ? '' : `No PR #${this.number} in ${this.currentRepo || 'your repositories'}`;
	}

	@Watch('number')
	@Watch('currentRepo')
	onSearchChange() {
		this.cancelLookup();
		this.found       = [];
		this.activeKey   = '';
		this.lookupError = '';
		if (this.number !== null) {
			this.looking      = true;
			this._lookupTimer = setTimeout(() => void this.lookUp(), LOOKUP_DELAY_MS);
		}
	}

	beforeUnmount() {
		this.cancelLookup();
	}

	private async lookUp() {
		clearTimeout(this._lookupTimer ?? undefined);
		this._lookupTimer = null;
		const request     = ++this._lookupRequest;
		try {
			const found = await GitHubClient.findPullRequestsByNumber(this.currentRepo ? [ this.currentRepo ] : this.repos, this.number!);
			if (request !== this._lookupRequest) {
				return;
			}
			this.found = found;
			if (this._openWhenFound && found.length === 1) {
				this.openPr(found[0]);
			}
		}
		catch (error: any) {
			if (request !== this._lookupRequest) {
				return;
			}
			this.lookupError = error.message;
			this.$emit('api-error', error);
		}
		this.looking        = false;
		this._openWhenFound = false;
	}

	private cancelLookup() {
		clearTimeout(this._lookupTimer ?? undefined);
		this._lookupTimer = null;
		this._lookupRequest++;
		this._openWhenFound = false;
		this.looking        = false;
	}

	onEnter() {
		this.open = true;
		if (this.activeIndex >= 0) {
			this.openPr(this.results[this.activeIndex]);
		}
		else if (this.looking) {
			this._openWhenFound = true;
			if (this._lookupTimer) {
				void this.lookUp();
			}
		}
	}

	moveActive(step: number) {
		const { length } = this.results;
		if (length) {
			const from     = this.activeIndex < 0 && step < 0 ? 0 : this.activeIndex;
			this.activeKey = resultKey(this.results[(from + step + length) % length]);
			void this.$nextTick(() => this.$el.querySelector('.result.active')?.scrollIntoView({ block : 'nearest' }));
		}
	}

	/** A modified click is left to the browser, which opens the PR in a tab of its own. */
	onResultClick(event: MouseEvent, pr: PrSearchResult) {
		if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
			event.preventDefault();
			this.openPr(pr);
		}
	}

	onFocusOut(event: FocusEvent) {
		if (!this.$el.contains(event.relatedTarget as Node | null)) {
			this.open           = false;
			this._openWhenFound = false;
		}
	}

	reset() {
		this.query = '';
	}

	private openPr(pr: PrSearchResult) {
		this.reset();
		this.$emit('open-pr', { owner : pr.owner, repo : pr.repo, number : pr.number });
	}

}
</script>

<style>
.pr-number-search {
	width: 116px;

	.search-icon {
		top: 0;
		bottom: 0;
		left: 9px;
	}

	input {
		padding: 5px 8px 5px 28px;
		color: var(--text-primary);
		background: var(--bg-primary);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		font-family: inherit;
		transition: border-color var(--transition);
	}

	input:hover {
		border-color: var(--border-hover);
	}

	input:focus {
		outline: none;
		border-color: var(--focus-ring);
		box-shadow: 0 0 0 1px var(--focus-ring);
	}

	.panel {
		width: min(380px, 80vw);
		max-height: 60vh;
		background: var(--bg-secondary);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-lg);
	}

	.result {
		text-decoration: none;
	}

	.result.active {
		background: var(--bg-tertiary);
	}

	.state-open {
		color: var(--accent-green);
	}

	.state-draft,
	.state-closed {
		color: var(--text-tertiary);
	}

	.state-merged {
		color: var(--accent-purple);
	}
}
</style>
