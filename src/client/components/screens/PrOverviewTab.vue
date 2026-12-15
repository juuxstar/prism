<template>
	<div class="pr-detail-overview u-flex u-flex-col u-flex-1 u-min-h-0 u-overflow-hidden">
		<div class="pr-detail-body-grid u-grid u-flex-1 u-min-h-0 u-overflow-y-auto u-items-stretch">
			<section class="pr-detail-col-section pr-detail-col-main pr-detail-overview-stack u-flex u-flex-col u-min-w-0">
				<div class="pr-detail-actions-stats card pr-detail-overview-gutter u-flex u-flex-col u-gap-3 u-m-0">
					<h2 class="u-flex-shrink-0">Actions &amp; stats</h2>
					<div v-if="hasConflicts" class="pr-detail-conflict-alert u-flex u-items-center u-gap-2 u-fs-13 u-fw-600">
						<span class="pr-detail-conflict-dot u-flex-shrink-0"></span>
						<span>This pull request has merge conflicts</span>
					</div>
					<div class="pr-detail-action-groups u-flex u-flex-col u-gap-2">
						<div v-if="showPrActions" class="pr-detail-action-row u-flex u-flex-wrap u-items-center u-gap-2">
							<span class="pr-detail-action-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide u-flex-shrink-0">PR Actions</span>
							<button
								v-if="showApproveAction"
								type="button"
								class="pr-overview-action-btn pr-overview-action-approve u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
								:disabled="approvingPr"
								title="Approve, clear the α/β/γ review and changes requested labels, and add ready to merge"
								@click="approvePr"
							>
								<span v-if="approvingPr" class="async-loader"></span>
								<template v-else>&#10003; Approve</template>
							</button>
							<span
								v-if="showMergeAction && autoMergeActive"
								class="pr-detail-control-wrap has-tooltip u-inline-flex u-items-center u-relative"
								:data-tooltip="autoMergeEntry?.state === 'merging' ? 'GitHub is merging it now' : 'Stop PRism from merging it on its own'"
							>
								<button
									type="button"
									class="pr-overview-action-btn pr-overview-action-automerge u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
									:disabled="cancellingAutoMerge || autoMergeEntry?.state === 'merging'"
									@click="cancelAutoMerge"
								>
									<span v-if="cancellingAutoMerge" class="async-loader"></span>
									<template v-else>Cancel auto-merge</template>
								</button>
							</span>
							<span
								v-else-if="showMergeAction"
								class="pr-detail-control-wrap has-tooltip u-inline-flex u-items-center u-relative"
								:data-tooltip="mergeTooltip"
							>
								<button
									type="button"
									class="pr-overview-action-btn pr-overview-action-merge u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
									:disabled="mergingPr || loadingMergeStack"
									@click="openMergeConfirm"
								>
									<span v-if="mergingPr || loadingMergeStack" class="async-loader"></span>
									<template v-else>Merge</template>
								</button>
							</span>
							<span
								v-if="showDraftToggle"
								class="pr-detail-control-wrap has-tooltip u-inline-flex u-items-center u-relative"
								:data-tooltip="draftToggleTooltip"
							>
								<button
									type="button"
									class="pr-overview-action-btn pr-overview-action-draft u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
									:disabled="togglingDraft"
									@click="togglePrDraft"
								>
									<span v-if="togglingDraft" class="async-loader"></span>
									<template v-else>{{ pr.draft ? 'Change to PR' : 'Change to Draft' }}</template>
								</button>
							</span>
							<button
								v-if="showCloseAction"
								type="button"
								class="pr-overview-action-btn pr-overview-action-close u-ml-auto u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
								:disabled="closingPr"
								@click="openCloseConfirm"
							>
								<span v-if="closingPr" class="async-loader"></span>
								<template v-else>Close</template>
							</button>
						</div>
						<p v-if="showMergeAction && autoMergeActive" class="pr-detail-automerge-status u-m-0 u-fs-12 u-text-secondary">
							<span class="u-fw-600 u-text-primary">Auto-merge on{{ autoMergeEntry?.skipReview ? ', without waiting for a review' : '' }}.</span> {{ autoMergeEntry?.message }}
						</p>
						<div v-if="showGitActions" class="pr-detail-action-row u-flex u-flex-wrap u-items-center u-gap-2">
							<span class="pr-detail-action-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide u-flex-shrink-0">Git Actions</span>
							<span v-if="showCheckoutAction" class="pr-overview-checkout-control u-inline-flex u-items-center u-gap-2 u-flex-wrap">
								<select
									v-if="showWorktreeSelector"
									v-model="selectedWorktreePath"
									class="pr-overview-worktree-select u-fs-12"
									:disabled="checkingOutPr"
									title="Choose worktree directory"
								>
									<option value="">Choose worktree...</option>
									<option v-for="checkout in worktreeOptions" :key="checkout.path" :value="checkout.path" :disabled="checkout.dirty">
										{{ checkout.label }}{{ checkout.dirty ? ' (dirty)' : '' }}{{ checkout.branch && checkout.branch !== 'HEAD' ? ' - ' + checkout.branch : '' }}
									</option>
								</select>
								<button
									type="button"
									class="pr-overview-action-btn pr-overview-action-checkout u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
									:disabled="checkoutDisabled"
									@click="emitCheckout"
								>
									<span v-if="checkingOutPr" class="async-loader"></span>
									<template v-else>Checkout</template>
								</button>
							</span>
							<button
								v-if="showLocalGitActions"
								type="button"
								class="pr-overview-action-btn pr-overview-action-commit u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
								:disabled="commitLocalDisabled"
								:title="commitLocalTitle"
								@click="openLocalCommitModal"
							>
								<span v-if="committingLocalChanges" class="async-loader"></span>
								<template v-else>Git Commit</template>
							</button>
							<button
								v-if="showLocalGitActions"
								type="button"
								class="pr-overview-action-btn pr-overview-action-push u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
								:disabled="pushLocalDisabled"
								:title="pushLocalTitle"
								@click="pushLocalChanges"
							>
								<span v-if="pushingLocalChanges" class="async-loader"></span>
								<template v-else>Git Push</template>
							</button>
							<button
								v-if="showMergeDefaultBranchAction"
								type="button"
								class="pr-overview-action-btn pr-overview-action-merge-default u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
								:disabled="mergeDefaultBranchDisabled"
								:title="mergeDefaultBranchTitle"
								@click="openDefaultBranchMergeConfirm"
							>
								<span v-if="mergingDefaultBranch" class="async-loader"></span>
								<template v-else>Merge origin/{{ defaultBranch }}</template>
							</button>
							<span v-if="defaultBranchBehindText" class="pr-overview-behind-label u-ml-auto u-fs-12 u-whitespace-nowrap">{{ defaultBranchBehindText }}</span>
						</div>
						<div class="pr-detail-action-row u-flex u-flex-wrap u-items-center u-gap-2">
							<span class="pr-detail-action-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide u-flex-shrink-0">Labels</span>
							<span v-for="label in pr.labels" :key="label.id" class="pr-detail-label u-inline-flex u-items-center u-gap-1 u-fs-12 u-fw-500 u-whitespace-nowrap" :style="labelStyle(label)">
								{{ label.name }}
								<button class="pr-detail-label-remove u-fs-14 u-leading-1 u-cursor-pointer" :title="'Remove ' + label.name" @click="removeLabel(label.name)">&times;</button>
							</span>
							<span v-if="!pr.labels.length" class="pr-detail-empty u-flex-shrink-0 u-fs-13 u-text-tertiary">No labels</span>
							<div class="pr-detail-add-label u-relative">
								<button
									type="button"
									class="pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
									@click="toggleLabelDropdown"
								>
									+ Add label
								</button>
								<div v-if="labelDropdownOpen" class="pr-detail-label-dropdown u-absolute u-top-full u-left-0 u-mt-1 u-flex u-flex-col u-z-100">
									<input v-model="labelSearch" class="pr-detail-label-search u-py-2 u-px-3 u-fs-13" placeholder="Filter labels..." @keydown.escape="labelDropdownOpen = false" />
									<ul class="pr-detail-label-options u-list-none u-overflow-y-auto u-m-0 u-p-0">
										<li
											v-for="label in filteredRepoLabels"
											:key="label.id"
											class="pr-detail-label-option u-flex u-items-center u-gap-2 u-py-2 u-px-3 u-fs-13 u-text-primary u-cursor-pointer"
											@click="handleAddLabel(label.name)"
										>
											<span class="pr-detail-label-swatch u-flex-shrink-0" :style="{ background : '#' + label.color }"></span>
											{{ label.name }}
										</li>
										<li v-if="!filteredRepoLabels.length" class="pr-detail-label-option pr-detail-label-option-empty u-py-2 u-px-3 u-fs-13 u-text-tertiary">No matching labels</li>
									</ul>
								</div>
							</div>
						</div>
					</div>
					<p v-if="checkoutError" class="pr-overview-checkout-error u-m-0 u-fs-13">{{ checkoutError }}</p>
					<p v-if="localGitError" class="pr-overview-checkout-error u-m-0 u-fs-13">{{ localGitError }}</p>
					<div class="pr-detail-stat-grid u-flex u-flex-wrap u-items-start u-gap-3 u-text-center">
						<div class="pr-detail-stat pr-detail-stat-author u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide">Author</span>
							<div class="pr-detail-stat-author-row u-flex u-items-center u-gap-1-5 u-fs-12 u-fw-600 u-text-primary">
								<img v-if="pr.user?.avatar_url" :src="pr.user.avatar_url" class="pr-detail-avatar u-flex-shrink-0" alt="" />
								<span class="u-min-w-0">{{ authorDisplayName }}</span>
							</div>
						</div>
						<div class="pr-detail-stat pr-detail-stat-branch u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide">Branch</span>
							<div
								class="pr-detail-stat-value pr-detail-stat-branch-wrap u-flex u-flex-wrap u-items-center u-gap-1 u-fs-12 u-fw-600 u-font-mono u-leading-1-4"
								:title="branchCompareTitle"
							>
								<span class="pr-detail-branch-piece u-min-w-0 u-text-primary">{{ headBranchText }}</span>
								<span class="pr-detail-branch-arrow u-flex-shrink-0 u-text-tertiary u-fw-500" aria-hidden="true">→</span>
								<span class="pr-detail-branch-piece u-min-w-0 u-text-primary">{{ baseBranchText }}</span>
							</div>
						</div>
						<div v-if="checkoutStatusText" class="pr-detail-stat pr-detail-stat-checkout u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide">Checkout</span>
							<div class="pr-detail-checkout-row u-flex u-items-center u-gap-1-5 u-min-w-0">
								<span class="pr-detail-stat-value pr-detail-checkout-state u-fs-12 u-fw-600 u-font-mono u-leading-1-4 u-text-primary" :title="checkoutStatusTitle">{{ checkoutStatusText }}</span>
								<a
									v-if="cursorCheckoutHref"
									:href="cursorCheckoutHref"
									class="pr-detail-open-cursor-link u-flex-shrink-0 u-fs-11 u-fw-600"
									:title="'Open ' + cursorCheckoutPath + ' in Cursor'"
								>
									Open in Cursor
								</a>
							</div>
						</div>
						<div class="pr-detail-stat pr-detail-stat-url u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide">GitHub PR URL</span>
							<div class="pr-detail-stat-url-row u-flex u-items-center u-gap-1-5 u-min-w-0">
								<a
									:href="prUrl"
									target="_blank"
									rel="noopener"
									class="pr-detail-stat-url-link u-min-w-0 u-fs-12 u-fw-600 u-font-mono"
									:title="prUrl"
								>
									{{ prUrl }}
								</a>
								<button
									type="button"
									class="pr-detail-stat-copy-btn u-inline-flex u-items-center u-justify-center u-flex-shrink-0 u-cursor-pointer"
									:class="{ copied : copiedUrl === prUrl }"
									:title="copiedUrl === prUrl ? 'Copied' : 'Copy URL'"
									:aria-label="copiedUrl === prUrl ? 'Copied PR URL' : 'Copy PR URL'"
									@click="copyUrl(prUrl, '.pr-detail-stat-url-link')"
									v-html="copyIcon(prUrl)"
								></button>
							</div>
						</div>
						<div v-if="asanaCardUrl || issueCommentsLoaded" class="pr-detail-stat pr-detail-stat-asana u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-label u-fs-11 u-text-secondary u-uppercase u-tracking-wide">Asana Card</span>
							<span v-if="!asanaCardUrl" class="pr-detail-asana-missing u-inline-flex u-items-center u-gap-1-5 u-fs-12 u-fw-600">
								<span class="pr-detail-asana-missing-dot u-flex-shrink-0"></span>
								No Asana card linked in the description or comments
							</span>
							<div v-else class="pr-detail-stat-asana-row u-flex u-items-center u-gap-1-5 u-min-w-0">
								<a
									:href="asanaCardUrl"
									target="_blank"
									rel="noopener"
									class="pr-detail-stat-asana-link u-min-w-0 u-fs-12 u-fw-600 u-font-mono"
									:title="asanaCardUrl"
								>
									{{ asanaCardUrl }}
								</a>
								<button
									type="button"
									class="pr-detail-stat-copy-btn u-inline-flex u-items-center u-justify-center u-flex-shrink-0 u-cursor-pointer"
									:class="{ copied : copiedUrl === asanaCardUrl }"
									:title="copiedUrl === asanaCardUrl ? 'Copied' : 'Copy URL'"
									:aria-label="copiedUrl === asanaCardUrl ? 'Copied Asana card URL' : 'Copy Asana card URL'"
									@click="copyUrl(asanaCardUrl, '.pr-detail-stat-asana-link')"
									v-html="copyIcon(asanaCardUrl)"
								></button>
							</div>
						</div>
						<div class="pr-detail-stat u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-value u-fs-20 u-fw-600 u-text-primary">{{ pr.changed_files }}</span>
							<span class="pr-detail-stat-label u-fs-11 u-text-tertiary u-uppercase u-tracking-wide">Files</span>
						</div>
						<div class="pr-detail-stat pr-detail-stat-add u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-value u-fs-20 u-fw-600">+{{ pr.additions }}</span>
							<span class="pr-detail-stat-label u-fs-11 u-text-tertiary u-uppercase u-tracking-wide">Additions</span>
						</div>
						<div class="pr-detail-stat pr-detail-stat-del u-flex u-flex-col u-gap-0-5">
							<span class="pr-detail-stat-value u-fs-20 u-fw-600">&minus;{{ pr.deletions }}</span>
							<span class="pr-detail-stat-label u-fs-11 u-text-tertiary u-uppercase u-tracking-wide">Deletions</span>
						</div>
					</div>
				</div>

				<div class="pr-detail-description card pr-detail-overview-gutter u-flex u-flex-col u-m-0">
					<h2 class="u-flex-shrink-0">Description</h2>
					<div v-if="pr.body" class="pr-detail-body-text markdown-body" v-html="pr.body_html || pr.body"></div>
					<p v-else class="pr-detail-empty u-flex-shrink-0 u-fs-13 u-text-tertiary">No description provided</p>
				</div>
			</section>

			<section class="pr-detail-col-section pr-detail-col-comments pr-detail-overview-stack u-flex u-flex-col u-min-w-0">
				<claude-notes-card
					:owner="owner"
					:repo="repo"
					:pr-number="prNumber"
					:pr="pr"
					:checkout-state="checkoutState"
					:drafts="claudeNotes"
					@open-note="$emit('open-review-in-files', $event)"
					@open-local-files="$emit('open-local-files')"
					@notes-sent="$emit('claude-notes-sent')"
				/>
				<div class="pr-detail-comments card pr-detail-overview-gutter u-flex u-flex-col u-flex-1 u-min-h-0 u-overflow-hidden u-m-0">
					<h2 class="u-flex-shrink-0">Comments ({{ commentsUnresolvedTotalLabel }})</h2>
					<div v-if="commentsLoading" class="pr-detail-comments-loading u-flex u-items-center u-gap-2 u-fs-13 u-text-secondary u-flex-shrink-0">
						<span class="async-loader"></span> Loading comments...
					</div>
					<ul v-else-if="sortedOverviewComments.length" class="pr-detail-comments-list u-flex u-flex-col u-gap-3 u-flex-1 u-min-h-0 u-overflow-y-auto u-m-0 u-p-0">
						<li
							v-for="item in sortedOverviewComments"
							:key="item.key"
							class="pr-detail-comment-block"
							:class="commentBlockClass(item)"
						>
							<template v-if="item.kind === 'issue'">
								<div class="pr-detail-comment-meta u-flex u-flex-wrap u-items-center u-gap-2 u-mb-2">
									<img :src="item.comment.user.avatar_url" class="pr-detail-comment-avatar u-flex-shrink-0" alt="" />
									<span class="pr-detail-comment-author">{{ item.comment.user.login }}</span>
									<span class="pr-detail-comment-time">{{ timeAgo(item.comment.created_at) }}</span>
									<span class="pr-detail-comment-badge">Conversation</span>
								</div>
								<div class="markdown-body pr-detail-comment-body" v-html="markdownConversation(item.comment.body)"></div>
								<div class="pr-detail-issue-reply u-mt-2 u-flex u-flex-col u-gap-2">
									<button
										v-if="issueReplyDraftId !== item.comment.id"
										type="button"
										class="pr-detail-issue-reply-btn pr-overview-reply-hit pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
										@click="openIssueReplyDraft(item.comment.id)"
									>
										Reply
									</button>
									<div v-else class="pr-detail-issue-reply-compose u-flex u-flex-col u-gap-2">
										<textarea
											v-model="issueReplyBody"
											class="pr-detail-issue-reply-field u-w-full"
											rows="3"
											placeholder="Reply to this conversation…"
											:disabled="issueReplySubmitting"
											@keydown.meta.enter.prevent="submitIssueReply"
											@keydown.ctrl.enter.prevent="submitIssueReply"
										/>
										<div class="u-flex u-gap-2 u-flex-wrap u-justify-end">
											<button
												type="button"
												class="pr-detail-compact-btn u-fs-11 u-fw-600"
												:disabled="issueReplySubmitting"
												@click="cancelIssueReply"
											>
												Cancel
											</button>
											<button
												type="button"
												class="pr-detail-compact-btn u-fs-11 u-fw-600 pr-detail-issue-send"
												:disabled="issueReplySubmitting || !issueReplyBody.trim()"
												@click="submitIssueReply"
											>
												<span v-if="issueReplySubmitting" class="async-loader"></span>
												<template v-else>Comment</template>
											</button>
										</div>
									</div>
								</div>
							</template>
							<template v-else>
								<template v-if="item.thread.resolved && !isResolvedThreadExpanded(item.thread.id)">
									<div class="pr-detail-resolved-compact u-flex u-items-start u-justify-between u-gap-2-5">
										<button
											type="button"
											class="pr-detail-resolved-title-btn u-flex u-items-start u-gap-1-5 u-p-0 u-m-0 u-flex-grow-1 u-min-w-0 u-text-left u-fs-12 u-cursor-pointer"
											title="Show full thread"
											@click="expandResolvedThread(item.thread.id)"
										>
											<span class="pr-detail-resolved-chevron u-flex-shrink-0 u-fs-11 u-mt-0-5" aria-hidden="true">▸</span>
											<span class="pr-detail-resolved-title-text">{{ resolvedThreadBriefTitle(item.thread) }}</span>
										</button>
										<div class="pr-detail-resolved-compact-actions u-inline-flex u-items-start u-gap-2 u-flex-shrink-0">
											<button
												v-if="item.thread.line != null"
												type="button"
												class="pr-overview-reply-hit pr-detail-thread-file-link-mini pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
												title="Switch to PR Files, jump to comment"
												@click.stop="emitOpenReviewInFiles(item.thread)"
											>
												File
											</button>
										</div>
									</div>
								</template>
								<template v-else>
									<div class="pr-detail-review-head">
										<div v-if="item.thread.resolved" class="pr-detail-comment-card-top u-flex u-items-center u-justify-end u-gap-2 u-mb-1-5">
											<span class="pr-detail-comment-card-actions-tr u-inline-flex u-items-center u-gap-2 u-flex-shrink-0">
												<button
													v-if="item.thread.resolved"
													type="button"
													class="pr-detail-compact-btn pr-detail-collapse-thread-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
													title="Show condensed view"
													@click="collapseResolvedThread(item.thread.id)"
											>
													Less
												</button>
											</span>
										</div>
										<div class="pr-detail-comment-thread-header u-flex u-flex-wrap u-items-center u-gap-2">
											<button
												v-if="item.thread.line != null"
												type="button"
												class="pr-detail-thread-path-link pr-detail-compact-btn u-inline-flex u-items-baseline u-min-w-0 u-text-left u-p-0 u-m-0 u-border-none u-bg-transparent u-cursor-pointer"
												title="Open this file at the comment in the PR Files tab"
												@click="emitOpenReviewInFiles(item.thread)"
											>
												<span class="pr-detail-thread-path-text">{{ item.thread.path }}</span>
												<span class="pr-detail-comment-sep u-flex-shrink-0">&middot;</span>
												<span class="pr-detail-thread-line-snippet u-flex-shrink-0">Line {{ item.thread.line }} ({{ item.thread.side }})</span>
											</button>
											<span v-else class="pr-detail-comment-path">{{ item.thread.path }}</span>
											<span class="pr-detail-comment-thread-status" :class="item.thread.resolved ? 'resolved' : 'open'">{{ item.thread.resolved ? "Resolved" : "Open" }}</span>
										</div>
									</div>
									<div v-for="c in item.thread.comments" :key="c.id" class="pr-detail-comment-review-reply">
										<div class="pr-detail-comment-meta u-flex u-flex-wrap u-items-center u-gap-2 u-mb-2">
											<img :src="c.user.avatar_url" class="pr-detail-comment-avatar u-flex-shrink-0" alt="" />
											<span class="pr-detail-comment-author">{{ c.user.login }}</span>
											<span class="pr-detail-comment-time">{{ timeAgo(c.created_at) }}</span>
											<span class="pr-detail-comment-badge">Review</span>
										</div>
										<div class="markdown-body pr-detail-comment-body" v-html="markdownReview(c.body)"></div>
									</div>
									<div class="pr-detail-review-thread-reply-footer u-flex u-items-center u-justify-end u-gap-2 u-mt-2">
										<button
											type="button"
											class="pr-overview-reply-hit pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
											@click.stop="openReviewReplyPopover(item.thread, $event)"
										>
											Reply
										</button>
										<button
											v-if="item.thread.threadNodeId"
											type="button"
											class="pr-detail-compact-btn u-inline-flex u-items-center u-justify-center u-gap-1-5 u-py-0-5 u-px-2-5 u-fs-11 u-fw-600 u-cursor-pointer"
											:disabled="resolveTogglingThreadId === item.thread.id"
											:title="item.thread.resolved ? 'Mark this review thread as open again' : 'Mark this review thread as resolved'"
											@click="toggleThreadResolved(item.thread)"
										>
											<span v-if="resolveTogglingThreadId === item.thread.id" class="async-loader"></span>
											<template v-else>{{ item.thread.resolved ? "Unresolve" : "Resolve" }}</template>
										</button>
									</div>
								</template>
							</template>
						</li>
					</ul>
					<p v-else class="pr-detail-empty u-flex-shrink-0 u-fs-13 u-text-tertiary">No comments on this pull request yet</p>
				</div>
			</section>

			<section class="pr-detail-col-section pr-detail-col-checks">
				<div class="pr-detail-checks card pr-detail-overview-gutter u-flex u-flex-col">
					<h2 class="pr-detail-checks-header u-flex-shrink-0 u-flex u-items-center u-justify-between u-gap-2">
						<span>Checks ({{ checksSummaryText }})</span>
						<button
							v-if="retryableChecks.length || retryingChecks"
							type="button"
							class="pr-detail-checks-retry u-inline-flex u-items-center u-gap-1 u-py-1-5 u-px-3 u-fs-13 u-fw-600 u-cursor-pointer u-whitespace-nowrap"
							:disabled="retryingChecks"
							:title="retryChecksError || 'Re-run only the failed jobs'"
							@click="retryFailedChecks"
						>
							<span v-if="retryingChecks" class="async-loader"></span>
							Retry Tests
						</button>
					</h2>
					<p v-if="retryChecksError" class="pr-overview-checkout-error u-m-0 u-mb-2 u-fs-13 u-flex-shrink-0">{{ retryChecksError }}</p>
					<div v-if="checksLoading" class="pr-detail-checks-loading u-flex u-items-center u-gap-2 u-fs-13 u-text-secondary u-flex-shrink-0">
						<span class="async-loader"></span> Loading checks...
					</div>
					<ul v-else-if="checks.length" class="pr-detail-checks-list u-list-none u-flex u-flex-col u-gap-1-5">
						<li v-for="check in checks" :key="check.name" class="pr-detail-check-item u-flex u-flex-col u-gap-0 u-py-2 u-px-2-5 u-fs-13">
							<div class="pr-detail-check-row u-flex u-items-center u-gap-2-5 u-w-full">
								<span
									class="pr-detail-check-icon u-flex-shrink-0"
									:class="checkIconClass(check)"
									>{{ checkIcon(check) }}</span>
								<span class="pr-detail-check-name u-min-w-0 u-flex-grow-1 u-truncate">
									<a v-if="check.url" :href="check.url" target="_blank" rel="noopener">{{ check.name }}</a>
									<span v-else>{{ check.name }}</span>
								</span>
								<span class="pr-detail-check-conclusion u-flex-shrink-0">
									{{ checkLabel(check) }}<template v-if="checkDuration(check)"> · {{ checkDuration(check) }}</template>
								</span>
							</div>
							<ul v-if="failureAnnotations(check).length" class="pr-detail-annotations u-list-none u-flex u-flex-col u-gap-1 u-w-full">
								<li v-for="(ann, idx) in failureAnnotations(check)" :key="idx" class="pr-detail-annotation u-flex u-flex-col u-gap-0-5 u-py-1-5 u-px-2-5 u-fs-12">
									<span class="pr-detail-annotation-location">{{ ann.path }}<template v-if="ann.startLine">:{{ ann.startLine }}</template></span>
									<span v-if="ann.title" class="pr-detail-annotation-title">{{ ann.title }}</span>
									<span class="pr-detail-annotation-message">{{ ann.message }}</span>
								</li>
							</ul>
							<div v-if="testFailureState(check)" class="pr-detail-test-failures u-flex u-flex-col u-gap-1-5 u-w-full">
								<span v-if="testFailureState(check)?.loading" class="u-fs-12 u-text-secondary u-inline-flex u-items-center u-gap-1-5"><span class="async-loader"></span> Loading individual test failures...</span>
								<ul v-else-if="testFailureState(check)?.failures.length" class="pr-detail-annotations u-list-none u-flex u-flex-col u-gap-1 u-w-full">
									<li v-for="(failure, idx) in testFailureState(check)?.failures" :key="idx" class="pr-detail-annotation pr-detail-test-failure u-flex u-flex-col u-gap-0-5 u-py-1-5 u-px-2-5 u-fs-12">
										<span v-if="failure.file" class="pr-detail-annotation-location">{{ failure.file }}<template v-if="failure.line">:{{ failure.line }}</template></span>
										<span class="pr-detail-annotation-title">{{ failure.fullTitle }}</span>
										<span class="pr-detail-annotation-message">{{ failure.message }}</span>
										<pre v-if="failure.stack" class="pr-detail-test-failure-stack u-m-0">{{ failure.stack }}</pre>
									</li>
								</ul>
							</div>
						</li>
					</ul>
					<p v-else class="pr-detail-empty u-flex-shrink-0 u-fs-13 u-text-tertiary">No checks found</p>
				</div>
			</section>
		</div>

		<Teleport to="body">
			<comment-popover
				v-if="reviewPopoverThread && reviewPopoverAnchor && reviewPopoverLine != null"
				:thread="reviewPopoverThreadPayload"
				:pending-comment="null"
				:path="reviewPopoverThread.path"
				:line="reviewPopoverLine"
				:side="reviewPopoverSide"
				:anchor-rect="reviewPopoverAnchor"
				:line-content="reviewPopoverSuggestionLineSnippet"
				:owner="owner"
				:repo="repo"
				:pr-number="prNumber"
				:commit-id="headSha"
				@close="closeReviewReplyPopover"
				@comments-updated="onReviewPopoverCommentsUpdated"
			/>
			<pr-merge-confirm-modal
				:open="mergeConfirmOpen"
				:owner="owner"
				:repo="repo"
				:pr-number="prNumber"
				:base-ref="mergeTargetRef"
				:upstack="upstackLayers"
				:unmet-requirements="mergeConfirmUnmetRequirements"
				:reset-worktree-labels="worktreesToResetOnMerge.map(checkout => checkout.label)"
				:merging="mergingPr"
				:offer-auto-merge="offerAutoMerge"
				:arming="armingAutoMerge"
				:blocked-by="prBelow?.number"
				:auto-merge-preview="autoMergePreview"
				@close="closeMergeConfirm"
				@confirm="confirmMergePr"
				@auto-merge="confirmAutoMerge"
			/>
			<pr-close-confirm-modal
				:open="closeConfirmOpen"
				:owner="owner"
				:repo="repo"
				:pr-number="prNumber"
				:error="closeConfirmError"
				:closing="closingPr"
				@close="closeCloseConfirm"
				@confirm="confirmClosePr"
			/>
			<pr-default-branch-merge-confirm-modal
				:open="defaultBranchMergeConfirmOpen"
				:default-branch="defaultBranch"
				:head-ref="pr.head?.ref || ''"
				:checkout-label="checkoutState?.label || ''"
				:on-github="!checkoutState"
				:error="defaultBranchMergeError"
				:merging="mergingDefaultBranch"
				@close="closeDefaultBranchMergeConfirm"
				@confirm="confirmMergeDefaultBranch"
			/>
			<pr-error-modal
				:open="Boolean(approvePrError)"
				title="Could not approve"
				title-id="pr-approve-error-title"
				:message="approvePrError"
				@close="approvePrError = ''"
			/>
			<pr-error-modal
				:open="Boolean(mergePrError)"
				title="Could not merge"
				title-id="pr-merge-error-title"
				:message="mergePrError"
				@close="mergePrError = ''"
			/>
			<pr-error-modal
				:open="Boolean(restackError)"
				title="Merged, but the stack needs a hand"
				title-id="pr-restack-error-title"
				:message="restackError"
				@close="restackError = ''"
			/>
			<pr-modal-dialog
				:open="localCommitModalOpen"
				title="Commit local changes"
				title-id="local-commit-title"
				dialog-class="pr-local-commit-modal"
				:close-disabled="committingLocalChanges || pushingLocalChanges"
				:focus-on-open="false"
				@close="closeLocalCommitModal"
			>
				<label class="pr-local-commit-label u-flex u-flex-col u-gap-1 u-fs-13 u-fw-600">
					Commit message
					<textarea
						v-model="localCommitMessage"
						class="pr-local-commit-input u-fs-13"
						rows="4"
						:disabled="committingLocalChanges || pushingLocalChanges"
						@keydown.meta.enter.prevent="confirmLocalCommit"
						@keydown.ctrl.enter.prevent="confirmLocalCommit"
					></textarea>
				</label>
				<p v-if="localCommitError" class="pr-local-commit-error u-fs-13 u-mb-0">{{ localCommitError }}</p>
				<div class="pr-merge-confirm-actions pr-local-commit-actions u-flex u-justify-end u-gap-2-5 u-flex-wrap">
					<button type="button" class="btn btn-secondary" :disabled="committingLocalChanges || pushingLocalChanges" @click="closeLocalCommitModal">Cancel</button>
					<button type="button" class="btn btn-secondary" :disabled="localCommitActionDisabled" @click="confirmLocalCommit">
						<span v-if="committingLocalChanges && !commitAndPushRequested" class="async-loader"></span>
						<template v-else>Commit</template>
					</button>
					<button type="button" class="btn pr-merge-confirm-submit" :disabled="localCommitActionDisabled" @click="confirmLocalCommitAndPush">
						<span v-if="committingLocalChanges && commitAndPushRequested" class="async-loader"></span>
						<template v-else>Commit &amp; Push</template>
					</button>
				</div>
			</pr-modal-dialog>
		</Teleport>
	</div>
</template>

<script lang="ts">
import ClaudeNotesCard                  from '@/components/pr/ClaudeNotesCard.vue';
import PrCloseConfirmModal              from '@/components/pr/PrCloseConfirmModal.vue';
import PrDefaultBranchMergeConfirmModal from '@/components/pr/PrDefaultBranchMergeConfirmModal.vue';
import PrErrorModal                     from '@/components/pr/PrErrorModal.vue';
import PrMergeConfirmModal              from '@/components/pr/PrMergeConfirmModal.vue';
import PrModalDialog                    from '@/components/pr/PrModalDialog.vue';
import type { GitCheckout, GitWorkspaceStatus, LocalPrStatus, PullRequestCheckoutState, StackLayer } from '@/lib/api/gitCheckoutClient';
import {
	checkoutPullRequestBranch, checkoutStateForPr, checkoutTargetForPr, commitLocalPullRequestChanges, defaultBranchForPr,
	fetchLocalPullRequestStatus, mergeDefaultBranchIntoPullRequest, pushLocalPullRequestChanges, resetWorktreeToNaturalBranch, restackPullRequests
} from '@/lib/api/gitCheckoutClient';
import type {
	AsyncMergeResult, CheckAnnotation, CheckRunDetail, IssueComment, PullRequestLocation, PullRequestStackInfo, RepoLabel, ReviewComment,
	TestFailure
} from '@/lib/api/githubClient';
import GitHubClient, { isPullRequestConflicted, stripCommentTypePrefix } from '@/lib/api/githubClient';
import {
	armAutoMerge, type AutoMergeEntry, autoMergeEntryFor, type AutoMergePreview, isAutoMergeActive, previewAutoMerge, removeAutoMerge
} from '@/lib/autoMerge';
import type { ClaudeNoteDraft } from '@/lib/claudeNotes';
import type { CommentThread }   from '@/lib/diff/prDiffTypes';
import { renderGithubMarkdown } from '@/lib/githubMarkdown';
import { iconSvg }              from '@/lib/icons';
import type { ReviewDecision }  from '@/lib/store/prStore';
import {
	behindCounts, detailedChecks, issueComments as issueCommentRecords, prDetails, prKey, repoKey, repoLabels as repoLabelRecords,
	reviewComments as reviewCommentRecords, reviewDecision as reviewDecisionRecords
} from '@/lib/store/prStore';
import { formatDuration, timeAgo, toCursorFileHref } from '@/lib/utils';

import { Component, Prop, Vue, Watch } from 'vue-facing-decorator';

/** Review labels the Approve action clears, matching the board's `α/β/γ: review|changes requested` set. */
const TEAM_REQUESTED_LABEL = /^\s*[\u03b1\u03b2\u03b3]\s*:\s*(?:review|changes)[\s-]+requested\s*$/i;

/** Label the Approve action adds once the requested-review labels are gone. */
const READY_TO_MERGE_LABEL = 'ready to merge';

/** An Asana link in Markdown, stopping before the brackets, quotes or angle brackets that may wrap it. */
const ASANA_URL = /https:\/\/app\.asana\.com\/[^\s)\]>"'<]+/;

interface OverviewThread {
	id: number;
	path: string;
	line: number | null;
	side: string;
	comments: ReviewComment[];
	created_at: string;
	resolved: boolean;
	threadNodeId?: string;
}

type OverviewRow = { kind: 'issue'; key: string; sortTime: number; comment: IssueComment } | { kind: 'review-thread'; key: string; sortTime: number; thread: OverviewThread };

interface TestFailureState {
	loading: boolean;
	failures: TestFailure[];
}

/**
 * Everything on the Overview tab, and every action it offers. The pull request, its checks, labels, comments and
 * review decision are read from their store records rather than handed down, and the PR and git actions keep
 * their own in-flight state and dialogs here, since nothing outside this tab shows either.
 *
 * The view keeps it mounted while another tab is showing, so a merge poll or a checks poll survives a tab switch,
 * and calls `refresh()` when the pull request itself is re-read.
 */
@Component({
	components : { ClaudeNotesCard, PrCloseConfirmModal, PrDefaultBranchMergeConfirmModal, PrErrorModal, PrMergeConfirmModal, PrModalDialog },
	emits      : [ 'open-review-in-files', 'open-local-files', 'claude-notes-sent', 'worktree-changed', 'pr-changed', 'merged', 'background-refresh' ],
})
export default class PrOverviewTab extends Vue {

	@Prop({ required : true }) readonly owner!: string;
	@Prop({ required : true }) readonly repo!: string;
	@Prop({ required : true }) readonly prNumber!: number;
	/** Shared with the header's checkout badge, so the view owns it; `worktree-changed` reports what this tab's git actions did to it. */
	@Prop({ default : null }) readonly checkoutStatus!: GitWorkspaceStatus | null;
	/** Notes for Claude written for this PR and not sent yet, shown on the Claude card. */
	@Prop({ default : () => [] }) readonly claudeNotes!: ClaudeNoteDraft[];

	readonly timeAgo = timeAgo;

	checksLoading    = true;
	retryingChecks   = false;
	retryChecksError = '';
	commentsLoading  = false;

	labelDropdownOpen = false;
	labelSearch       = '';
	/** Root review comment id while a resolve/unresolve request is in flight */
	resolveTogglingThreadId: number | null              = null;
	testFailureStates: Record<string, TestFailureState> = {};

	/** Bumped every second while checks are in progress so elapsed times stay current. */
	checkDurationTick = 0;
	private _checkDurationTimer: ReturnType<typeof setInterval> | null = null;
	private _checksPollTimer: ReturnType<typeof setInterval> | null    = null;

	/** Review thread ids whose resolved threads are shown expanded (default collapsed). */
	resolvedThreadsExpanded: Record<number, true> = {};

	reviewPopoverThread: OverviewThread | null = null;
	reviewPopoverAnchor: DOMRect | null        = null;
	reviewPopoverLine: number | null           = null;
	reviewPopoverSide: 'LEFT' | 'RIGHT'        = 'RIGHT';

	issueReplyDraftId: number | null        = null;
	issueReplyBody                          = '';
	issueReplySubmitting                    = false;
	copiedUrl: string | null                = null;
	selectedWorktreePath                    = '';
	private copiedUrlResetId: number | null = null;

	approvingPr    = false;
	approvePrError = '';
	togglingDraft  = false;

	mergingPr                     = false;
	mergeConfirmOpen              = false;
	mergeConfirmUnmetRequirements = false;
	/** The native GitHub stack this PR is in; GitHub merges a stacked PR only through its async endpoint. */
	prStack: PullRequestStackInfo | null = null;
	/** The open PR this one is stacked on, native stack or hand-made: it has to merge first. */
	prBelow: { number: number; title: string } | null = null;
	armingAutoMerge                           = false;
	autoMergePreview: AutoMergePreview | null = null;
	cancellingAutoMerge                       = false;
	/** The open PRs stacked on this one, read when the merge dialog opens: they are rebased once it merges. */
	upstackLayers: StackLayer[] = [];
	loadingMergeStack           = false;
	/** Worktrees to hand back once the merge lands, fixed when it is confirmed: the stack is gone afterwards. */
	worktreesToResetAfterMerge: PullRequestCheckoutState[] = [];
	/** What the merge leaves to rebase, fixed when it is confirmed: GitHub retargets the layers right after. */
	pendingRestack: { mergedHeadSha: string; baseRef: string; layers: StackLayer[] } | null = null;
	mergePrError               = '';
	restackError               = '';
	private mergePollCancelled = false;

	closingPr         = false;
	closeConfirmOpen  = false;
	closeConfirmError = '';

	localPrStatus: LocalPrStatus | null = null;
	checkingOutPr                       = false;
	checkoutError                       = '';
	localGitError                       = '';
	committingLocalChanges              = false;
	pushingLocalChanges                 = false;
	localCommitModalOpen                = false;
	localCommitMessage                  = '';
	localCommitError                    = '';
	commitAndPushRequested              = false;
	mergingDefaultBranch                = false;
	defaultBranchMergeConfirmOpen       = false;
	defaultBranchMergeError             = '';

	/** The pull request's own record, which the view has already read before this tab is rendered. */
	get pr(): any {
		return prDetails.peek(this.prRecordKey)?.data ?? null;
	}

	get prRecordKey(): string {
		return prKey(this.owner, this.repo, this.prNumber);
	}

	/** Head commit SHA; required when replying / applying suggestions */
	get headSha(): string {
		return this.pr?.head?.sha || '';
	}

	get checks(): CheckRunDetail[] {
		return detailedChecks.peek(this.prRecordKey)?.data ?? [];
	}

	get repoLabels(): RepoLabel[] {
		return repoLabelRecords.peek(repoKey(this.owner, this.repo))?.data ?? [];
	}

	get reviewComments(): ReviewComment[] {
		return reviewCommentRecords.peek(this.prRecordKey)?.data ?? [];
	}

	get issueComments(): IssueComment[] {
		return issueCommentRecords.peek(this.prRecordKey)?.data ?? [];
	}

	/** Whether the issue comments have been read once, so a missing Asana card is known rather than not yet looked for. */
	get issueCommentsLoaded(): boolean {
		return issueCommentRecords.peek(this.prRecordKey) != null;
	}

	get reviewDecision(): ReviewDecision {
		return reviewDecisionRecords.peek(this.prRecordKey)?.data ?? null;
	}

	get reviewPopoverThreadPayload(): CommentThread | null {
		const t = this.reviewPopoverThread;
		return !t || t.line == null ? null : { path : t.path, line : t.line, side : this.toReviewSide(t.side), comments : t.comments };
	}

	get reviewPopoverSuggestionLineSnippet(): string {
		const first = this.reviewPopoverThread?.comments[0]?.body ?? '';
		return stripCommentTypePrefix(first).split('\n')[0]?.trimEnd() ?? '';
	}

	/** Unresolved count / total rows (issue comments + review threads). Issue comments count as unresolved. */
	get commentsUnresolvedTotalLabel(): string {
		if (this.commentsLoading) {
			return '... / ...';
		}
		const issues            = this.issueComments.length;
		const threads           = this.reviewCommentThreads;
		const unresolvedThreads = threads.filter(t => !t.resolved).length;
		const unresolved        = issues + unresolvedThreads;
		const total             = issues + threads.length;
		return `${unresolved} / ${total}`;
	}

	get headBranchText(): string {
		const h = this.pr?.head;
		return h ? String(h.label || h.ref || '—') : '—';
	}

	get baseBranchText(): string {
		const b = this.pr?.base;
		return b ? String(b.ref || '—') : '—';
	}

	get branchCompareTitle(): string {
		return `${this.headBranchText} into ${this.baseBranchText}`;
	}

	get prUrl(): string {
		return String(this.pr?.html_url || `https://github.com/${this.owner}/${this.repo}/pull/${this.prNumber}`);
	}

	/** The first Asana task linked from the description, else from the issue comments, oldest first. */
	get asanaCardUrl(): string | null {
		const comments = [ ...this.issueComments ].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
		for (const text of [ this.pr?.body, ...comments.map(c => c.body) ]) {
			const url = text?.match(ASANA_URL)?.[0];
			if (url) {
				return url;
			}
		}
		return null;
	}

	copyIcon(url: string): string {
		return iconSvg(this.copiedUrl === url ? 'checkmark' : 'copy', 14);
	}

	get authorDisplayName(): string {
		return !this.pr?.user?.login ? '—' : GitHubClient.getFirstName(this.pr.user.login);
	}

	get showApproveAction(): boolean {
		return Boolean(this.pr && this.pr.state === 'open' && !this.pr.merged && this.reviewDecision !== 'APPROVED');
	}

	get showCloseAction(): boolean {
		return Boolean(this.pr && this.pr.state === 'open' && !this.pr.merged);
	}

	get showDraftToggle(): boolean {
		return Boolean(this.pr && this.pr.state === 'open' && !this.pr.merged);
	}

	/** Any non-draft PR that is not already merged; GitHub answers with an error if the merge is not allowed. */
	get showMergeAction(): boolean {
		return Boolean(this.pr && !this.pr.draft && !this.pr.merged) || this.mergingPr;
	}

	get canToggleDraft(): boolean {
		return Boolean(this.pr && this.pr.state === 'open' && !this.pr.merged);
	}

	/** True when GitHub merge state, review, and checks look ready to merge without warnings. */
	get mergeRequirementsMet(): boolean {
		if (!this.pr || this.pr.draft || this.pr.state !== 'open' || this.pr.merged) {
			return false;
		}
		if (this.reviewDecision !== 'APPROVED') {
			return false;
		}
		if (this.pr.mergeable === false || this.pr.mergeable === null) {
			return false;
		}
		const ms = this.pr.mergeable_state as string | undefined;
		return ms && ms !== 'clean' ? false : this.checks.every(check => this.isCheckPassed(check));
	}

	get autoMergeEntry(): AutoMergeEntry | null {
		return autoMergeEntryFor(this.owner, this.repo, this.prNumber);
	}

	get autoMergeActive(): boolean {
		return isAutoMergeActive(this.autoMergeEntry);
	}

	/** Merge when ready is offered whenever merging now would not go through on its own. */
	get offerAutoMerge(): boolean {
		return Boolean(this.prBelow) || !this.mergeRequirementsMet;
	}

	/** Where the merge lands: the PR's own base, which for the bottom of a stack is the stack's base. */
	get mergeTargetRef(): string {
		return this.pr?.base?.ref || '';
	}

	get mergeTooltip(): string {
		if (this.prBelow) {
			return `Stacked on #${this.prBelow.number}, which has to merge first: a stack merges from the bottom up. Set this one to merge on its own once it can.`;
		}
		return "Squash all commits into one and merge into the base branch (same as GitHub's squash merge).";
	}

	get worktreesToResetOnMerge(): PullRequestCheckoutState[] {
		return this.worktreeToResetOnMerge ? [ this.worktreeToResetOnMerge ] : [];
	}

	/** A worktree parked on the PR branch is free again once merged, so it goes back to its directory-named branch. */
	get worktreeToResetOnMerge(): PullRequestCheckoutState | null {
		const checkout = this.checkoutState;
		return !checkout || checkout.isMain || checkout.branch === checkout.label ? null : checkout;
	}

	get localCommitActionDisabled(): boolean {
		return this.committingLocalChanges || this.pushingLocalChanges || !this.localCommitMessage.trim();
	}

	get showPrActions(): boolean {
		return this.showApproveAction || this.showMergeAction || this.showCloseAction || this.showDraftToggle;
	}

	/** Merging origin/dev and its behind count need no checkout, so the row stays for a workspace-less setup too. */
	get showGitActions(): boolean {
		return this.showCheckoutAction || this.showLocalGitActions || this.showMergeDefaultBranchAction || Boolean(this.defaultBranchBehindText);
	}

	get checkoutState(): PullRequestCheckoutState | null {
		return checkoutStateForPr(this.pr, this.checkoutStatus);
	}

	get checkoutWorkspaceReady(): boolean {
		return this.checkoutStatus?.mode === 'single' || this.checkoutStatus?.mode === 'worktree-parent';
	}

	get showCheckoutAction(): boolean {
		return Boolean(this.pr && this.pr.state === 'open' && !this.pr.merged && this.checkoutWorkspaceReady && checkoutTargetForPr(this.pr) && !this.checkoutState);
	}

	get showLocalGitActions(): boolean {
		return Boolean(this.pr && this.pr.state === 'open' && !this.pr.merged && this.checkoutState);
	}

	get commitLocalDisabled(): boolean {
		return this.committingLocalChanges || this.pushingLocalChanges || !this.localPrStatus?.hasLocalChanges;
	}

	get pushLocalDisabled(): boolean {
		const aheadCount = this.localPrStatus?.aheadCount ?? 0;
		return this.pushingLocalChanges || this.committingLocalChanges || aheadCount < 1;
	}

	get commitLocalTitle(): string {
		if (this.localPrStatus?.hasLocalChanges) {
			return 'Commit all current local changes in the checked-out pull request';
		}
		return 'No local changes to commit';
	}

	get pushLocalTitle(): string {
		const aheadCount = this.localPrStatus?.aheadCount ?? 0;
		if (aheadCount > 0) {
			return `Push ${aheadCount} committed change${aheadCount === 1 ? '' : 's'} to the pull request branch`;
		}
		return 'No committed changes to push';
	}

	get defaultBranch(): string {
		return defaultBranchForPr(this.pr);
	}

	/** A checkout merges in its worktree; anything else merges on GitHub, which can only reach a same-repo branch. */
	get showMergeDefaultBranchAction(): boolean {
		return Boolean(this.defaultBranch) && (this.showLocalGitActions || this.canMergeDefaultBranchOnGithub);
	}

	/**
	 * A fork's branch lives in another repository, where this repository's default branch does not exist. Held
	 * back until the workspace has been read, so a checked-out pull request never briefly offers the wrong merge.
	 */
	get canMergeDefaultBranchOnGithub(): boolean {
		const pr = this.pr;
		if (!pr || pr.state !== 'open' || pr.merged || !this.checkoutStatus || this.checkoutState || !pr.head?.ref) {
			return false;
		}
		const headRepo = pr.head?.repo?.full_name;
		return typeof headRepo === 'string' && headRepo.toLowerCase() === `${this.owner}/${this.repo}`.toLowerCase();
	}

	/** Commits on the default branch the checkout is missing, or null while that is still unknown. */
	get defaultBranchBehindCount(): number | null {
		return this.localPrStatus?.behindDefaultBranchCount ?? null;
	}

	/** GitHub's count for the pull request's head commit, for a pull request with no local checkout to count. */
	get remoteDefaultBranchBehindCount(): number | null {
		const headSha = this.pr?.head?.sha;
		if (!headSha || !this.defaultBranch) {
			return null;
		}
		return behindCounts.peek(`${repoKey(this.owner, this.repo)}:${this.defaultBranch}...${headSha}`)?.data ?? null;
	}

	/**
	 * Right-aligned on the Git Actions row; empty while the count is unknown, so nothing is implied. A checkout
	 * is counted locally, since its HEAD can be ahead of the pushed branch; anything else is counted by GitHub.
	 */
	get defaultBranchBehindText(): string {
		if (!this.pr || this.pr.state !== 'open' || this.pr.merged || !this.defaultBranch) {
			return '';
		}
		if (!this.checkoutStatus) {
			return '';
		}
		const behind = this.checkoutState ? this.defaultBranchBehindCount : this.remoteDefaultBranchBehindCount;
		if (behind == null) {
			return '';
		}
		if (behind === 0) {
			return `Up to date with origin/${this.defaultBranch}`;
		}
		return `${behind} commit${behind === 1 ? '' : 's'} behind origin/${this.defaultBranch}`;
	}

	get mergeDefaultBranchDisabled(): boolean {
		if (this.mergingDefaultBranch || this.committingLocalChanges || this.pushingLocalChanges) {
			return true;
		}
		if (!this.checkoutState) {
			return this.remoteDefaultBranchBehindCount === 0;
		}
		return this.defaultBranchBehindCount === 0 || Boolean(this.localPrStatus?.hasLocalChanges);
	}

	get mergeDefaultBranchTitle(): string {
		const behind = this.checkoutState ? this.defaultBranchBehindCount : this.remoteDefaultBranchBehindCount;
		if (behind === 0) {
			return `Already up to date with origin/${this.defaultBranch}`;
		}
		if (!this.checkoutState) {
			return `Merge the latest origin/${this.defaultBranch} into ${this.pr?.head?.ref} on GitHub`;
		}
		if (this.localPrStatus?.hasLocalChanges) {
			return `Commit or discard local changes before merging origin/${this.defaultBranch}`;
		}
		return `Pull the checked-out pull request branch, then merge the latest origin/${this.defaultBranch} into it`;
	}

	get worktreeOptions(): GitCheckout[] {
		return this.checkoutStatus?.mode !== 'worktree-parent' ? [] : this.checkoutStatus.checkouts;
	}

	get showWorktreeSelector(): boolean {
		return this.checkoutStatus?.mode === 'worktree-parent';
	}

	get checkoutDisabled(): boolean {
		if (this.checkingOutPr) {
			return true;
		}
		return this.showWorktreeSelector ? !this.selectedWorktreePath : false;
	}

	get checkoutStatusText(): string {
		if (this.checkoutState) {
			return this.checkoutState.shaMatches ? `Checked out in ${this.checkoutState.label}` : `Checked out in ${this.checkoutState.label} (behind PR head)`;
		}
		if (this.checkoutStatus?.mode === 'worktree-parent') {
			return `${this.checkoutStatus.checkouts.length} worktrees available`;
		}
		return this.checkoutStatus?.mode === 'single' ? 'Checkout workspace ready' : '';
	}

	get checkoutStatusTitle(): string {
		return this.checkoutState ? this.checkoutState.path : this.checkoutStatus?.workspaceDir || '';
	}

	get cursorCheckoutPath(): string {
		return this.checkoutState?.hostPath || this.checkoutState?.path || '';
	}

	get cursorCheckoutHref(): string {
		const path = this.cursorCheckoutPath;
		return path ? toCursorFileHref(path) : '';
	}

	/** Where this pull request is checked out, or empty; a change means its local status is someone else's now. */
	get checkoutPath(): string {
		return this.checkoutState?.path ?? '';
	}

	@Watch('checkoutPath')
	onCheckoutPathChanged(): void {
		void this.refreshLocalPrStatus();
		void this.loadRemoteDefaultBranchBehind();
	}

	@Watch('checkoutStatus', { immediate : true, deep : true })
	onCheckoutStatusChanged(): void {
		if (!this.showWorktreeSelector) {
			this.selectedWorktreePath = '';
			return;
		}
		if (this.selectedWorktreePath && this.worktreeOptions.some(checkout => checkout.path === this.selectedWorktreePath && !checkout.dirty)) {
			return;
		}
		this.selectedWorktreePath = this.worktreeOptions.find(checkout => !checkout.dirty)?.path || '';
	}

	get hasConflicts(): boolean {
		return isPullRequestConflicted(this.pr);
	}

	get draftToggleTooltip(): string {
		if (!this.pr) {
			return '';
		}
		return this.pr.draft ? 'Publish this pull request (remove draft), same as on GitHub.' : 'Convert to draft: stays open but is not ready for review until you publish.';
	}

	get reviewCommentThreads(): OverviewThread[] {
		const list     = this.reviewComments || [];
		const rootMap  = new Map<number, ReviewComment>();
		const replyMap = new Map<number, ReviewComment[]>();
		for (const c of list) {
			if (c.in_reply_to_id) {
				const rid = c.in_reply_to_id;
				const arr = replyMap.get(rid);
				if (arr) {
					arr.push(c);
				}
				else {
					replyMap.set(rid, [ c ]);
				}
			}
			else {
				rootMap.set(c.id, c);
			}
		}
		const threads: OverviewThread[] = [];
		for (const [ rootId, root ] of rootMap) {
			const replies  = replyMap.get(rootId) || [];
			const all      = [ root, ...replies ].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
			const resolved = !all.some(c => c.isResolved === false);
			threads.push({
				id           : rootId,
				path         : root.path,
				line         : root.line,
				side         : root.side,
				comments     : all,
				created_at   : root.created_at,
				resolved,
				threadNodeId : root.threadNodeId,
			});
		}
		return threads;
	}

	get sortedOverviewComments(): OverviewRow[] {
		const rows: OverviewRow[] = [];
		for (const comment of this.issueComments || []) {
			rows.push({ kind : 'issue', key : `issue-${comment.id}`, sortTime : new Date(comment.created_at).getTime(), comment });
		}
		for (const thread of this.reviewCommentThreads) {
			rows.push({
				kind     : 'review-thread',
				key      : `thread-${thread.id}`,
				sortTime : new Date(thread.created_at).getTime(),
				thread,
			});
		}
		rows.sort((a, b) => b.sortTime - a.sortTime);
		return rows;
	}

	commentBlockClass(item: OverviewRow): string[] {
		if (item.kind === 'issue') {
			return [ 'pr-detail-comment-issue' ];
		}
		return item.thread.resolved
			? [ 'pr-detail-comment-review', 'pr-detail-comment-resolved' ]
			: [ 'pr-detail-comment-review' ];
	}

	isResolvedThreadExpanded(threadId: number): boolean {
		return !!this.resolvedThreadsExpanded[threadId];
	}

	expandResolvedThread(threadId: number) {
		this.resolvedThreadsExpanded = { ...this.resolvedThreadsExpanded, [threadId] : true };
	}

	collapseResolvedThread(threadId: number) {
		const next = { ...this.resolvedThreadsExpanded };
		delete next[threadId];
		this.resolvedThreadsExpanded = next;
	}

	/** One-line summary for collapsed resolved threads (path, line, truncated body). */
	resolvedThreadBriefTitle(thread: OverviewThread): string {
		const first    = thread.comments[0]?.body || '';
		const stripped = stripCommentTypePrefix(first)
			.replace(/```[\s\S]*?```/g, ' ')
			.replace(/`[^`]*`/g, ' ')
			.replace(/\[[^\]]*\]\([^)]*\)/g, '$1')
			.replace(/[#*_~]/g, '')
			.replace(/\s+/g, ' ')
			.trim();
		const preview = stripped.length > 64 ? `${stripped.slice(0, 61).trimEnd()}…` : stripped;
		const loc     = thread.line != null ? ` · line ${thread.line}` : '';
		const file    = thread.path.split('/').pop() || thread.path;
		const head    = `${file}${loc}`;
		return preview ? `${head} — ${preview}` : head;
	}

	markdownConversation(body: string): string {
		return renderGithubMarkdown(body);
	}

	markdownReview(body: string): string {
		return renderGithubMarkdown(stripCommentTypePrefix(body));
	}

	/** Which pull request this thread belongs to, so resolving writes straight into that record. */
	get prLocation(): PullRequestLocation {
		return { owner : this.owner, repo : this.repo, number : this.prNumber };
	}

	async toggleThreadResolved(thread: OverviewThread) {
		const nodeId = thread.threadNodeId;
		if (!nodeId || this.resolveTogglingThreadId != null) {
			return;
		}
		this.resolveTogglingThreadId = thread.id;
		try {
			await GitHubClient.setReviewThreadResolved(nodeId, !thread.resolved, this.prLocation);
			void this.loadComments(true);
		}
		catch (e: any) {
			console.error('Failed to toggle review thread resolved:', e);
		}
		finally {
			this.resolveTogglingThreadId = null;
		}
	}

	/** Copies a URL and marks its button copied for 2s; when the clipboard is refused, selects the link's text instead. */
	async copyUrl(url: string, linkSelector: string) {
		try {
			await navigator.clipboard.writeText(url);
			this.copiedUrl = url;
			if (this.copiedUrlResetId != null) {
				window.clearTimeout(this.copiedUrlResetId);
			}
			this.copiedUrlResetId = window.setTimeout(() => {
				this.copiedUrl        = null;
				this.copiedUrlResetId = null;
			}, 2000);
		}
		catch {
			const link = this.$el?.querySelector?.(linkSelector) as HTMLElement | null;
			if (!link) {
				return;
			}
			const range = document.createRange();
			range.selectNodeContents(link);
			const sel = window.getSelection();
			sel?.removeAllRanges();
			sel?.addRange(range);
		}
	}

	get checksSummaryText(): string {
		if (this.checksLoading) {
			return '...';
		}
		if (!this.checks.length) {
			return '0';
		}
		const passed          = this.checks.filter(c => this.isCheckPassed(c)).length;
		const failed          = this.checks.filter(c => this.isCheckFailed(c)).length;
		const pending         = this.checks.length - passed - failed;
		const parts: string[] = [];
		if (passed) {
			parts.push(`${passed} passed`);
		}
		if (failed) {
			parts.push(`${failed} failed`);
		}
		if (pending) {
			parts.push(`${pending} pending`);
		}
		return parts.join(', ');
	}

	get currentLabelNames(): Set<string> {
		return new Set((this.pr?.labels || []).map((l: any) => l.name.toLowerCase()));
	}

	get filteredRepoLabels(): RepoLabel[] {
		const current = this.currentLabelNames;
		const search  = this.labelSearch.toLowerCase();
		return this.repoLabels.filter(l => !current.has(l.name.toLowerCase())).filter(l => l.name.toLowerCase().includes(search));
	}

	isCheckPassed(check: CheckRunDetail): boolean {
		return [ 'success', 'neutral', 'skipped' ].includes(check.conclusion ?? '');
	}

	isCheckFailed(check: CheckRunDetail): boolean {
		return [ 'failure', 'timed_out', 'cancelled', 'error' ].includes(check.conclusion ?? '');
	}

	checkIconClass(check: CheckRunDetail): string {
		if (this.isCheckPassed(check)) {
			return 'check-passed';
		}
		return this.isCheckFailed(check) ? 'check-failed' : 'check-pending';
	}

	checkIcon(check: CheckRunDetail): string {
		if (this.isCheckPassed(check)) {
			return '✓';
		}
		return this.isCheckFailed(check) ? '✗' : '●';
	}

	checkLabel(check: CheckRunDetail): string {
		if (check.conclusion) {
			return check.conclusion.replace(/_/g, ' ');
		}
		if (check.status === 'in_progress') {
			return 'in progress';
		}
		return check.status === 'queued' ? 'queued' : 'pending';
	}

	checkDuration(check: CheckRunDetail): string | null {
		void this.checkDurationTick;
		if (!check.startedAt) {
			return null;
		}
		const start = new Date(check.startedAt).getTime();
		if (check.status === 'in_progress') {
			return formatDuration(Date.now() - start);
		}
		if (check.status === 'completed' && check.completedAt) {
			const end = new Date(check.completedAt).getTime();
			return formatDuration(end - start);
		}
		return null;
	}

	/** Failed checks that ran in GitHub Actions, the only kind GitHub can re-run. */
	get retryableChecks(): CheckRunDetail[] {
		return this.checks.filter(check => this.isActionTestFailure(check));
	}

	async retryFailedChecks(): Promise<void> {
		this.retryingChecks   = true;
		this.retryChecksError = '';
		try {
			await GitHubClient.rerunFailedJobs(this.owner, this.repo, this.retryableChecks);
			// The restarted jobs change the checks, so the whole tab refreshes, spinning the view's Refresh button.
			// GitHub queues the re-run a moment after answering, so the poll keeps going until the jobs show as restarted.
			const refresh = this.refresh(true);
			this.$emit('background-refresh', refresh);
			await refresh;
			this.startChecksPolling();
		}
		catch (err: any) {
			this.retryChecksError = `Could not re-run failed jobs: ${err?.message || err}`;
		}
		finally {
			this.retryingChecks = false;
		}
	}

	get hasPendingChecks(): boolean {
		return this.checks.some(check => !this.isCheckPassed(check) && !this.isCheckFailed(check));
	}

	get hasInProgressChecks(): boolean {
		return this.checks.some(c => c.status === 'in_progress' && c.startedAt);
	}

	@Watch('checks', { immediate : true, deep : true })
	onChecksChanged(): void {
		if (this.hasInProgressChecks) {
			this.startCheckDurationTimer();
		}
		else {
			this.stopCheckDurationTimer();
		}
		for (const check of this.checks) {
			if (this.isActionTestFailure(check) && !this.testFailureState(check)) {
				void this.loadTestFailures(check);
			}
		}
	}

	testFailureState(check: CheckRunDetail): TestFailureState | undefined {
		return this.testFailureStates[this.testFailureKey(check)];
	}

	isActionTestFailure(check: CheckRunDetail): boolean {
		return this.isCheckFailed(check) && Boolean(check.url?.includes('/actions/runs/'));
	}

	async loadTestFailures(check: CheckRunDetail): Promise<void> {
		const key              = this.testFailureKey(check);
		this.testFailureStates = { ...this.testFailureStates, [key] : { loading : true, failures : [] } };
		try {
			const failures         = await GitHubClient.fetchTestFailures(this.owner, this.repo, check);
			this.testFailureStates = { ...this.testFailureStates, [key] : { loading : false, failures } };
		}
		catch {
			this.testFailureStates = { ...this.testFailureStates, [key] : { loading : false, failures : [] } };
		}
	}

	testFailureKey(check: CheckRunDetail): string {
		return check.url || check.name;
	}

	startCheckDurationTimer(): void {
		if (this._checkDurationTimer) {
			return;
		}
		this._checkDurationTimer = setInterval(() => {
			this.checkDurationTick++;
		}, 1000);
	}

	stopCheckDurationTimer(): void {
		if (this._checkDurationTimer) {
			clearInterval(this._checkDurationTimer);
			this._checkDurationTimer = null;
		}
	}

	failureAnnotations(check: CheckRunDetail): CheckAnnotation[] {
		return !this.isCheckFailed(check) ? [] : check.annotations.filter(a => a.level === 'failure' || a.level === 'warning');
	}

	labelStyle(label: any): Record<string, string> {
		const c = `#${label.color}`;
		return { background : `${c}22`, color : c, borderColor : `${c}44` };
	}

	toggleLabelDropdown() {
		this.labelDropdownOpen = !this.labelDropdownOpen;
		this.labelSearch       = '';
	}

	toReviewSide(side: string): 'LEFT' | 'RIGHT' {
		return side === 'LEFT' ? 'LEFT' : 'RIGHT';
	}

	emitOpenReviewInFiles(thread: OverviewThread): void {
		if (thread.line == null) {
			return;
		}
		this.closeReviewReplyPopover();
		this.$emit('open-review-in-files', { path : thread.path, line : thread.line, side : this.toReviewSide(thread.side) });
	}

	openReviewReplyPopover(thread: OverviewThread, e: MouseEvent): void {
		if (thread.line == null || !thread.comments.length) {
			return;
		}
		const raw = e.currentTarget;
		let rect  = new DOMRect(24, Math.max(24, window.innerHeight * 0.15), 0, 28);
		if (raw instanceof HTMLElement) {
			rect = raw.getBoundingClientRect();
		}
		this.reviewPopoverThread = thread;
		this.reviewPopoverLine   = thread.line;
		this.reviewPopoverSide   = this.toReviewSide(thread.side);
		this.reviewPopoverAnchor = rect;
	}

	closeReviewReplyPopover(): void {
		this.reviewPopoverThread = null;
		this.reviewPopoverAnchor = null;
		this.reviewPopoverLine   = null;
		this.reviewPopoverSide   = 'RIGHT';
	}

	onReviewPopoverCommentsUpdated(): void {
		this.closeReviewReplyPopover();
		void this.loadComments(true);
	}

	openIssueReplyDraft(commentId: number): void {
		this.issueReplyDraftId = commentId;
		this.issueReplyBody    = '';
	}

	cancelIssueReply(): void {
		this.issueReplyDraftId = null;
		this.issueReplyBody    = '';
	}

	async submitIssueReply(): Promise<void> {
		if (!this.issueReplyBody.trim() || this.issueReplyDraftId == null || this.issueReplySubmitting) {
			return;
		}
		this.issueReplySubmitting = true;
		try {
			await GitHubClient.createIssueComment(this.owner, this.repo, this.prNumber, this.issueReplyBody.trim());
			this.issueReplyDraftId = null;
			this.issueReplyBody    = '';
			void this.loadComments(true);
		}
		catch (e: any) {
			console.error('Failed to create issue comment:', e);
		}
		finally {
			this.issueReplySubmitting = false;
		}
	}

	onOverviewPopoverOutside(ev: MouseEvent): void {
		if (!this.reviewPopoverThread) {
			return;
		}
		const raw              = ev.target;
		let el: Element | null = null;
		if (raw instanceof Element) {
			el = raw;
		}
		else if (raw instanceof Node) {
			el = raw.parentElement;
		}
		if (!el) {
			return;
		}
		if (el.closest('.comment-popover') || el.closest('.pr-overview-reply-hit') || el.closest('.pr-detail-thread-path-link')) {
			return;
		}
		this.closeReviewReplyPopover();
	}

	mounted() {
		document.addEventListener('mousedown', this.onOverviewPopoverOutside, true);
		void this.refresh();
	}

	beforeUnmount() {
		document.removeEventListener('mousedown', this.onOverviewPopoverOutside, true);
		this.mergePollCancelled = true;
		this.stopChecksPolling();
		this.stopCheckDurationTimer();
		if (this.copiedUrlResetId != null) {
			window.clearTimeout(this.copiedUrlResetId);
		}
	}

	handleAddLabel(name: string) {
		void this.addLabel(name);
		this.labelDropdownOpen = false;
	}

	emitCheckout(): void {
		void this.checkoutPrBranch(this.showWorktreeSelector ? this.selectedWorktreePath : undefined);
	}

	/**
	 * Re-reads everything this tab shows. Each read goes to its store record, so what is already current costs
	 * nothing; `force` revalidates past the records' TTLs, which is what the header's Refresh button asks for.
	 */
	async refresh(force = false): Promise<void> {
		await Promise.all([
			this.loadChecks(force),
			this.loadRepoLabels(force),
			this.loadComments(force),
			this.loadReviewDecision(force),
			this.loadStack(),
			this.refreshLocalPrStatus(),
			this.loadRemoteDefaultBranchBehind(force),
		]);
	}

	/** Only asked for when there is no checkout to count from; an open pull request is the only one it means anything for. */
	async loadRemoteDefaultBranchBehind(force = false): Promise<void> {
		const headSha = this.pr?.head?.sha;
		if (this.checkoutState || !headSha || !this.defaultBranch || this.pr.state !== 'open' || this.pr.merged) {
			return;
		}
		await GitHubClient.fetchCommitsBehind(this.owner, this.repo, this.defaultBranch, headSha, force);
	}

	async loadChecks(force = false): Promise<void> {
		this.checksLoading = true;
		try {
			await GitHubClient.fetchDetailedChecks(this.owner, this.repo, this.prNumber, force);
			if (this.hasPendingChecks) {
				this.startChecksPolling();
			}
		}
		catch {
			/* The record keeps whatever it last held. */
		}
		finally {
			this.checksLoading = false;
		}
	}

	startChecksPolling(): void {
		this.stopChecksPolling();
		this._checksPollTimer = setInterval(async () => {
			try {
				// Forced: the poll runs faster than the record's TTL, and it exists precisely to find out
				// whether CI has moved — the one thing no version in the store can answer.
				const poll = GitHubClient.fetchDetailedChecks(this.owner, this.repo, this.prNumber, true);
				// The view's Refresh button spins for as long as the poll runs.
				this.$emit('background-refresh', poll);
				await poll;
				if (!this.hasPendingChecks) {
					this.stopChecksPolling();
				}
			}
			catch {
				this.stopChecksPolling();
			}
		}, 10000);
	}

	stopChecksPolling(): void {
		if (this._checksPollTimer) {
			clearInterval(this._checksPollTimer);
			this._checksPollTimer = null;
		}
	}

	async loadRepoLabels(force = false): Promise<void> {
		await GitHubClient.fetchRepoLabels(this.owner, this.repo, force).catch(() => []);
	}

	async loadComments(force = false): Promise<void> {
		this.commentsLoading = true;
		try {
			await Promise.allSettled([
				GitHubClient.fetchPRReviewComments(this.owner, this.repo, this.prNumber, force),
				GitHubClient.fetchPRIssueComments(this.owner, this.repo, this.prNumber, force),
			]);
		}
		finally {
			this.commentsLoading = false;
		}
	}

	/** Read with the rest of the tab so the Merge button is held back up front on a PR higher in a stack. */
	async loadStack(): Promise<void> {
		const pr = this.pr;
		if (!pr || pr.state !== 'open' || pr.merged) {
			this.prStack = null;
			this.prBelow = null;
			return;
		}
		this.prStack = await GitHubClient.fetchPullRequestStack(this.owner, this.repo, this.prNumber);
		const stack  = this.prStack;
		const below  = stack?.entries.find(entry => entry.open && entry.position === stack.position - 1);
		if (below) {
			this.prBelow = { number : below.number, title : below.title };
		}
		else {
			// A hand-made stack: the base is another open PR's head branch.
			const base   = pr.base?.ref;
			this.prBelow = !stack && base && base !== this.defaultBranch
				? await GitHubClient.fetchPullRequestBelow(this.owner, this.repo, base).catch(() => null)
				: null;
		}
	}

	/** The PRs that sit on this one and must be rebased once it merges. */
	async loadUpstack(): Promise<void> {
		const head         = this.pr?.head;
		const ownRepo      = head?.repo?.full_name?.toLowerCase() === `${this.owner}/${this.repo}`.toLowerCase();
		this.upstackLayers = head?.ref && ownRepo ? await GitHubClient.fetchStackLayersAbove(this.owner, this.repo, head.ref) : [];
	}

	/**
	 * A stacked PR that lacks commits of the layer below has to be rebased past them once this one merges, and
	 * that stops if both touch the same lines. Find those commits so the merge dialog can warn before it starts.
	 */
	async loadUpstackMissingCommits(): Promise<void> {
		const targetRef = this.mergeTargetRef;
		const missing   = await Promise.all(this.upstackLayers.map(layer => layer.baseRef && targetRef
			? GitHubClient.fetchCommitsMissingFromStackLayer(this.owner, this.repo, targetRef, layer.baseRef, layer.headSha)
			: null));
		this.upstackLayers = this.upstackLayers.map((layer, index) => ({ ...layer, missing : missing[index] || undefined }));
	}

	async loadReviewDecision(force = false): Promise<void> {
		await GitHubClient.fetchPullRequestReviewDecision(this.owner, this.repo, this.prNumber, force).catch(() => null);
	}

	/**
	 * Only a checked-out pull request has a local status; asking for any other gets a 400. The checkout status
	 * usually lands after this tab mounts, which is what the watcher on the checkout's path is for.
	 */
	async refreshLocalPrStatus(): Promise<void> {
		const target = checkoutTargetForPr(this.pr);
		if (!target || !this.checkoutState) {
			this.localPrStatus = null;
			return;
		}
		try {
			this.localPrStatus = await fetchLocalPullRequestStatus(target, this.defaultBranch);
		}
		catch {
			this.localPrStatus = null;
		}
	}

	async addLabel(name: string): Promise<void> {
		try {
			await GitHubClient.addLabel(`${this.owner}/${this.repo}`, this.prNumber, name);
			const matched = this.repoLabels.find(l => l.name === name);
			if (matched) {
				this.pr.labels.push({ id : matched.id, name : matched.name, color : matched.color });
			}
		}
		catch (e: any) {
			console.error('Failed to add label:', e);
		}
	}

	async removeLabel(name: string): Promise<void> {
		try {
			await GitHubClient.removeLabel(`${this.owner}/${this.repo}`, this.prNumber, name);
			this.pr.labels = this.pr.labels.filter((l: any) => l.name !== name);
		}
		catch (e: any) {
			console.error('Failed to remove label:', e);
		}
	}

	async approvePr(): Promise<void> {
		if (this.approvingPr || !this.headSha) {
			return;
		}
		this.approvingPr    = true;
		this.approvePrError = '';
		const fullRepo      = `${this.owner}/${this.repo}`;
		try {
			await GitHubClient.submitReview(this.owner, this.repo, this.prNumber, this.headSha, [], 'APPROVE');
			const labelsToRemove = ((this.pr.labels || []) as { name: string }[])
				.filter(l => typeof l.name === 'string' && TEAM_REQUESTED_LABEL.test(l.name));
			for (const l of labelsToRemove) {
				try {
					await GitHubClient.removeLabel(fullRepo, this.prNumber, l.name);
					this.pr.labels = (this.pr.labels || []).filter((x: any) => x.name !== l.name);
				}
				catch (e: any) {
					console.error('Failed to remove label after approve:', e);
				}
			}
			const hasReadyToMergeLabel = (this.pr.labels || []).some(
				(x: any) => typeof x.name === 'string' && x.name.toLowerCase() === READY_TO_MERGE_LABEL
			);
			if (!hasReadyToMergeLabel) {
				try {
					const readyName
						= this.repoLabels.find(lab => lab.name.toLowerCase() === READY_TO_MERGE_LABEL)?.name ?? READY_TO_MERGE_LABEL;
					await GitHubClient.addLabel(fullRepo, this.prNumber, readyName);
				}
				catch (e: any) {
					console.error('Failed to add ready to merge label:', e);
				}
			}
			// Both forced: each record is younger than its TTL, so an unforced read would hand back the
			// pre-approval labels and decision this action has just changed.
			try {
				await GitHubClient.fetchPRDetail(this.owner, this.repo, this.prNumber, true);
			}
			catch (e: any) {
				console.error('Failed to refresh PR labels after approve:', e);
			}
			await this.loadReviewDecision(true);
		}
		catch (e: any) {
			console.error('Failed to approve PR:', e);
			this.approvePrError = typeof e?.message === 'string' && e.message.trim() ? e.message.trim() : 'Failed to approve pull request';
		}
		finally {
			this.approvingPr = false;
		}
	}

	async togglePrDraft(): Promise<void> {
		if (!this.pr || !this.canToggleDraft || this.togglingDraft) {
			return;
		}
		const pullRequestId = this.pr.node_id;
		if (!pullRequestId) {
			console.error('Missing pull request node id for draft toggle');
			return;
		}
		this.togglingDraft = true;
		try {
			const updated = await GitHubClient.setPullRequestDraft(pullRequestId, !this.pr.draft, this.prLocation);
			this.pr.draft = updated.draft;
		}
		catch (e: any) {
			console.error('Failed to update draft state:', e);
		}
		finally {
			this.togglingDraft = false;
		}
	}

	async openMergeConfirm(): Promise<void> {
		if (this.mergingPr || !this.pr) {
			return;
		}
		// Read fresh: the stack around this PR can change at any moment.
		this.loadingMergeStack = true;
		try {
			await Promise.all([ this.loadStack(), this.loadUpstack() ]);
			await Promise.all([ this.loadUpstackMissingCommits(), this.loadAutoMergeBlocker() ]);
		}
		catch (error: any) {
			this.mergePrError = `Could not read the PRs stacked on this one: ${error?.message || 'unknown error'}`;
			return;
		}
		finally {
			this.loadingMergeStack = false;
		}
		this.mergePrError                  = '';
		this.mergeConfirmUnmetRequirements = !this.mergeRequirementsMet;
		this.mergeConfirmOpen              = true;
	}

	closeMergeConfirm(): void {
		if (this.mergingPr) {
			return;
		}
		this.mergeConfirmOpen              = false;
		this.mergeConfirmUnmetRequirements = false;
	}

	/** The server's own reading of what auto-merge would wait for, so the dialog says it before it is armed. */
	async loadAutoMergeBlocker(): Promise<void> {
		this.autoMergePreview = null;
		this.autoMergePreview = await previewAutoMerge(this.owner, this.repo, this.prNumber).catch(() => null);
	}

	/** Hand the merge to the PRism server, which merges, restacks and retargets once the PR can merge. */
	async confirmAutoMerge(skipReview = false): Promise<void> {
		if (this.armingAutoMerge) {
			return;
		}
		this.armingAutoMerge = true;
		try {
			await armAutoMerge(this.owner, this.repo, this.prNumber, skipReview);
		}
		catch (error: any) {
			this.mergePrError = `Could not turn on auto-merge: ${error?.message || 'unknown error'}`;
		}
		finally {
			this.armingAutoMerge  = false;
			this.mergeConfirmOpen = false;
		}
	}

	async cancelAutoMerge(): Promise<void> {
		if (this.cancellingAutoMerge) {
			return;
		}
		this.cancellingAutoMerge = true;
		try {
			await removeAutoMerge(`${this.owner}/${this.repo}`, this.prNumber);
		}
		catch (error: any) {
			this.mergePrError = `Could not turn off auto-merge: ${error?.message || 'unknown error'}`;
		}
		finally {
			this.cancellingAutoMerge = false;
		}
	}

	/** The server merged it while this page was open: re-read it as a merge from here would. */
	@Watch('autoMergeEntry.state')
	onAutoMergeState(state: string | undefined, before: string | undefined) {
		if (state === 'merged' && before && before !== 'merged') {
			void this.refreshAfterMerge();
		}
	}

	async confirmMergePr(bypassRules: boolean): Promise<void> {
		if (this.mergingPr || !this.pr) {
			return;
		}
		this.mergePrError               = '';
		this.mergingPr                  = true;
		this.worktreesToResetAfterMerge = this.worktreesToResetOnMerge;
		this.pendingRestack             = this.upstackLayers.length && this.pr.head?.sha
			? { mergedHeadSha : this.pr.head.sha, baseRef : this.mergeTargetRef, layers : this.upstackLayers }
			: null;
		let mergeResult: AsyncMergeResult;
		try {
			mergeResult = await GitHubClient.mergePullRequestSquash(this.owner, this.repo, this.prNumber, bypassRules, Boolean(this.prStack));
		}
		catch (e: any) {
			console.error('Failed to merge PR:', e);
			this.mergePrError     = typeof e?.message === 'string' && e.message.trim() ? e.message.trim() : 'Merge failed';
			this.mergeConfirmOpen = false;
			this.mergingPr        = false;
			return;
		}
		this.mergeConfirmOpen   = false;
		this.mergePollCancelled = false;
		try {
			if (await this.handleAsyncMergeResult(mergeResult)) {
				return;
			}
			const uuid = mergeResult.status === 'pending' ? mergeResult.details?.uuid : undefined;
			if (uuid) {
				await this.pollAsyncMergeResult(uuid);
			}
			else {
				await this.pollUntilMerged();
			}
		}
		finally {
			this.mergingPr = false;
		}
	}

	/** Apply a definitive result from GitHub's async-merge endpoint. Returns true for a terminal result. */
	private async handleAsyncMergeResult(result: AsyncMergeResult): Promise<boolean> {
		if (result.status === 'merged') {
			await this.completeMerge({
				...this.pr,
				merged    : true,
				merged_at : this.pr?.merged_at || new Date().toISOString(),
				state     : 'closed',
			});
			return true;
		}
		if (result.status === 'failed') {
			this.mergePrError = result.details?.message || 'Merge failed';
			return true;
		}
		if (result.status === 'enqueued') {
			await this.refreshAfterMerge();
			return true;
		}
		return false;
	}

	/** Poll the merge request itself: GitHub recommends this endpoint over waiting for the PR record to change. */
	private async pollAsyncMergeResult(uuid: string): Promise<void> {
		const deadline = Date.now() + 120_000;
		while (Date.now() < deadline && !this.mergePollCancelled) {
			try {
				const result = await GitHubClient.fetchAsyncMergeResult(this.owner, this.repo, this.prNumber, uuid);
				if (this.mergePollCancelled || await this.handleAsyncMergeResult(result)) {
					return;
				}
			}
			catch {
				/* Fall back to the next result check while the merge request is still available. */
			}
			await delay(1000);
		}
		if (!this.mergePollCancelled) {
			await this.refreshAfterMerge();
		}
	}

	private async pollUntilMerged(): Promise<void> {
		const deadline = Date.now() + 120_000;
		while (Date.now() < deadline && !this.mergePollCancelled) {
			try {
				const detail = await GitHubClient.fetchPRDetail(this.owner, this.repo, this.prNumber, true);
				if (this.mergePollCancelled) {
					return;
				}
				if (detail.merged) {
					await this.completeMerge(detail);
					return;
				}
			}
			catch {
				/* Keep polling until deadline */
			}
			await delay(2000);
		}
		if (!this.mergePollCancelled) {
			await this.refreshAfterMerge();
		}
	}

	/** Reset and restack before reloading, so the reloaded view already shows the freed worktree and new bases. */
	private async completeMerge(mergedPr: any): Promise<void> {
		await this.resetWorktreeAfterMerge();
		await this.restackAfterMerge();
		await this.refreshAfterMerge(mergedPr);
	}

	/**
	 * The squash replaced this PR's commits with one new commit, so every PR stacked on it still carries the
	 * originals. Rebase them, then point the ones that sat directly on this PR at the branch it merged into:
	 * GitHub retargets a native stack itself, but a hand-made one only when the merged branch is deleted.
	 */
	private async restackAfterMerge(): Promise<void> {
		const restack       = this.pendingRestack;
		this.pendingRestack = null;
		if (!restack) {
			return;
		}
		const problems: string[] = [];
		let results;
		try {
			results = await restackPullRequests({
				repo          : `${this.owner}/${this.repo}`,
				baseRef       : restack.baseRef,
				mergedNumber  : this.prNumber,
				mergedHeadSha : restack.mergedHeadSha,
				layers        : restack.layers.map(({ number, headRef, headSha, parent }) => ({ number, headRef, headSha, parent })),
			});
		}
		catch (error: any) {
			const numbers     = restack.layers.map(layer => `#${layer.number}`).join(', ');
			this.restackError = `The PRs stacked on this one (${numbers}) were not rebased: ${error?.message || 'unknown error'}`;
			return;
		}

		for (const result of results) {
			const layer = restack.layers.find(item => item.number === result.number);
			if (result.status !== 'rebased') {
				problems.push(`#${result.number} not rebased: ${result.message || result.status}`);
				continue;
			}
			if (result.message) {
				problems.push(`#${result.number}: ${result.message}`);
			}
			if (layer?.parent === -1) {
				try {
					const detail = await GitHubClient.fetchPRDetail(this.owner, this.repo, result.number, true);
					if (detail?.base?.ref !== restack.baseRef) {
						await GitHubClient.updatePullRequest(this.owner, this.repo, result.number, { base : restack.baseRef });
					}
				}
				catch (error: any) {
					problems.push(`#${result.number} was rebased but still targets ${layer.baseRef}: ${error?.message || 'retarget failed'}`);
				}
			}
		}
		if (problems.length) {
			this.restackError = problems.join('\n');
		}
	}

	/** The view re-reads the pull request, from `mergedPr` when there is one; this tab re-reads its own panels. */
	private async refreshAfterMerge(mergedPr?: any): Promise<void> {
		this.$emit('merged', mergedPr);
		await this.refresh(true);
	}

	/**
	 * Merging retires the PR branch — and, for a stacked PR, the branches of the PRs that merged with it — so each
	 * worktree on one goes back to its own branch at the latest origin/dev.
	 */
	private async resetWorktreeAfterMerge(): Promise<void> {
		const failed: string[] = [];
		for (const checkout of this.worktreesToResetAfterMerge) {
			try {
				this.$emit('worktree-changed', await resetWorktreeToNaturalBranch(checkout.path));
			}
			catch (error: any) {
				failed.push(`${checkout.label} (${error.message || 'reset failed'})`);
			}
		}
		this.worktreesToResetAfterMerge = [];
		if (failed.length) {
			this.checkoutError = `Merged, but ${failed.length === 1 ? 'this worktree' : 'these worktrees'} could not be reset: ${failed.join(', ')}`;
		}
	}

	openCloseConfirm(): void {
		if (this.closingPr || !this.pr || this.pr.merged || this.pr.state !== 'open') {
			return;
		}
		this.closeConfirmError = '';
		this.closeConfirmOpen  = true;
	}

	closeCloseConfirm(): void {
		if (this.closingPr) {
			return;
		}
		this.closeConfirmOpen  = false;
		this.closeConfirmError = '';
	}

	async confirmClosePr(): Promise<void> {
		if (this.closingPr || !this.pr) {
			return;
		}
		this.closeConfirmError = '';
		this.closingPr         = true;
		try {
			await GitHubClient.updatePullRequest(this.owner, this.repo, this.prNumber, { state : 'closed' });
			this.closeConfirmOpen = false;
			this.$emit('pr-changed');
		}
		catch (e: any) {
			console.error('Failed to close PR:', e);
			this.closeConfirmError = e.message || 'Failed to close pull request';
		}
		finally {
			this.closingPr = false;
		}
	}

	async checkoutPrBranch(worktreePath?: string): Promise<void> {
		if (!this.pr || this.checkingOutPr) {
			return;
		}
		const target = checkoutTargetForPr(this.pr);
		if (!target) {
			this.checkoutError = 'Reload this pull request so branch details are available.';
			return;
		}
		this.checkingOutPr = true;
		this.checkoutError = '';
		try {
			// The new checkout's path reaches the watcher above, which reads its local status.
			this.$emit('worktree-changed', await checkoutPullRequestBranch(target, worktreePath));
		}
		catch (error: any) {
			this.checkoutError = error.message || 'Checkout failed';
			this.$emit('worktree-changed');
		}
		finally {
			this.checkingOutPr = false;
		}
	}

	openLocalCommitModal(): void {
		this.localCommitMessage     = '';
		this.localCommitError       = '';
		this.localGitError          = '';
		this.commitAndPushRequested = false;
		this.localCommitModalOpen   = true;
	}

	closeLocalCommitModal(): void {
		if (this.committingLocalChanges || this.pushingLocalChanges) {
			return;
		}
		this.localCommitModalOpen   = false;
		this.localCommitError       = '';
		this.commitAndPushRequested = false;
	}

	async confirmLocalCommit(): Promise<void> {
		this.commitAndPushRequested = false;
		await this.commitLocalChanges();
	}

	async confirmLocalCommitAndPush(): Promise<void> {
		this.commitAndPushRequested = true;
		if (await this.commitLocalChanges()) {
			await this.pushLocalChanges();
		}
	}

	private async commitLocalChanges(): Promise<boolean> {
		if (this.committingLocalChanges) {
			return false;
		}
		const target = checkoutTargetForPr(this.pr);
		if (!target) {
			this.localCommitError = 'Reload this pull request so branch details are available.';
			return false;
		}
		const message = this.localCommitMessage.trim();
		if (!message) {
			this.localCommitError = 'Commit message is required.';
			return false;
		}
		this.committingLocalChanges = true;
		this.localCommitError       = '';
		this.localGitError          = '';
		try {
			this.localPrStatus        = await commitLocalPullRequestChanges(target, message, this.defaultBranch);
			this.localCommitModalOpen = false;
			this.$emit('worktree-changed');
			return true;
		}
		catch (error: any) {
			this.localCommitError = error.message || 'Could not commit local changes';
			this.localGitError    = this.localCommitError;
			return false;
		}
		finally {
			this.committingLocalChanges = false;
		}
	}

	async pushLocalChanges(): Promise<void> {
		if (this.pushingLocalChanges) {
			return;
		}
		const target = checkoutTargetForPr(this.pr);
		if (!target) {
			this.localGitError = 'Reload this pull request so branch details are available.';
			return;
		}
		this.pushingLocalChanges = true;
		this.localGitError       = '';
		try {
			this.localPrStatus = await pushLocalPullRequestChanges(target, this.defaultBranch);
			// The push moved the PR head, so the view re-reads the pull request — and this tab with it.
			this.$emit('pr-changed');
		}
		catch (error: any) {
			this.localGitError = error.message || 'Could not push local changes';
		}
		finally {
			this.pushingLocalChanges = false;
		}
	}

	openDefaultBranchMergeConfirm(): void {
		this.defaultBranchMergeError       = '';
		this.localGitError                 = '';
		this.defaultBranchMergeConfirmOpen = true;
	}

	closeDefaultBranchMergeConfirm(): void {
		if (this.mergingDefaultBranch) {
			return;
		}
		this.defaultBranchMergeConfirmOpen = false;
		this.defaultBranchMergeError       = '';
	}

	async confirmMergeDefaultBranch(): Promise<void> {
		if (this.mergingDefaultBranch) {
			return;
		}
		const target        = checkoutTargetForPr(this.pr);
		const defaultBranch = this.defaultBranch;
		if (!target || !defaultBranch) {
			this.defaultBranchMergeError = 'Reload this pull request so branch details are available.';
			return;
		}
		if (!this.checkoutState) {
			await this.mergeDefaultBranchOnGithub(target.headRef, defaultBranch);
			return;
		}
		this.mergingDefaultBranch    = true;
		this.defaultBranchMergeError = '';
		this.localGitError           = '';
		try {
			this.localPrStatus                 = await mergeDefaultBranchIntoPullRequest(target, defaultBranch);
			this.defaultBranchMergeConfirmOpen = false;
			// The merge rewrites the working tree, so the view's local diff and its viewed marks no longer apply.
			this.$emit('worktree-changed');
		}
		catch (error: any) {
			this.defaultBranchMergeError = error.message || `Could not merge origin/${defaultBranch}`;
			this.localGitError           = this.defaultBranchMergeError;
		}
		finally {
			this.mergingDefaultBranch = false;
		}
	}

	/**
	 * The merge commit lands on the pull request's branch straight away, but GitHub can take a moment to move
	 * the pull request's head onto it, and the view re-reads from that head. So the record is re-read until it
	 * has, or until it has been long enough that the next refresh can pick it up instead.
	 */
	private async mergeDefaultBranchOnGithub(headRef: string, defaultBranch: string): Promise<void> {
		this.mergingDefaultBranch    = true;
		this.defaultBranchMergeError = '';
		try {
			const mergeSha = await GitHubClient.mergeBranch(this.owner, this.repo, headRef, defaultBranch);
			for (let attempt = 0; mergeSha && attempt < 5; attempt++) {
				const pr = await GitHubClient.fetchPRDetail(this.owner, this.repo, this.prNumber, true);
				if (pr?.head?.sha === mergeSha) {
					break;
				}
				await delay(1000);
			}
			this.defaultBranchMergeConfirmOpen = false;
			this.$emit('pr-changed');
		}
		catch (error: any) {
			this.defaultBranchMergeError = error.message || `Could not merge origin/${defaultBranch}`;
		}
		finally {
			this.mergingDefaultBranch = false;
		}
	}

}

function delay(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}
</script>

<style>
@import "@/styles/markdown-body.css";

/* One spacing value: outer inset = padding; between sections = gap (each “half” meets in the middle). */
.pr-detail-overview {
	--pr-overview-section-spacing: var(--u-3);
}

.pr-detail-body-grid {
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: var(--pr-overview-section-spacing);
	padding: var(--pr-overview-section-spacing);
	box-sizing: border-box;
}

.pr-detail-overview-stack {
	gap: var(--pr-overview-section-spacing);
}

.pr-local-commit-modal {
	width: min(440px, calc(100vw - 32px));
}

.pr-local-commit-input {
	width: 100%;
	min-height: 96px;
	padding: 8px 10px;
	resize: vertical;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: var(--bg-primary);
	color: var(--text-primary);
	font-family: inherit;
	line-height: 1.45;
}

.pr-local-commit-input:focus {
	outline: none;
	border-color: var(--focus-ring);
	box-shadow: 0 0 0 1px var(--focus-ring);
}

.pr-local-commit-error {
	color: var(--accent-red);
}

.pr-local-commit-actions {
	margin-top: 18px;
}

.pr-detail-action-groups {
	padding: 8px 0;
	border-block: 1px solid var(--border);
}

.pr-detail-action-row {
	min-height: 34px;
}

.pr-detail-action-row + .pr-detail-action-row {
	padding-top: 8px;
	border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}

.pr-detail-action-label {
	width: 92px;
	text-align: left;
	line-height: 1.3;
}

.pr-detail-action-row .pr-overview-action-btn {
	border-radius: var(--radius-sm);
	font-family: inherit;
	transition: all var(--transition);
	border: 1px solid var(--border);
	background: var(--bg-primary);
	color: var(--text-secondary);
}

.pr-detail-action-row .pr-overview-action-btn:hover:not(:disabled) {
	filter: brightness(1.1);
}

.pr-detail-action-row .pr-overview-action-btn:disabled {
	background: var(--bg-primary) !important;
	color: var(--text-tertiary) !important;
	border-color: var(--border) !important;
	opacity: 0.72;
	cursor: default;
}

.pr-overview-action-approve:not(:disabled) {
	border: none !important;
	background: var(--accent-green) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-merge:not(:disabled) {
	border: none !important;
	background: var(--accent-purple) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-automerge:not(:disabled) {
	border: 1px solid var(--accent-purple) !important;
	background: transparent !important;
	color: var(--accent-purple) !important;
}

.pr-overview-action-close:not(:disabled) {
	border: none !important;
	background: var(--accent-red) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-draft:not(:disabled) {
	border: none !important;
	background: var(--accent-orange) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-checkout:not(:disabled) {
	border: none !important;
	background: var(--accent-green) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-commit:not(:disabled) {
	border: none !important;
	background: var(--accent-blue) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-push:not(:disabled) {
	border: none !important;
	background: var(--accent-purple) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-action-merge-default:not(:disabled) {
	border: none !important;
	background: var(--accent-orange) !important;
	color: var(--btn-primary-fg) !important;
}

.pr-overview-behind-label {
	color: var(--text-tertiary);
}

.pr-overview-worktree-select {
	max-width: 260px;
	padding: 5px 28px 5px 10px;
	background: var(--bg-primary);
	color: var(--text-secondary);
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	font-family: inherit;
	cursor: pointer;
	appearance: none;
	background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='%238b949e'%3E%3Cpath d='M4.427 7.427l3.396 3.396a.25.25 0 0 0 .354 0l3.396-3.396A.25.25 0 0 0 11.396 7H4.604a.25.25 0 0 0-.177.427Z'/%3E%3C/svg%3E");
	background-repeat: no-repeat;
	background-position: right 8px center;

	&:hover:not(:disabled) {
		border-color: var(--border-hover);
		color: var(--text-primary);
	}

	&:disabled {
		opacity: 0.65;
		cursor: default;
	}
}

.pr-overview-checkout-error {
	color: var(--accent-red);
}

.pr-detail-checkout-state {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.pr-detail-conflict-alert {
	width: fit-content;
	padding: 6px 10px;
	border: 1px solid color-mix(in srgb, var(--accent-red) 45%, transparent);
	border-radius: var(--radius-sm);
	background: var(--danger-bg-subtle);
	color: var(--accent-red);
}

.pr-detail-conflict-dot {
	width: 8px;
	height: 8px;
	border-radius: 50%;
	background: currentColor;
}

.pr-detail-asana-missing {
	justify-self: start;
	padding: 2px 8px;
	border: 1px solid color-mix(in srgb, var(--accent-orange) 45%, transparent);
	border-radius: var(--radius-sm);
	background: color-mix(in srgb, var(--accent-orange) 12%, transparent);
	color: var(--accent-orange);
}

.pr-detail-asana-missing-dot {
	width: 8px;
	height: 8px;
	border-radius: 50%;
	background: currentColor;
}

.pr-detail-col-comments {
	min-height: 0;
}

/* Side by side, the columns share the viewport's height and scroll on their own instead of the page. */
@media (min-width: 901px) {
	.pr-detail-body-grid {
		grid-template-rows: minmax(0, 1fr);
	}

	.pr-detail-col-main {
		min-height: 0;
		overflow-y: auto;
	}

	/* Checks scroll inside their card, so the scrollbar doesn't push the card in from the edge. */
	.pr-detail-col-checks {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.pr-detail-checks {
		min-height: 0;
		max-height: 100%;
	}

	.pr-detail-checks-list {
		min-height: 0;
		overflow-y: auto;
	}

	/* The description takes whatever height Actions & stats leaves, and scrolls within it. */
	.pr-detail-description {
		flex: 1 0 200px;
		min-height: 200px;
	}

	.pr-detail-overview .pr-detail-description .pr-detail-body-text {
		flex: 1 1 0;
		min-height: 0;
		max-height: none;
	}
}

@media (max-width: 900px) {
	.pr-detail-body-grid {
		grid-template-columns: 1fr;
	}
}

.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-url,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-asana,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-branch,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-checkout,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-author {
	display: grid;
	flex: 1 1 100%;
	grid-template-columns: 108px minmax(0, 1fr);
	align-items: center;
	column-gap: 12px;
	text-align: left;
}

.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-url > .pr-detail-stat-label,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-asana > .pr-detail-stat-label,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-branch > .pr-detail-stat-label,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-checkout > .pr-detail-stat-label,
.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat-author > .pr-detail-stat-label {
	white-space: nowrap;
}

.pr-detail-overview .pr-detail-actions-stats .pr-detail-stat-grid > .pr-detail-stat:not(
	.pr-detail-stat-url, .pr-detail-stat-asana, .pr-detail-stat-branch, .pr-detail-stat-checkout, .pr-detail-stat-author
) {
	flex: 1 1 0;
	min-width: 0;
	text-align: center;
}

.pr-detail-page .card {
	background: var(--bg-secondary);
	border: 1px solid var(--border);
	border-radius: var(--radius-md);
	padding: 16px 20px;

	h2 {
		font-size: 14px;
		font-weight: 600;
		color: var(--text-primary);
		margin-bottom: 12px;
		text-transform: uppercase;
		letter-spacing: 0.5px;
	}
}

/* Styled like the Actions buttons; the header's uppercase and letter-spacing stay on the title. */
.pr-detail-checks-retry {
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: var(--bg-primary);
	color: var(--text-secondary);
	font-family: inherit;
	text-transform: none;
	letter-spacing: normal;
	transition: all var(--transition);

	&:hover:not(:disabled) {
		filter: brightness(1.1);
	}

	&:disabled {
		color: var(--text-tertiary);
		opacity: 0.72;
		cursor: default;
	}
}

html[data-color-scheme="light"] .pr-detail-overview .card > h2 {
	margin: -16px -20px 12px;
	padding: 10px 20px;
	background: #eceef2;
	border-bottom: 1px solid var(--border);
	border-radius: var(--radius-md) var(--radius-md) 0 0;
}

.pr-detail-description .pr-detail-body-text {
	font-family: inherit;
	font-size: 14px;
	color: var(--text-secondary);
	line-height: 1.6;
	max-height: 500px;
	overflow-y: auto;
}

/* A thin pill like macOS's own; the global thumb is wider and too close to the card background to see. */
.pr-detail-description .pr-detail-body-text,
.pr-detail-checks-list {
	&::-webkit-scrollbar {
		width: 8px;
	}

	&::-webkit-scrollbar-thumb {
		border: 1px solid transparent;
		border-radius: 4px;
		background: var(--border) padding-box;

		&:hover {
			background: var(--border-hover) padding-box;
		}
	}
}

.pr-detail-comments-list {
	list-style: none;
}

.pr-detail-comment-block {
	padding: 12px 14px;
	background: var(--bg-primary);
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	font-size: 13px;
}

.pr-detail-comment-resolved {
	border-color: var(--label-green-border);
	box-shadow: 0 0 0 1px var(--label-green-glow);
}

.pr-detail-resolved-title-btn {
	border: none;
	background: none;
	color: var(--text-secondary);
	line-height: 1.45;
	font-family: inherit;
	transition: color var(--transition);

	&:hover {
		color: var(--text-primary);
	}
}

.pr-detail-resolved-chevron {
	color: var(--accent-green);
}

.pr-detail-resolved-title-text {
	word-break: break-word;
}

.pr-detail-comment-issue {
	border-left: 3px solid var(--accent-blue);
}

.pr-detail-review-head {
	margin-bottom: 10px;
	padding-bottom: 8px;
	border-bottom: 1px solid var(--border);
}

.pr-detail-review-head .pr-detail-comment-thread-header {
	margin-bottom: 0;
	padding-bottom: 0;
	border-bottom: none;
}

.pr-detail-compact-btn {
	min-height: 22px;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: var(--bg-tertiary);
	color: var(--text-secondary);
	font-family: inherit;
	line-height: 1.25;
	transition:
		border-color var(--transition),
		background var(--transition),
		color var(--transition);

	&:hover:not(:disabled) {
		border-color: var(--border-hover);
		background: var(--bg-secondary);
		color: var(--text-primary);
	}

	&:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.async-loader {
		width: 28px;
		height: 5px;
		border-radius: 3px;
	}
}

.pr-detail-comment-thread-header {
	padding-bottom: 8px;
	margin-bottom: 10px;
	border-bottom: 1px solid var(--border);
}

.pr-detail-comment-avatar {
	width: 22px;
	height: 22px;
	border-radius: 50%;
}

.pr-detail-comment-author {
	font-weight: 600;
	color: var(--text-primary);
}

.pr-detail-comment-time {
	color: var(--text-tertiary);
	font-size: 12px;
}

.pr-detail-comment-sep {
	color: var(--text-tertiary);
}

.pr-detail-comment-path {
	font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace;
	font-size: 12px;
	color: var(--text-secondary);
	word-break: break-all;
}

.pr-detail-comment-line {
	font-size: 12px;
	color: var(--text-tertiary);
}

.pr-detail-comment-badge {
	font-size: 10px;
	font-weight: 700;
	text-transform: uppercase;
	letter-spacing: 0.4px;
	padding: 2px 6px;
	border-radius: 4px;
	background: var(--bg-tertiary);
	color: var(--text-tertiary);
}

.pr-detail-comment-issue .pr-detail-comment-badge {
	background: var(--chip-blue-bg);
	color: var(--accent-blue);
}

.pr-detail-issue-reply-btn {
	align-self: flex-start;
}

.pr-detail-comment-review .pr-detail-comment-meta .pr-detail-comment-badge {
	background: var(--chip-purple-bg);
	color: var(--accent-purple);
}

.pr-detail-comment-thread-status {
	font-size: 10px;
	font-weight: 700;
	text-transform: uppercase;
	padding: 2px 6px;
	border-radius: 4px;
}

.pr-detail-comment-thread-status.open {
	background: var(--chip-orange-bg);
	color: var(--accent-orange);
}

.pr-detail-comment-thread-status.resolved {
	background: var(--chip-green-bg);
	color: var(--accent-green);
}

.pr-detail-comment-body {
	font-size: 13px;
	color: var(--text-secondary);
	line-height: 1.55;
}

.pr-detail-comment-body :first-child {
	margin-top: 0;
}

.pr-detail-comment-review-reply + .pr-detail-comment-review-reply {
	margin-top: 12px;
	padding-top: 12px;
	border-top: 1px solid var(--border);
}

.pr-detail-check-item {
	background: var(--bg-primary);
	border-radius: var(--radius-sm);
}

.pr-detail-check-icon {
	width: 20px;
	text-align: center;
	font-weight: 700;

	&.check-passed {
		color: var(--accent-green);
	}
	&.check-failed {
		color: var(--accent-red);
	}

	&.check-pending {
		color: var(--accent-orange);
		animation: pulse 1.5s ease-in-out infinite;
	}
}

@keyframes pulse {
	0%,
	100% {
		opacity: 1;
	}
	50% {
		opacity: 0.4;
	}
}

.pr-detail-check-name {
	color: var(--text-primary);

	a {
		color: var(--accent-blue);
		text-decoration: none;

		&:hover {
			text-decoration: underline;
		}
	}
}

.pr-detail-check-conclusion {
	color: var(--text-tertiary);
	font-size: 12px;
	text-transform: capitalize;
}

.pr-detail-annotations {
	margin-top: 6px;
	padding-left: 30px;
}

.pr-detail-test-failures {
	margin-top: 6px;
	padding-left: 30px;
}

.pr-detail-annotation {
	background: var(--danger-row-bg);
	border-left: 2px solid var(--accent-red);
	border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.pr-detail-annotation-location {
	font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace;
	color: var(--accent-blue);
	font-size: 11px;
}

.pr-detail-annotation-title {
	color: var(--text-primary);
	font-weight: 600;
}

.pr-detail-annotation-message {
	color: var(--text-secondary);
	white-space: pre-wrap;
	word-break: break-word;
	line-height: 1.4;
}

.pr-detail-test-failure-stack {
	max-height: 220px;
	overflow: auto;
	color: var(--text-secondary);
	font-size: 11px;
	line-height: 1.4;
	white-space: pre-wrap;
}

.pr-detail-stat-grid > * {
	flex: 1;
}

.pr-detail-stat-add .pr-detail-stat-value {
	color: var(--accent-green);
}
.pr-detail-stat-del .pr-detail-stat-value {
	color: var(--accent-red);
}

.pr-detail-stat-branch-wrap {
	word-break: break-all;
}

.pr-detail-checkout-row {
	max-width: 100%;
}

.pr-detail-checkout-state {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.pr-detail-open-cursor-link {
	color: var(--accent-blue);
	text-decoration: none;
	white-space: nowrap;

	&:hover {
		text-decoration: underline;
	}
}

.pr-detail-stat-url-row,
.pr-detail-stat-asana-row {
	max-width: 100%;
}

.pr-detail-stat-url-link,
.pr-detail-stat-asana-link {
	color: var(--accent-blue);
	text-decoration: none;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;

	&:hover {
		text-decoration: underline;
	}
}

.pr-detail-stat-copy-btn {
	width: 26px;
	height: 26px;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: var(--bg-primary);
	color: var(--text-secondary);
	transition:
		border-color var(--transition),
		background var(--transition),
		color var(--transition);

	&:hover {
		border-color: var(--border-hover);
		background: var(--bg-tertiary);
		color: var(--text-primary);
	}

	&.copied {
		border-color: color-mix(in srgb, var(--accent-green) 55%, var(--border));
		color: var(--accent-green);
	}
}

.pr-detail-label {
	padding: 3px 8px;
	border: 1px solid;
	border-radius: 20px;
}

.pr-detail-label-remove {
	background: none;
	border: none;
	color: inherit;
	padding: 0 0 0 2px;
	opacity: 0.6;
	transition: opacity var(--transition);

	&:hover {
		opacity: 1;
	}
}

.pr-detail-label-dropdown {
	min-width: 240px;
	background: var(--bg-primary);
	border: 1px solid var(--border);
	border-radius: var(--radius-md);
	box-shadow: var(--shadow-lg);
	max-height: 260px;
}

.pr-detail-label-search {
	background: transparent;
	border: none;
	border-bottom: 1px solid var(--border);
	color: var(--text-primary);
	outline: none;

	&::placeholder {
		color: var(--text-tertiary);
	}
}

.pr-detail-label-options {
	max-height: 200px;
}

.pr-detail-label-option {
	transition: background var(--transition);

	&:hover {
		background: var(--bg-tertiary);
	}
}

.pr-detail-label-option-empty {
	cursor: default;

	&:hover {
		background: transparent;
	}
}

.pr-detail-label-swatch {
	width: 14px;
	height: 14px;
	border-radius: 50%;
}

</style>
