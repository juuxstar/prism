<template>
	<header class="header u-flex u-items-center u-justify-between u-py-3-5 u-px-6 u-flex-shrink-0 u-sticky u-top-0 u-z-100 u-gap-4">
		<div class="header-left u-flex u-items-center u-gap-3 u-min-w-0 u-flex-1">
			<img class="logo" src="/icons/prism.svg" alt="" width="36" height="36" />
			<h1 class="title u-m-0 u-fs-18 u-fw-600 u-text-primary">PRism</h1>
			<select class="repo-select u-fs-13 u-truncate u-min-w-0 u-ml-4" :value="currentRepo" @change="onRepoChange">
				<option value="">All repositories</option>
				<option v-for="repo in repos" :key="repo" :value="repo">{{ repo }}</option>
			</select>
			<pr-number-search v-if="user" :prs="prs" :repos="repos" :current-repo="currentRepo" @open-pr="$emit('open-pr', $event)" @api-error="$emit('api-error', $event)" />
		</div>
		<!-- Sized to the switch alone, so the equal side columns centre it exactly, as the pull request view's tabs are. -->
		<div class="header-center u-flex u-items-center u-justify-center">
			<div class="type-filters u-flex u-items-center u-gap-0-5 u-p-0-5">
				<button class="type-filter-btn" :class="{ active : currentTypeFilter === 'ready' }" @click="$emit('set-type-filter', 'ready')">Ready</button>
				<button class="type-filter-btn" :class="{ active : currentTypeFilter === 'draft' }" @click="$emit('set-type-filter', 'draft')">Draft</button>
				<button class="type-filter-btn" :class="{ active : currentTypeFilter === 'worktrees' }" @click="$emit('set-type-filter', 'worktrees')">Worktrees</button>
			</div>
		</div>
		<!-- Refresh leads this column, so it sits beside the switch without counting towards its centring. -->
		<div class="header-right u-flex u-items-center u-justify-between u-gap-3 u-flex-1">
			<div class="header-tabs-aside u-flex u-items-center u-gap-2">
				<header-refresh-button v-if="user" :refreshing="refreshing" :background="backgroundRefreshing" subject="pull requests" @refresh="$emit('refresh')" />
			</div>
			<div class="header-right-end u-flex u-items-center u-gap-3">
				<pinned-pr-bar v-if="user" align="right" @open-pr="$emit('open-pr', $event)" />
				<settings-popup v-if="user" :user="settingsUser" @logout="$emit('logout')" />
			</div>
		</div>
	</header>
</template>

<script lang="ts">
import HeaderRefreshButton from '@/components/pr/HeaderRefreshButton.vue';
import PinnedPrBar         from '@/components/pr/PinnedPrBar.vue';
import PrNumberSearch      from '@/components/pr/PrNumberSearch.vue';
import SettingsPopup       from '@/components/pr/SettingsPopup.vue';

import { Component, Prop, Vue } from 'vue-facing-decorator';

/** Top navigation bar with repo selector, search by PR number, type filters, pinned PRs, refresh, and user info. */
@Component({
	components : { HeaderRefreshButton, PinnedPrBar, PrNumberSearch, SettingsPopup },
	emits      : [ 'set-type-filter', 'set-repo', 'refresh', 'logout', 'open-pr', 'api-error' ],
})
class AppHeader extends Vue {

	@Prop({ required : true }) readonly user!: Record<string, unknown> | null;
	/** The board's PRs, for the search to answer from before GitHub does. */
	@Prop({ required : true }) readonly prs!: any[];
	@Prop({ required : true }) readonly repos!: string[];
	@Prop({ required : true }) readonly currentRepo!: string;
	@Prop({ required : true }) readonly currentTypeFilter!: string;
	@Prop({ required : true }) readonly refreshing!: boolean;
	@Prop({ default : false }) readonly backgroundRefreshing!: boolean;
	/** Board data counter — lets the pinned strip pick up check state the board already refreshed. */

	get settingsUser(): { login: string; avatar_url?: string } | null {
		if (!this.user) {
			return null;
		}
		return {
			login      : String(this.user.login ?? ''),
			avatar_url : typeof this.user.avatar_url === 'string' ? this.user.avatar_url : undefined,
		};
	}

	onRepoChange(e: Event) {
		this.$emit('set-repo', (e.target as HTMLSelectElement).value);
	}

}

export default AppHeader;
</script>

<style>
.header {
	background: var(--bg-secondary);
	border-bottom: 1px solid var(--border);
}

html[data-color-scheme="light"] .header {
	background: #e4e7ec;
}

/* Narrower than this the search squeezes the repository select away, and then the header runs past the viewport. */
@media (max-width: 960px) {
	.header {
		flex-wrap: wrap;
		gap: var(--u-2);
	}

	/* Equal thirds cannot wrap, so each group takes its own width and the centre one wraps under the left. */
	.header-left,
	.header-center,
	.header-right,
	.header-right-end {
		flex: 0 1 auto;
		flex-wrap: wrap;
		gap: var(--u-2);
		min-width: 0;
	}

	.header-left .repo-select {
		margin-left: 0;
	}
}

.logo {
	width: 36px;
	height: 36px;
	border-radius: 9px;
	flex-shrink: 0;
}

.repo-select {
	padding: 5px 28px 5px 10px;
	background: var(--bg-primary);
	color: var(--text-secondary);
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	font-family: inherit;
	cursor: pointer;
	appearance: none;
	background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='%238b949e'%3E%3Cpath d='M4.427 7.427l3.396 3.396a.25.25 0 0 0 .354 0l3.396-3.396A.25.25 0 0 0 11.396 7H4.604a.25.25 0 0 0-.177.427Z'/%3E%3C/svg%3E");
	background-repeat: no-repeat;
	background-position: right 8px center;
	max-width: 240px;
	transition: all var(--transition);
}

.repo-select:hover {
	border-color: var(--border-hover);
	color: var(--text-primary);
}

.repo-select:focus {
	outline: none;
	border-color: var(--focus-ring);
	box-shadow: 0 0 0 1px var(--focus-ring);
}

.repo-select option {
	background: var(--bg-secondary);
	color: var(--text-primary);
}

.type-filters {
	background: var(--bg-primary);
	border-radius: var(--radius-sm);
	border: 1px solid var(--border);
}

.type-filter-btn {
	padding: var(--u-1) var(--u-3);
	border: none;
	background: transparent;
	color: var(--text-tertiary);
	font-size: 12px;
	font-weight: 500;
	border-radius: var(--u-1);
	cursor: pointer;
	transition: all var(--transition);
	font-family: inherit;
}

.type-filter-btn:hover {
	color: var(--text-secondary);
}

.type-filter-btn.active {
	color: var(--text-primary);
	background: var(--bg-tertiary);
}
</style>
