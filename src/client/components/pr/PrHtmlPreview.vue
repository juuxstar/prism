<template>
	<div class="pr-media-viewer" :class="{ 'pr-media-viewer-split' : split }">
		<template v-if="split">
			<div class="pr-media-panel">
				<div class="pr-media-panel-header">Before</div>
				<iframe v-if="leftSource !== null" :key="pages.token" ref="leftFrame" class="pr-html-frame" :srcdoc="pages.left" :sandbox="SANDBOX" title="HTML before"></iframe>
				<div v-else class="pr-media-missing">Not available</div>
			</div>
			<div class="pr-diff-divider u-flex-shrink-0"></div>
			<div class="pr-media-panel">
				<div class="pr-media-panel-header">After</div>
				<iframe v-if="rightSource !== null" :key="pages.token" ref="rightFrame" class="pr-html-frame" :srcdoc="pages.right" :sandbox="SANDBOX" title="HTML after"></iframe>
				<div v-else class="pr-media-missing">Not available</div>
			</div>
			<diff-minimap
				v-if="alignment"
				:left-lines="alignment.minimapLeft"
				:right-lines="alignment.minimapRight"
				:viewport-height="alignment.viewport"
				:scroll-top="scrollTop"
				:total-content-height="alignment.height"
				@scroll-to="(fraction : number) => alignment && scrollTo(fraction * maxScroll(alignment))"
				@wheel.prevent="(event : WheelEvent) => scrollTo(scrollTop + event.deltaY)"
			/>
		</template>
		<div v-else class="pr-media-panel pr-media-panel-full">
			<iframe :key="pages.token" class="pr-html-frame" :srcdoc="leftSource !== null ? pages.left : pages.right" :sandbox="SANDBOX" title="HTML preview"></iframe>
		</div>
	</div>
</template>

<script lang="ts">
/** Numbers every pair of pages shown, so that a late message from the previous file is not taken for the current one. */
let pagesShown = 0;
</script>

<script setup lang="ts">
/**
 * Renders HTML files in iframes, so their styles and scripts cannot reach PRism's own page.
 *
 * Scripts may run, since much HTML renders nothing without them, but without `allow-same-origin` the
 * frame gets an opaque origin: it cannot read PRism's DOM, storage or cookies, nor call its API as the user.
 *
 * That also keeps PRism from reading the frames, so each page carries a small script that reports its layout
 * and scrolling. In a split, from the two layouts come the changes in the minimap and the scrolling of both panes together.
 */
import DiffMinimap                            from '@/components/pr/DiffMinimap.vue';
import { parseFrameMessage, withFrameBridge } from '@/lib/diff/htmlFrame';
import frameBridge                            from '@/lib/diff/htmlFrameBridge.js?raw';
import type { PageLayout }                    from '@/lib/diff/pageAlignment';
import { alignPages, maxScroll, pageScrollTops, scrollTopForPage } from '@/lib/diff/pageAlignment';

import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

const props = defineProps<{
	split?: boolean;
	leftSource: string | null;
	rightSource: string | null;
}>();

const SANDBOX = 'allow-scripts';

const leftFrame   = ref<HTMLIFrameElement | null>(null);
const rightFrame  = ref<HTMLIFrameElement | null>(null);
const leftLayout  = shallowRef<PageLayout | null>(null);
const rightLayout = shallowRef<PageLayout | null>(null);
const scrollTop   = ref(0);

const pages = computed(() => {
	const token = String(++pagesShown);
	return {
		token,
		left  : withFrameBridge(props.leftSource ?? '', frameBridge, token),
		right : withFrameBridge(props.rightSource ?? '', frameBridge, token),
	};
});

const alignment = computed(() => (leftLayout.value && rightLayout.value ? alignPages(leftLayout.value, rightLayout.value) : null));

watch(pages, () => {
	leftLayout.value  = null;
	rightLayout.value = null;
	scrollTop.value   = 0;
});

watch(alignment, () => scrollTo(scrollTop.value));

onMounted(() => window.addEventListener('message', onMessage));
onBeforeUnmount(() => window.removeEventListener('message', onMessage));

function onMessage(event: MessageEvent) {
	const isLeft = event.source !== null && event.source === leftFrame.value?.contentWindow;
	if (!isLeft && (event.source === null || event.source !== rightFrame.value?.contentWindow)) {
		return;
	}
	const message = parseFrameMessage(event.data, pages.value.token);
	if (message?.type === 'layout') {
		(isLeft ? leftLayout : rightLayout).value = message.layout;
	}
	else if (message?.type === 'wheel') {
		scrollTo(scrollTop.value + message.delta);
	}
	else if (message?.type === 'scroll' && alignment.value) {
		// The page that scrolled is already where the reader put it, so only the other one has to follow.
		scrollTop.value = scrollTopForPage(alignment.value, isLeft ? 'left' : 'right', message.top);
		const tops      = pageScrollTops(alignment.value, scrollTop.value);
		if (isLeft) {
			scrollFrame(rightFrame.value, tops.right);
		}
		else {
			scrollFrame(leftFrame.value, tops.left);
		}
	}
}

function scrollTo(top: number) {
	if (!alignment.value) {
		return;
	}
	scrollTop.value = Math.max(0, Math.min(maxScroll(alignment.value), top));
	const tops      = pageScrollTops(alignment.value, scrollTop.value);
	scrollFrame(leftFrame.value, tops.left);
	scrollFrame(rightFrame.value, tops.right);
}

function scrollFrame(frame: HTMLIFrameElement | null, top: number) {
	// A sandboxed page has no origin to address, and a scroll position is nothing it could not know already.
	frame?.contentWindow?.postMessage({ prismFrame : pages.value.token, top }, '*');
}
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
