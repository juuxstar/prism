<template>
	<div v-if="finished.length" class="auto-merge-notice u-flex u-flex-col u-gap-1-5 u-py-2 u-px-6 u-fs-13 u-sticky u-z-99" role="status">
		<div v-for="entry in finished" :key="entry.repo + '#' + entry.number" class="u-flex u-items-start u-gap-2" :class="'auto-merge-notice-' + tone(entry)">
			<span class="u-flex-shrink-0 u-pt-0-5" v-html="$icon(tone(entry) === 'ok' ? 'checkmark' : 'warning', 14)"></span>
			<div class="u-flex-1 u-min-w-0">
				<div>
					<strong>#{{ entry.number }}</strong> {{ entry.title }}
					<span class="u-fw-600">· {{ headline(entry) }}</span>
				</div>
				<ul v-if="entry.problems?.length" class="auto-merge-notice-problems u-m-0">
					<li v-for="problem in entry.problems" :key="problem">{{ problem }}</li>
				</ul>
			</div>
			<button type="button" class="auto-merge-notice-dismiss u-fs-18 u-leading-1 u-px-1" title="Dismiss" @click="dismiss(entry)">×</button>
		</div>
	</div>
</template>

<script lang="ts">
import { type AutoMergeEntry, autoMergeState, removeAutoMerge } from '@/lib/autoMerge';

import { Component, Vue } from 'vue-facing-decorator';

/**
 * How auto-merges ended, shown across the top of PRism until dismissed: the merge happens on the server while
 * nobody may be looking, so a PR that merged, or a stack it left needing a hand, has to be reported here.
 */
@Component
class AutoMergeNotice extends Vue {

	get finished(): AutoMergeEntry[] {
		return autoMergeState.entries.filter(entry => entry.state === 'merged' || entry.state === 'failed');
	}

	tone(entry: AutoMergeEntry): 'ok' | 'warning' {
		return entry.state === 'merged' && !entry.problems?.length ? 'ok' : 'warning';
	}

	headline(entry: AutoMergeEntry): string {
		if (entry.state === 'failed') {
			return `Auto-merge stopped: ${entry.message}`;
		}
		return entry.problems?.length ? 'Auto-merged, but the stack needs a hand' : 'Auto-merged';
	}

	async dismiss(entry: AutoMergeEntry): Promise<void> {
		await removeAutoMerge(entry.repo, entry.number).catch(() => undefined);
	}

}

export default AutoMergeNotice;
</script>

<style>
.auto-merge-notice {
	top: 50px; /* ds-allow-hardcode: sits under the 50px app header, as the rate-limit banner does */
	background: var(--bg-secondary);
	border-bottom: 1px solid var(--border);
	color: var(--text-primary);
}

.auto-merge-notice-ok > span:first-child {
	color: var(--accent-green);
}

.auto-merge-notice-warning > span:first-child {
	color: var(--accent-orange);
}

.auto-merge-notice-problems {
	padding-left: var(--u-4);
	color: var(--text-secondary);
}

.auto-merge-notice-dismiss {
	background: none;
	border: none;
	padding-block: 0;
	color: var(--text-secondary);
	cursor: pointer;
}

.auto-merge-notice-dismiss:hover {
	color: var(--text-primary);
}
</style>
