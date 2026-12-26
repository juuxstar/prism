<template>
	<button
		type="button"
		class="header-refresh-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-cursor-pointer u-whitespace-nowrap"
		:class="{ spinning : refreshing || background }"
		:disabled="refreshing"
		:title="tooltip"
		:aria-label="tooltip"
		@click="$emit('refresh')"
	>
		<span class="u-flex u-items-center u-justify-center" aria-hidden="true" v-html="$icon('refresh', 14)"></span>
		<span>{{ refreshing ? 'Refreshing' : 'Refresh' }}</span>
	</button>
</template>

<script lang="ts">
import { Component, Prop, Vue } from 'vue-facing-decorator';

/** The labelled refresh button every header puts directly to the right of its centred tabs. */
@Component({ emits : [ 'refresh' ] })
class HeaderRefreshButton extends Vue {

	/** A refresh the user asked for: the button reads "Refreshing" and waits for it. */
	@Prop({ required : true }) readonly refreshing!: boolean;
	/** A refresh the view started on its own: only the icon spins, and a click still asks for a full one. */
	@Prop({ default : false }) readonly background!: boolean;
	/** What a refresh reloads, completing "Refresh …" and "Refreshing …" in the tooltip. */
	@Prop({ required : true }) readonly subject!: string;

	get tooltip(): string {
		if (this.refreshing) {
			return `Refreshing ${this.subject}`;
		}
		return this.background ? `Refresh ${this.subject} (updating in the background)` : `Refresh ${this.subject}`;
	}

}

export default HeaderRefreshButton;
</script>

<style>
.header-refresh-btn {
	min-height: 30px;
	padding: 5px 10px;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: var(--bg-primary);
	color: var(--text-secondary);
	font: inherit;
	font-size: 12px;
	font-weight: 600;
	line-height: 1;
	transition:
		color var(--transition),
		border-color var(--transition),
		background var(--transition);
}

.header-refresh-btn:hover:not(:disabled) {
	color: var(--text-primary);
	border-color: var(--text-tertiary);
	background: var(--bg-tertiary);
}

.header-refresh-btn:disabled {
	color: var(--text-tertiary);
	cursor: default;
	opacity: 0.72;
}

.header-refresh-btn.spinning svg {
	animation: spin 0.9s linear infinite;
}
</style>
