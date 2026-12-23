<template>
	<span
		class="review-progress u-inline-flex u-items-center u-gap-2 u-whitespace-nowrap"
		:class="stateClass"
		:title="viewed + ' of ' + total + ' files viewed'"
	>
		<span class="review-progress-track">
			<span class="review-progress-fill" :style="{ width : pct + '%' }"></span>
		</span>
		<span class="review-progress-pct">{{ pct }}%</span>
	</span>
</template>

<script setup lang="ts">
import { reviewPct } from '@/lib/reviewProgress';

import { computed } from 'vue';

const props = defineProps<{ viewed: number; total: number }>();

const pct = computed(() => reviewPct(props.viewed, props.total));

const stateClass = computed(() => ({
	complete : pct.value >= 100,
	partial  : pct.value >= 50 && pct.value < 100,
	low      : pct.value < 50,
}));
</script>

<style>
.review-progress-track {
	width: 60px;
	height: 6px;
	border-radius: 3px;
	background: var(--bg-tertiary);
	overflow: hidden;
}

.review-progress-fill {
	display: block;
	height: 100%;
	border-radius: 3px;
	transition:
		width 0.3s ease,
		background 0.3s ease;
}

.review-progress-pct {
	font-size: 13px;
	font-weight: 700;
	min-width: 32px;
}

.review-progress.low {
	.review-progress-fill {
		background: var(--text-tertiary);
	}
	.review-progress-pct {
		color: var(--text-secondary);
	}
}

.review-progress.partial {
	.review-progress-fill {
		background: var(--accent-orange);
	}
	.review-progress-pct {
		color: var(--accent-orange);
	}
}

.review-progress.complete {
	.review-progress-fill {
		background: var(--accent-green);
	}
	.review-progress-pct {
		color: var(--accent-green);
	}
}
</style>
