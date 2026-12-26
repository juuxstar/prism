<template>
	<div ref="column" class="u-flex u-flex-col u-flex-1 u-min-h-0" @dragend="dropSlot = null" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
		<div class="pr-column-header u-flex u-flex-row u-items-center u-gap-2 u-py-2-5 u-px-4">
			<h2 class="pr-column-title u-m-0 u-fs-12 u-fw-600 u-text-secondary u-uppercase u-tracking-wide">{{ title }}</h2>
			<span class="pr-count u-fs-11 u-fw-600">{{ prs.length }}</span>
		</div>
		<div ref="list" class="pr-list u-w-full u-flex-1" :class="{ 'drop-over' : dropSlot !== null }">
			<template v-for="(block, slot) in blocks" :key="block.key">
				<div v-if="dropSlot === slot" class="drop-indicator"></div>
				<pr-item
					v-if="!block.stack"
					:pr="block.pr"
					:hidden-labels="hiddenLabels"
					:show-repo="showRepo"
					:checkout-status="checkoutStatus"
					:stack="stacks.get(block.pr.id) || null"
					@open-pr="$emit('open-pr', $event)"
				/>
				<div
					v-else
					class="pr-stack u-relative"
					:class="{ 'pr-stack-hot' : hoveredStack === block.stack.key }"
					@mouseenter="hoverStack(block.stack.key)"
					@mouseleave="hoverStack('')"
				>
					<div class="pr-stack-label u-flex u-items-center u-gap-1-5 u-fs-11">
						<span class="u-flex u-items-center" aria-hidden="true" v-html="$icon('stack', 12)"></span>
						<span>Stack of {{ block.stack.members.length }}</span>
						<span class="pr-stack-name u-font-mono u-min-w-0">{{ block.stack.name }}</span>
					</div>
					<template v-for="member in block.stack.members" :key="member.id">
						<pr-item
							v-if="ids.has(member.id)"
							:pr="member"
							:hidden-labels="hiddenLabels"
							:show-repo="showRepo"
							:checkout-status="checkoutStatus"
							:stack="block.stack"
							grouped
							@open-pr="$emit('open-pr', $event)"
						/>
						<a
							v-else
							class="pr-stack-standin u-relative u-flex u-items-center u-gap-3-5 u-fs-13"
							:href="detailUrl(member)"
							target="_blank"
							rel="noopener"
							:title="'#' + member.number + (stackLocations.get(member.id) ? ' is in ' + stackLocations.get(member.id) : '')"
							@click="jumpToCard($event, member)"
						>
							<span class="pr-stack-dot pr-stack-dot-filled" aria-hidden="true"></span>
							<span class="pr-stack-standin-number u-fs-13 u-fw-600 u-flex-shrink-0">#{{ member.number }}</span>
							<span class="u-min-w-0 u-truncate">{{ member.title }}</span>
							<span v-if="stackLocations.get(member.id)" class="pr-stack-where u-fs-11 u-flex-shrink-0 u-whitespace-nowrap">{{ stackLocations.get(member.id) }}</span>
						</a>
					</template>
				</div>
			</template>
			<div v-if="dropSlot === blocks.length" class="drop-indicator"></div>
		</div>
	</div>
</template>

<script lang="ts">
import type { GitWorkspaceStatus } from '@/lib/api/gitCheckoutClient';
import type { BoardColumn }        from '@/lib/boardOrder';
import type { PrStack }            from '@/lib/prStacks';
import { stackHover }              from '@/lib/prStacks';

import { Component, Prop, Vue } from 'vue-facing-decorator';

/** Single column of PR items with a header, count badge, and drag-and-drop support. */
@Component({ emits : [ 'drop', 'open-pr' ] })
class PrColumn extends Vue {

	@Prop({ required : true }) readonly title!: string;
	@Prop({ required : true }) readonly prs!: any[];
	@Prop({ default : () => new Set<string>() }) readonly hiddenLabels!: Set<string>;
	@Prop({ required : true }) readonly column!: BoardColumn;
	@Prop({ required : true }) readonly showRepo!: boolean;
	@Prop({ default : null }) readonly checkoutStatus!: GitWorkspaceStatus | null;
	@Prop({ default : () => new Map() }) readonly stacks!: Map<number, PrStack>;
	@Prop({ default : () => new Map() }) readonly stackLocations!: Map<number, string>;

	/** Index of the block a drop would land above, or null while nothing is dragged over this column. */
	dropSlot: number | null = null;

	get ids(): Set<number> {
		return new Set(this.prs.map(pr => pr.id));
	}

	/**
	 * The column's rows, with every stack that has two or more PRs here pulled together at its first member's
	 * place. Its other members, listed elsewhere, come along as stand-in rows so the stack always reads whole. A
	 * stack with a single PR in this column stays a plain card, which marks itself with its place in the stack.
	 */
	get blocks(): ColumnBlock[] {
		const blocks: ColumnBlock[] = [];
		const placed                = new Set<string>();
		for (const pr of this.prs) {
			const stack = this.stacks.get(pr.id);
			const here  = stack ? stack.members.filter(member => this.ids.has(member.id)).length : 0;
			if (!stack || here < 2) {
				blocks.push({ key : String(pr.id), pr, stack : null });
			}
			else if (!placed.has(stack.key)) {
				placed.add(stack.key);
				blocks.push({ key : `stack:${stack.key}`, pr, stack });
			}
		}
		return blocks;
	}

	get hoveredStack(): string {
		return stackHover.key;
	}

	hoverStack(key: string) {
		stackHover.key = key;
	}

	detailUrl(pr: any): string {
		const m = pr.repository_url.match(/repos\/([^/]+)\/([^/]+)/);
		return !m ? '' : `/pull-request/${m[1]}/${m[2]}/${pr.number}`;
	}

	/** A stand-in points at a card elsewhere on the board; it only opens the PR when that card is not on screen. */
	jumpToCard(e: MouseEvent, pr: any) {
		const card = document.querySelector<HTMLElement>(`.pr-item[data-pr-id="${pr.id}"]`);
		if (!card) {
			return;
		}
		e.preventDefault();
		card.scrollIntoView({ behavior : 'smooth', block : 'center' });
		card.classList.remove('pr-item-flash');
		void card.offsetWidth;
		card.classList.add('pr-item-flash');
	}

	onDragOver(e: DragEvent) {
		e.preventDefault();
		e.dataTransfer!.dropEffect = 'move';
		this.dropSlot              = this.slotAt(e.clientY);
	}

	onDragLeave(e: DragEvent) {
		if (!(this.$refs.column as HTMLElement).contains(e.relatedTarget as Node)) {
			this.dropSlot = null;
		}
	}

	/** Reports the drop as the PRs left below it, which stays true however the board stores its order. */
	onDrop(e: DragEvent) {
		e.preventDefault();
		this.dropSlot = null;
		this.$emit('drop', {
			prId      : e.dataTransfer!.getData('text/plain'),
			column    : this.column,
			following : this.blocks.slice(this.slotAt(e.clientY)).map(block => block.pr.id),
		});
	}

	/** Slots fall between blocks only: a stack keeps its merge order, so nothing can be dropped inside one. */
	private slotAt(y: number): number {
		const items = [ ...(this.$refs.list as HTMLElement).querySelectorAll(':scope > .pr-item-wrap, :scope > .pr-stack') ];
		const slot  = items.findIndex(item => {
			const rect = item.getBoundingClientRect();
			return y < rect.top + rect.height / 2;
		});
		return slot === -1 ? items.length : slot;
	}

}

export default PrColumn;

interface ColumnBlock {
	key: string;
	pr: any;
	stack: PrStack | null;
}
</script>

<style>
.pr-list {
	padding: 0 12px;
	min-height: 60px;

	&.drop-over {
		background: var(--drop-target-bg);
		border-radius: var(--radius-sm);
		outline: 2px dashed var(--accent-blue);
		outline-offset: -2px;
	}
}

.drop-indicator {
	height: 2px;
	background: var(--accent-blue);
	border-radius: 1px;
	margin: 2px 0;
}

/* A stack is held together by a rail through its PRs' dots in the left gutter, not a box: it should read as a
   group without turning the column into a set of cards. */
.pr-stack {
	padding-left: 18px;
	border-bottom: 1px solid var(--border);

	&::before {
		content: "";
		position: absolute;
		left: 6px;
		top: 34px;
		bottom: 30px;
		width: 2px;
		border-radius: 1px;
		background: var(--accent-blue);
		opacity: 0.55;
	}

	& .pr-item-wrap .pr-item {
		border-bottom-color: transparent;
	}

	&.pr-stack-hot::before {
		opacity: 1;
	}
}

.pr-list > .pr-stack:last-child {
	border-bottom: none;
}

.pr-stack-label {
	padding-top: var(--u-2);
	margin-left: -14px;
	color: var(--accent-blue);
}

.pr-stack-name {
	opacity: 0.85;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.pr-stack-dot {
	position: absolute;
	left: -16px;
	width: 10px;
	height: 10px;
	border-radius: 50%;
	border: 2px solid var(--accent-blue);
	background: var(--bg-primary);
	z-index: 1;
}

.pr-stack-dot-filled {
	background: var(--accent-blue);
}

.pr-stack-standin {
	padding: var(--u-2) 26px var(--u-2) 0;
	color: var(--text-tertiary);
	text-decoration: none;
	border-radius: var(--radius-sm);

	& .pr-stack-dot {
		top: 50%;
		transform: translateY(-50%);
	}

	&:hover {
		color: var(--text-secondary);
	}
}

.pr-stack-standin-number {
	width: 42px;
	text-align: center;
}

.pr-stack-where {
	color: var(--accent-blue);
	border: 1px dashed color-mix(in srgb, var(--accent-blue) 50%, transparent);
	padding: 0 var(--u-1-5);
	border-radius: var(--radius-sm);
}

.pr-count {
	background: var(--bg-tertiary);
	color: var(--text-tertiary);
	padding: 1px var(--u-1-5);
	border-radius: 10px;
}
</style>
