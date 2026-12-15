<template>
	<pr-modal-dialog
		:open="open"
		title="Merge pull request?"
		title-id="pr-merge-confirm-title"
		:close-disabled="merging"
		@close="$emit('close')"
	>
		<p v-if="blockedBy" class="pr-merge-confirm-body">
			<strong>#{{ prNumber }}</strong> is stacked on <strong>#{{ blockedBy }}</strong>, which has to merge first. PRism can merge it
			for you once <strong>#{{ blockedBy }}</strong> has merged and every check on <strong>#{{ prNumber }}</strong> passes again
			after it is rebased.
		</p>
		<p v-else class="pr-merge-confirm-body">
			This will squash all commits into one and merge
			<span class="pr-merge-confirm-repo">{{ owner }}/{{ repo }}</span>
			<strong>#{{ prNumber }}</strong> into <strong>{{ baseRef }}</strong>.
		</p>
		<p v-if="offerAutoMerge" class="pr-merge-confirm-body">
			<strong>Merge when ready</strong> squash-merges it as soon as every check passes and GitHub allows the merge, then
			does everything below. The PRism server does the watching, so this page can be closed; a worktree with uncommitted
			changes is left alone.
		</p>
		<label v-if="offerAutoMerge && autoMergePreview?.reviewRequired" class="pr-merge-confirm-bypass u-flex u-gap-2">
			<input v-model="skipReview" type="checkbox" :disabled="merging || arming" />
			<span>
				Don't wait for a review: merge once every check passes
				<span class="pr-merge-confirm-repo">(bypasses the required review — needs bypass permission on {{ repo }})</span>
			</span>
		</label>
		<p v-if="offerAutoMerge && autoMergeBlocker" class="pr-merge-confirm-body pr-merge-confirm-now u-fs-13">
			Right now: {{ autoMergeBlocker }}.
		</p>
		<template v-if="upstack.length">
			<p class="pr-merge-confirm-body">
				{{ upstack.length === 1 ? 'This PR is' : 'These PRs are' }} stacked on it and stay open. Once it merges, PRism rebases
				{{ upstack.length === 1 ? 'it' : 'each' }} onto the layer below, the lowest onto
				<template v-if="blockedBy">the branch it merges into</template><strong v-else>{{ baseRef }}</strong>, and
				force-pushes, so {{ upstack.length === 1 ? 'it shows' : 'each shows' }} only its own changes:
			</p>
			<ul class="pr-merge-confirm-stack u-flex u-flex-col u-gap-1">
				<li v-for="layer in upstack" :key="layer.number" class="u-flex u-items-baseline u-gap-2 u-min-w-0">
					<strong class="u-flex-shrink-0">#{{ layer.number }}</strong>
					<span class="u-min-w-0 u-truncate">{{ layer.title }}</span>
				</li>
			</ul>
			<p v-for="layer in staleLayers" :key="`stale-${layer.number}`" class="pr-merge-confirm-warning">
				<strong>#{{ layer.number }}</strong> is missing {{ layer.missing!.length === 1 ? 'a commit' : `${layer.missing!.length} commits` }} of
				<strong>{{ layer.baseRef }}</strong>:
				<template v-for="(commit, index) in layer.missing!.slice(0, 3)" :key="commit.sha">
					{{ index ? ', ' : '' }}<span class="pr-merge-confirm-commit u-font-mono">{{ commit.sha.slice(0, 8) }}</span> “{{ commit.subject }}”
				</template>
				<template v-if="layer.missing!.length > 3">and {{ layer.missing!.length - 3 }} more</template>.
				Its own commits will be rebased past {{ layer.missing!.length === 1 ? 'it' : 'them' }}, and if they touch the same lines the rebase
				stops, leaving #{{ layer.number }} and anything stacked on it for you to rebase by hand. Bring
				<strong>{{ layer.baseRef }}</strong> into it first to avoid that.
			</p>
		</template>
		<p v-if="resetWorktreeLabels.length" class="pr-merge-confirm-body">
			<template v-if="resetWorktreeLabels.length === 1">
				The <strong>{{ resetWorktreeLabels[0] }}</strong> worktree will then be reset to its <strong>{{ resetWorktreeLabels[0] }}</strong>
				branch
			</template>
			<template v-else>
				The <strong>{{ resetWorktreeLabels.join(', ') }}</strong> worktrees will then each be reset to their own branch
			</template>
			at the latest origin/dev, discarding any uncommitted changes there.
		</p>
		<p v-if="unmetRequirements && !blockedBy" class="pr-merge-confirm-warning">
			Not all merge requirements appear to be met (for example failing or pending checks, merge conflicts, or branch protection).
			You can still try to merge, or cancel and fix issues on GitHub.
		</p>
		<label v-if="unmetRequirements && !blockedBy" class="pr-merge-confirm-bypass u-flex u-gap-2">
			<input v-model="bypassRules" type="checkbox" :disabled="merging" />
			<span>
				Merge without waiting for requirements to be met
				<span class="pr-merge-confirm-repo">(bypass rules — needs bypass permission on {{ repo }})</span>
			</span>
		</label>
		<div class="pr-merge-confirm-actions u-flex u-justify-end u-gap-2-5 u-flex-wrap">
			<button type="button" class="btn btn-secondary" :disabled="merging || arming" @click="$emit('close')">Cancel</button>
			<button
				v-if="!blockedBy"
				type="button"
				class="btn"
				:class="offerAutoMerge && !bypassRules ? 'btn-secondary' : 'pr-merge-confirm-submit'"
				:disabled="merging || arming"
				@click="$emit('confirm', unmetRequirements && bypassRules)"
			>
				<span v-if="merging" class="async-loader"></span>
				<template v-else>Squash and merge</template>
			</button>
			<button
				v-if="offerAutoMerge"
				type="button"
				class="btn pr-merge-confirm-submit"
				:disabled="merging || arming || bypassRules"
				@click="$emit('auto-merge', skipReview)"
			>
				<span v-if="arming" class="async-loader"></span>
				<template v-else>Merge when ready</template>
			</button>
		</div>
	</pr-modal-dialog>
</template>

<script setup lang="ts">
import PrModalDialog             from '@/components/pr/PrModalDialog.vue';
import type { StackLayer }       from '@/lib/api/gitCheckoutClient';
import type { AutoMergePreview } from '@/lib/autoMerge';

import { computed, ref, watch } from 'vue';

const props = defineProps<{
	open: boolean;
	owner: string;
	repo: string;
	prNumber: number;
	baseRef: string;
	/** Open PRs stacked on this one, lowest first; they are rebased once it merges. */
	upstack: StackLayer[];
	unmetRequirements: boolean;
	resetWorktreeLabels: string[];
	merging: boolean;
	/** Offer to merge it once it can: when its checks or rules are not there yet, or it waits on a PR below. */
	offerAutoMerge: boolean;
	arming: boolean;
	/** The open PR this one is stacked on; it cannot merge now, only be armed to merge after that one. */
	blockedBy?: number | null;
	/** What auto-merge would wait for right now, as the server sees it, with and without waiting for a review. */
	autoMergePreview?: AutoMergePreview | null;
}>();

defineEmits<{ close: []; confirm: [bypassRules: boolean]; 'auto-merge': [skipReview: boolean] }>();

/** Not waiting for a required review is chosen per PR, so it starts unticked each time the dialog opens. */
const skipReview = ref(false);

const autoMergeBlocker = computed(() => {
	const preview = props.autoMergePreview;
	if (!preview) {
		return null;
	}
	return skipReview.value ? preview.blockerSkippingReview : preview.blocker;
});

/** Stacked PRs that lack commits of the layer below, so their rebase after the merge may stop on a conflict. */
const staleLayers = computed(() => props.upstack.filter(layer => layer.missing?.length));

/** Bypassing rules is a choice made per merge, so it starts unticked each time the dialog opens. */
const bypassRules = ref(false);
watch(() => props.open, open => {
	if (open) {
		bypassRules.value = false;
		skipReview.value  = false;
	}
});
</script>

<style>
.pr-merge-confirm-commit {
	font-size: 12px;
}

.pr-merge-confirm-now {
	color: var(--text-secondary);
}

.pr-merge-confirm-stack {
	margin: 0 0 var(--u-3);
	padding: 0 0 0 var(--u-4);
	font-size: 13px;
}
</style>
