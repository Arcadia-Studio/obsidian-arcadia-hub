import { MarkdownRenderer, Component } from "obsidian";
import type ArcadiaHubPlugin from "../main";
import { GitHubIssue } from "../types";
import { applyLabelColor, formatRelativeDate } from "../utils";
import { PREMIUM_FEATURES } from "../premium";

export class IssuesView {
	private plugin: ArcadiaHubPlugin;
	private containerEl: HTMLElement;
	private component: Component;
	/** Parent for rendered issue bodies; replaced each time the list is redrawn. */
	private markdownComponent: Component | null = null;
	/** Incremented per load so a slow, superseded response is discarded. */
	private loadToken = 0;
	private issues: GitHubIssue[] = [];
	private expandedIssue: number | null = null;
	private showClosed: boolean;
	private labelFilter = "";
	private currentPage = 1;

	constructor(plugin: ArcadiaHubPlugin, containerEl: HTMLElement, component: Component) {
		this.plugin = plugin;
		this.containerEl = containerEl;
		this.component = component;
		this.showClosed = plugin.settings.showClosedIssues;
	}

	async render(): Promise<void> {
		this.containerEl.empty();

		const repo = this.plugin.getActiveRepo();
		if (!repo) {
			this.containerEl.createEl("p", {
				text: "No repository configured. Set a default repo in settings.",
				cls: "arcadia-hub-empty-state",
			});
			return;
		}

		// Filter bar
		const filterBar = this.containerEl.createDiv({ cls: "arcadia-hub-filter-bar" });

		const stateToggle = filterBar.createDiv({ cls: "arcadia-hub-state-toggle" });
		const openBtn = stateToggle.createEl("button", {
			text: "Open",
			cls: `arcadia-hub-toggle-btn ${!this.showClosed ? "is-active" : ""}`,
		});
		const closedBtn = stateToggle.createEl("button", {
			text: "Closed",
			cls: `arcadia-hub-toggle-btn ${this.showClosed ? "is-active" : ""}`,
		});

		openBtn.addEventListener("click", () => {
			this.showClosed = false;
			this.currentPage = 1;
			void this.loadAndRender();
		});
		closedBtn.addEventListener("click", () => {
			this.showClosed = true;
			this.currentPage = 1;
			void this.loadAndRender();
		});

		const labelInput = filterBar.createEl("input", {
			type: "text",
			placeholder: "Filter by label...",
			cls: "arcadia-hub-label-filter",
		});
		labelInput.value = this.labelFilter;
		labelInput.addEventListener("input", () => {
			this.labelFilter = labelInput.value.toLowerCase();
			this.renderIssueList();
		});

		const newIssueBtn = filterBar.createEl("button", {
			text: "+ new issue",
			cls: "arcadia-hub-btn arcadia-hub-btn-primary",
		});
		newIssueBtn.addEventListener("click", () => {
			this.plugin.openCreateIssueModal();
		});

		// Issues list container
		this.containerEl.createDiv({ cls: "arcadia-hub-issue-list" });

		await this.loadAndRender();
	}

	private async loadAndRender(): Promise<void> {
		const listEl = this.containerEl.querySelector(".arcadia-hub-issue-list");
		if (!listEl) return;

		const repo = this.plugin.getActiveRepo();
		if (!repo) return;

		const token = ++this.loadToken;
		listEl.empty();
		listEl.createDiv({ cls: "arcadia-hub-loading", text: "Loading issues..." });

		try {
			const state = this.showClosed ? "closed" : "open";
			const issues = await this.plugin.githubAPI.getIssues(
				repo,
				state,
				this.currentPage,
				this.plugin.settings.issuesPerPage
			);
			// Ignore the result if a newer load started or the tab was switched
			if (token !== this.loadToken || !listEl.isConnected) return;
			this.issues = issues;
			this.renderIssueList();
		} catch (err) {
			if (token !== this.loadToken || !listEl.isConnected) return;
			listEl.empty();
			listEl.createEl("p", {
				text: `Error: ${(err as Error).message}`,
				cls: "arcadia-hub-error",
			});
		}

		// Update toggle button active states
		const toggleBtns = this.containerEl.querySelectorAll(".arcadia-hub-toggle-btn");
		toggleBtns.forEach((btn) => btn.removeClass("is-active"));
		if (!this.showClosed) {
			toggleBtns[0]?.addClass("is-active");
		} else {
			toggleBtns[1]?.addClass("is-active");
		}
	}

	private renderIssueList(): void {
		const listEl = this.containerEl.querySelector(".arcadia-hub-issue-list");
		if (!listEl) return;
		listEl.empty();
		const repo = this.plugin.getActiveRepo();

		if (this.markdownComponent) this.component.removeChild(this.markdownComponent);
		const markdownComponent = this.component.addChild(new Component());
		this.markdownComponent = markdownComponent;

		let filtered = this.issues;
		if (this.labelFilter) {
			filtered = filtered.filter((issue) =>
				issue.labels.some((l) =>
					l.name.toLowerCase().includes(this.labelFilter)
				)
			);
		}

		if (filtered.length === 0) {
			let message: string;
			if (this.labelFilter) {
				message = "No issues match the label filter.";
			} else {
				message = this.showClosed ? "No closed issues found." : "No open issues found.";
			}
			listEl.createEl("p", {
				text: message,
				cls: "arcadia-hub-empty-state",
			});
		}

		for (const issue of filtered) {
			const item = listEl.createDiv({ cls: "arcadia-hub-issue-item" });

			const header = item.createDiv({ cls: "arcadia-hub-issue-header" });

			header.createSpan({
				text: `#${issue.number}`,
				cls: "arcadia-hub-issue-number",
			});

			header.createSpan({
				text: issue.title,
				cls: "arcadia-hub-issue-title",
			});

			// Make header clickable to expand
			header.addEventListener("click", () => {
				if (this.expandedIssue === issue.number) {
					this.expandedIssue = null;
				} else {
					this.expandedIssue = issue.number;
				}
				this.renderIssueList();
			});

			const meta = item.createDiv({ cls: "arcadia-hub-issue-meta" });

			// Labels
			for (const label of issue.labels) {
				const badge = meta.createSpan({
					text: label.name,
					cls: "arcadia-hub-label",
				});
				applyLabelColor(badge, label.color);
			}

			if (issue.assignee) {
				meta.createSpan({
					text: `@${issue.assignee}`,
					cls: "arcadia-hub-assignee",
				});
			}

			meta.createSpan({
				text: `${issue.commentsCount} comments`,
				cls: "arcadia-hub-comments",
			});

			meta.createSpan({
				text: formatRelativeDate(issue.updatedAt),
				cls: "arcadia-hub-date",
			});

			// Expanded body
			if (this.expandedIssue === issue.number) {
				const body = item.createDiv({ cls: "arcadia-hub-issue-body" });
				if (issue.body) {
					MarkdownRenderer.render(
						this.plugin.app,
						issue.body,
						body,
						"",
						markdownComponent
					).catch(() => {
						// Fall back to plain text if the body cannot be rendered
						body.empty();
						body.setText(issue.body);
					});
				} else {
					body.createEl("em", { text: "No description provided." });
				}

				const actions = item.createDiv({ cls: "arcadia-hub-issue-actions" });
				const openLink = actions.createEl("a", {
					text: "Open in GitHub",
					cls: "arcadia-hub-link",
					href: issue.url,
				});
				openLink.addEventListener("click", (e) => {
					e.preventDefault();
					window.open(issue.url, "_blank");
				});

				// Premium: issue-to-note sync
				const saveBtn = actions.createEl("button", {
					text: this.plugin.isPremium() ? "Save as note" : "Save as note (premium)",
					cls: "arcadia-hub-btn arcadia-hub-btn-small",
				});
				saveBtn.addEventListener("click", () => {
					const save = (): void => {
						saveBtn.disabled = true;
						void this.plugin.issueNotes
							.importIssue({ repo, number: issue.number })
							.then(async (file) => {
								if (file) await this.plugin.openFile(file);
							})
							.finally(() => { saveBtn.disabled = false; });
					};
					if (this.plugin.requirePremium(PREMIUM_FEATURES.issueNotes, save)) save();
				});
			}
		}

		// Pagination: a full page suggests more results; always allow going back
		const mayHaveMore = this.issues.length >= this.plugin.settings.issuesPerPage;
		if (this.currentPage > 1 || mayHaveMore) {
			const pagination = listEl.createDiv({ cls: "arcadia-hub-pagination" });
			if (this.currentPage > 1) {
				const prev = pagination.createEl("button", {
					text: "Previous",
					cls: "arcadia-hub-btn",
				});
				prev.addEventListener("click", () => {
					this.currentPage--;
					void this.loadAndRender();
				});
			}
			if (mayHaveMore) {
				const next = pagination.createEl("button", {
					text: "Next",
					cls: "arcadia-hub-btn",
				});
				next.addEventListener("click", () => {
					this.currentPage++;
					void this.loadAndRender();
				});
			}
		}
	}
}
