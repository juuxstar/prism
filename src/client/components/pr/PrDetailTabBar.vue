<template>
	<div class="pr-detail-tabs u-flex u-items-center u-gap-0-5 u-p-0-5">
		<button class="pr-detail-tab" :class="{ active : activeTab === 'overview' }" type="button" @click="emit('switch-tab', 'overview')">
			<span>Overview</span>
		</button>
		<button v-if="showLocalFilesTab" class="pr-detail-tab" :class="{ active : activeTab === 'local-files' }" type="button" @click="emit('switch-tab', 'local-files')">
			<span>Local Files</span>
			<span class="pr-detail-tab-count">{{ localFilesCount }}</span>
		</button>
		<button class="pr-detail-tab" :class="{ active : activeTab === 'pr-files' }" type="button" @click="emit('switch-tab', 'pr-files')">
			<span>PR Files</span>
			<span class="pr-detail-tab-count">{{ changedFilesCount }}</span>
		</button>
	</div>
	<review-progress-bar v-if="showReviewProgress" class="u-ml-3" :viewed="reviewedCount" :total="reviewTotal" />
</template>

<script setup lang="ts">
import ReviewProgressBar from '@/components/pr/ReviewProgressBar.vue';

import { computed } from 'vue';

const props = defineProps<{
	activeTab: 'overview' | 'local-files' | 'pr-files';
	showLocalFilesTab: boolean;
	localFilesCount: number;
	changedFilesCount: number;
	reviewTotal: number;
	reviewedCount: number;
}>();

const emit = defineEmits<{ 'switch-tab': [tab: 'overview' | 'local-files' | 'pr-files'] }>();

/** Review progress covers the PR files, so it shows on the Overview tab as well but never on the Local Files tab. */
const showReviewProgress = computed(() => Boolean(props.reviewTotal) && (props.activeTab === 'pr-files' || props.activeTab === 'overview'));
</script>
