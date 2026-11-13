<template>
	<pr-modal-dialog
		:open="open"
		title="Merge pull request?"
		title-id="pr-merge-confirm-title"
		:close-disabled="merging"
		@close="$emit('close')"
	>
		<p class="pr-merge-confirm-body">
			This will squash all commits into one and merge
			<span class="pr-merge-confirm-repo">{{ owner }}/{{ repo }}</span>
			<strong>#{{ prNumber }}</strong> into <strong>{{ baseRef }}</strong>.
		</p>
		<template v-if="upstack.length">
			<p class="pr-merge-confirm-body">
				{{ upstack.length === 1 ? 'This PR is' : 'These PRs are' }} stacked on it and stay open. Once it merges, PRism rebases
				{{ upstack.length === 1 ? 'it' : 'each' }} onto the layer below, the lowest onto <strong>{{ baseRef }}</strong>, and
				force-pushes, so {{ upstack.length === 1 ? 'it shows' : 'each shows' }} only its own changes:
			</p>
			<ul class="pr-merge-confirm-stack u-flex u-flex-col u-gap-1">
				<li v-for="layer in upstack" :key="layer.number" class="u-flex u-items-baseline u-gap-2 u-min-w-0">
					<strong class="u-flex-shrink-0">#{{ layer.number }}</strong>
					<span class="u-min-w-0 u-truncate">{{ layer.title }}</span>
				</li>
			</ul>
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
		<p v-if="unmetRequirements" class="pr-merge-confirm-warning">
			Not all merge requirements appear to be met (for example failing or pending checks, merge conflicts, or branch protection).
			You can still try to merge, or cancel and fix issues on GitHub.
		</p>
		<label v-if="unmetRequirements" class="pr-merge-confirm-bypass u-flex u-gap-2">
			<input v-model="bypassRules" type="checkbox" :disabled="merging" />
			<span>
				Merge without waiting for requirements to be met
				<span class="pr-merge-confirm-repo">(bypass rules — needs bypass permission on {{ repo }})</span>
			</span>
		</label>
		<div class="pr-merge-confirm-actions u-flex u-justify-end u-gap-2-5 u-flex-wrap">
			<button type="button" class="btn btn-secondary" :disabled="merging" @click="$emit('close')">Cancel</button>
			<button type="button" class="btn pr-merge-confirm-submit" :disabled="merging" @click="$emit('confirm', unmetRequirements && bypassRules)">
				<span v-if="merging" class="async-loader"></span>
				<template v-else>Squash and merge</template>
			</button>
		</div>
	</pr-modal-dialog>
</template>

<script setup lang="ts">
import PrModalDialog from '@/components/pr/PrModalDialog.vue';

import { ref, watch } from 'vue';

const props = defineProps<{
	open: boolean;
	owner: string;
	repo: string;
	prNumber: number;
	baseRef: string;
	/** Open PRs stacked on this one, lowest first; they are rebased once it merges. */
	upstack: { number: number; title?: string }[];
	unmetRequirements: boolean;
	resetWorktreeLabels: string[];
	merging: boolean;
}>();

defineEmits<{ close: []; confirm: [bypassRules: boolean] }>();

/** Bypassing rules is a choice made per merge, so it starts unticked each time the dialog opens. */
const bypassRules = ref(false);
watch(() => props.open, open => {
	if (open) {
		bypassRules.value = false;
	}
});
</script>

<style>
.pr-merge-confirm-stack {
	margin: 0 0 var(--u-3);
	padding: 0 0 0 var(--u-4);
	font-size: 13px;
}
</style>
