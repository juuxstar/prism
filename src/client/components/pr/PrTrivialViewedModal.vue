<template>
	<pr-modal-dialog
		:open="open"
		title="Mark trivially changed files as viewed?"
		title-id="pr-trivial-viewed-confirm-title"
		:close-disabled="marking"
		@close="$emit('close')"
	>
		<p class="pr-merge-confirm-body">
			This will mark <strong>{{ files.length }}</strong> unviewed file(s) as viewed on GitHub. Their changes make no difference to
			what the code does, or are ones the compiler or a linter would catch:
		</p>
		<ul class="pr-trivial-viewed-list u-flex u-flex-col u-gap-1 u-overflow-y-auto u-list-none">
			<li v-for="file in files" :key="file.filename" class="u-flex u-items-baseline u-justify-between u-gap-3 u-min-w-0">
				<span class="u-min-w-0 u-truncate u-font-mono u-fs-12" :title="file.filename">{{ file.filename }}</span>
				<span class="u-flex-shrink-0 u-text-tertiary u-fs-12">{{ reasonLabels[file.reason] }}</span>
			</li>
		</ul>
		<p class="pr-merge-confirm-body u-text-secondary u-fs-12">
			Whitespace: only spacing or indentation changed. Formatting: also line breaks, trailing commas, quote style or arrow
			parentheses. Imports: import statements reordered, regrouped or re-pathed to the same module, or imports added or removed
			that nothing in the file uses. Strings, comments and all other code are unchanged.
		</p>
		<p v-if="error" class="pr-merge-confirm-error">{{ error }}</p>
		<div class="pr-merge-confirm-actions u-flex u-justify-end u-gap-2-5 u-flex-wrap">
			<button type="button" class="btn btn-secondary" :disabled="marking" @click="$emit('close')">Cancel</button>
			<button type="button" class="btn pr-merge-confirm-submit" :disabled="marking" @click="$emit('confirm')">
				<span v-if="marking" class="async-loader"></span>
				<template v-else>Mark {{ files.length }} as viewed</template>
			</button>
		</div>
	</pr-modal-dialog>
</template>

<script setup lang="ts">
import PrModalDialog            from '@/components/pr/PrModalDialog.vue';
import type { TrivialReason }   from '@/lib/diff/trivialChange';

defineProps<{
	open: boolean;
	files: { filename: string; reason: TrivialReason }[];
	error: string;
	marking: boolean;
}>();

defineEmits<{ close: []; confirm: [] }>();

const reasonLabels: Record<TrivialReason, string> = { whitespace : 'Whitespace', formatting : 'Formatting', imports : 'Imports' };
</script>

<style>
.pr-trivial-viewed-list {
	max-height: 240px;
	margin: 0 0 var(--u-3);
	padding: 0;
}
</style>
