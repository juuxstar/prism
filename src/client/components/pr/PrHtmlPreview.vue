<template>
	<div class="pr-media-viewer" :class="{ 'pr-media-viewer-split' : split }">
		<template v-if="split">
			<div class="pr-media-panel">
				<div class="pr-media-panel-header">Before</div>
				<iframe v-if="leftSource !== null" class="pr-html-frame" :srcdoc="leftSource" :sandbox="SANDBOX" title="HTML before"></iframe>
				<div v-else class="pr-media-missing">Not available</div>
			</div>
			<div class="pr-diff-divider u-flex-shrink-0"></div>
			<div class="pr-media-panel">
				<div class="pr-media-panel-header">After</div>
				<iframe v-if="rightSource !== null" class="pr-html-frame" :srcdoc="rightSource" :sandbox="SANDBOX" title="HTML after"></iframe>
				<div v-else class="pr-media-missing">Not available</div>
			</div>
		</template>
		<div v-else class="pr-media-panel pr-media-panel-full">
			<iframe class="pr-html-frame" :srcdoc="leftSource ?? rightSource ?? ''" :sandbox="SANDBOX" title="HTML preview"></iframe>
		</div>
	</div>
</template>

<script setup lang="ts">
/**
 * Renders HTML files in iframes, so their styles and scripts cannot reach PRism's own page.
 *
 * Scripts may run, since much HTML renders nothing without them, but without `allow-same-origin` the
 * frame gets an opaque origin: it cannot read PRism's DOM, storage or cookies, nor call its API as the user.
 */
defineProps<{
	split?: boolean;
	leftSource: string | null;
	rightSource: string | null;
}>();

const SANDBOX = 'allow-scripts';
</script>

<style>
.pr-html-frame {
	display: block;
	flex: 1;
	width: 100%;
	min-height: 0;
	border: 0;
	/* What a browser shows an unstyled page on, so the preview matches it whichever theme PRism is in. */
	background: #fff;
}
</style>
