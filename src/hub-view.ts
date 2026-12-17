import { Component, ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import type ArcadiaHubPlugin from "./main";
import { HubTab } from "./types";
import { IssuesView } from "./github/issues-view";
import { PRView } from "./github/pr-view";
import { ReposView } from "./github/repos-view";

export const HUB_VIEW_TYPE = "arcadia-hub-view";

export class HubView extends ItemView {
	plugin: ArcadiaHubPlugin;
	private activeTab: HubTab = "issues";
	private contentArea: HTMLElement | null = null;
	private repoDisplay: HTMLElement | null = null;
	private statusDot: HTMLElement | null = null;
	/** Owns everything the current tab renders (e.g. Markdown children); replaced on every render. */
	private tabComponent: Component | null = null;
	private issuesView: IssuesView | null = null;
	private prView: PRView | null = null;
	private reposView: ReposView | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: ArcadiaHubPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return HUB_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Arcadia Hub";
	}

	getIcon(): string {
		return "git-branch";
	}

	async onOpen(): Promise<void> {
		const container = this.contentEl;
		container.empty();
		container.addClass("arcadia-hub-container");

		// Header
		const header = container.createDiv({ cls: "arcadia-hub-header" });

		const titleRow = header.createDiv({ cls: "arcadia-hub-title-row" });

		titleRow.createEl("h3", { text: "Arcadia Hub", cls: "arcadia-hub-title" });

		// Connection status
		this.statusDot = titleRow.createSpan({
			cls: "arcadia-hub-status-dot",
		});

		// Refresh button
		const refreshBtn = titleRow.createEl("button", {
			cls: "arcadia-hub-refresh-btn clickable-icon",
			attr: { "aria-label": "Refresh" },
		});
		setIcon(refreshBtn, 'refresh-cw');
		refreshBtn.addEventListener("click", () => { void this.refresh(); });

		// Active repo display
		this.repoDisplay = header.createDiv({ cls: "arcadia-hub-active-repo" });
		this.renderHeaderState();

		// Tab bar
		const tabBar = container.createDiv({ cls: "arcadia-hub-tab-bar" });
		const tabs: Array<{ label: string; value: HubTab }> = [
			{ label: "Issues", value: "issues" },
			{ label: "Pull requests", value: "prs" },
			{ label: "Repos", value: "repos" },
		];

		for (const tab of tabs) {
			const tabBtn = tabBar.createEl("button", {
				text: tab.label,
				cls: `arcadia-hub-tab ${this.activeTab === tab.value ? "is-active" : ""}`,
				attr: { "data-tab": tab.value },
			});
			tabBtn.addEventListener("click", () => {
				void this.setTab(tab.value);
			});
		}

		// Content area
		this.contentArea = container.createDiv({ cls: "arcadia-hub-content" });

		await this.renderActiveTab();
	}

	async setTab(tab: HubTab): Promise<void> {
		this.activeTab = tab;
		this.containerEl
			.querySelectorAll<HTMLElement>(".arcadia-hub-tab")
			.forEach((btn) => {
				btn.toggleClass("is-active", btn.dataset.tab === tab);
			});
		await this.renderActiveTab();
	}

	/**
	 * Updates the connection dot and the active repo badge, which change when
	 * the token is edited or a repo is set active.
	 */
	private renderHeaderState(): void {
		if (this.statusDot) {
			const connected = this.plugin.githubAPI.isConfigured();
			this.statusDot.toggleClass("is-connected", connected);
			this.statusDot.toggleClass("is-disconnected", !connected);
			this.statusDot.setAttribute(
				"aria-label",
				connected ? "GitHub connected" : "GitHub not configured"
			);
		}
		if (!this.repoDisplay) return;
		this.repoDisplay.empty();
		const activeRepo = this.plugin.getActiveRepo();
		if (activeRepo) {
			this.repoDisplay.createSpan({
				text: activeRepo,
				cls: "arcadia-hub-repo-badge",
			});
		}
	}

	private async renderActiveTab(): Promise<void> {
		if (!this.contentArea) return;
		this.contentArea.empty();
		this.renderHeaderState();

		// Unload whatever the previous tab rendered before building the new one
		if (this.tabComponent) this.removeChild(this.tabComponent);
		const tabComponent = this.addChild(new Component());
		this.tabComponent = tabComponent;

		switch (this.activeTab) {
			case "issues":
				this.issuesView = new IssuesView(this.plugin, this.contentArea, tabComponent);
				await this.issuesView.render();
				break;
			case "prs":
				this.prView = new PRView(this.plugin, this.contentArea, tabComponent);
				await this.prView.render();
				break;
			case "repos":
				this.reposView = new ReposView(this.plugin, this.contentArea, tabComponent);
				await this.reposView.render();
				break;
		}
	}

	async refresh(clearCache = true): Promise<void> {
		if (clearCache) this.plugin.githubAPI.clearCache();
		await this.renderActiveTab();
	}

	async onClose(): Promise<void> {
		// Child components (including tabComponent) are unloaded with the view
		this.issuesView = null;
		this.prView = null;
		this.reposView = null;
		this.contentArea = null;
		this.repoDisplay = null;
		this.statusDot = null;
		this.tabComponent = null;
		await Promise.resolve();
	}
}
