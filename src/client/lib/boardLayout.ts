import type { BoardColumn, BoardOrder } from '@/lib/boardOrder';
import { emptyBoardOrder, moveInOrder } from '@/lib/boardOrder';

import { reactive } from 'vue';

const STORAGE_KEY = 'prism.boardLayout.v1';

/** Written by the old team board, keyed by its columns and by PR number; nothing reads them any more. */
const RETIRED_KEYS = [ 'selectedTeam', 'prOrder_other', 'prOrder_alpha', 'prOrder_beta', 'prOrder_gamma', 'prOrder_merge' ];

/**
 * Where PRs were dragged to on the board. Reactive so a drop repaints the columns in the same frame, and mirrored
 * to localStorage so the arrangement survives a reload.
 */
export const boardLayout = reactive<BoardOrder>(readStoredLayout());

/** Move `ids` together into `column`; see `moveInOrder` for how the position is worked out. */
export function moveOnBoard(ids: number[], column: BoardColumn, shownIds: number[], beforeId: number | null): void {
	setBoardLayout(moveInOrder(boardLayout, ids, column, shownIds, beforeId));
}

export function setBoardLayout(order: BoardOrder): void {
	Object.assign(boardLayout, order);
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
	}
	catch {
		// A full or blocked storage quota costs persistence, not the arrangement in this tab.
	}
}

function readStoredLayout(): BoardOrder {
	const layout = emptyBoardOrder();
	try {
		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
		for (const column of Object.keys(layout) as BoardColumn[]) {
			if (Array.isArray(stored?.[column])) {
				layout[column] = stored[column].filter(Number.isFinite);
			}
		}
	}
	catch {
		// Unreadable storage starts the board from its default arrangement.
	}
	return layout;
}

try {
	RETIRED_KEYS.forEach(key => localStorage.removeItem(key));
}
catch {
	// Nothing to clean up when storage is unavailable.
}

// A second tab showing the board saves to the same key; without this the older tab would overwrite its moves.
window.addEventListener('storage', event => {
	if (event.key === STORAGE_KEY) {
		Object.assign(boardLayout, readStoredLayout());
	}
});
