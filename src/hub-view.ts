import { Component, ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import type ArcadiaHubPlugin from "./main";
import { HubTab } from "./types";
import { IssuesView } from "./github/issues-view";
import { PRView } from "./github/pr-view";
import { ReposView } from "./github/repos-view";
import { ActionsView } from "./github/actions-view";
import { OverviewView } from "./github/overview-view";
import { PremiumModal } from "./premium-modal";
import { PREMIUM_FEATURES } from "./premium";

export const HUB_VIEW_TYPE = "arcadia-hub-view";

interface TabDef {
	label: string;
	value: HubTab;
	/** Premium feature name, or undefined for free tabs. */
	premium?: string;
	/** One-line description shown on the locked panel. */
	pitch?: string;
}

const TABS: TabDef[] = [
	{ label: "Issues", value: "issues" },
	{ label: "PRs", value: "prs" },
	{ label: "Repos", value: "repos" },
	{
		label: "Actions",
		value: "actions",
		premium: PREMIUM_FEATURES.actions,
		pitch: "See recent GitHub Actions workflow runs for the active repository, with status, branch, trigger, and a link to each run. Filter by failed or running runs and by branch.",
	},
	{
		label: "Overview",
		value: "overview",
		premium: PREMIUM_FEATURES.overview,
		pitch: "Watch up to 20 repositories at once: open issues, open pull requests, last push, and the most recently updated issue or pull request for each.",
	},
];

export class HubView extends ItemView {
	plugin: ArcadiaHubPlugin;
	private activeTab: HubTab = "issues";
	private contentArea: HTMLElement | null = null;
	private tabBar: HTMLElement | null = null;
	private repoDisplay: HTMLElement | null = null;
	private statusDot: HTMLElement | null = null;
	/** Owns everything the current tab renders (e.g. Markdown children); replaced on every render. */
	private tabComponent: Component | null = null;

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
		this.tabBar = container.createDiv({ cls: "arcadia-hub-tab-bar" });

		// Content area
		this.contentArea = container.createDiv({ cls: "arcadia-hub-content" });

		await this.renderActiveTab();
	}

	/**
	 * Switches tabs. When a free user opens a premium tab themselves, the
	 * upgrade modal names the feature; background re-renders never pop it up.
	 */
	async setTab(tab: HubTab, userInitiated = false): Promise<void> {
		this.activeTab = tab;
		const def = TABS.find((t) => t.value === tab);
		if (userInitiated && def?.premium && !this.plugin.isPremium()) {
			new PremiumModal(this.app, this.plugin, def.premium, () => {
				void this.renderActiveTab();
			}).open();
		}
		await this.renderActiveTab();
	}

	private renderTabBar(): void {
		const tabBar = this.tabBar;
		if (!tabBar) return;
		tabBar.empty();
		const premium = this.plugin.isPremium();
		for (const tab of TABS) {
			const tabBtn = tabBar.createEl("button", {
				cls: `arcadia-hub-tab ${this.activeTab === tab.value ? "is-active" : ""}`,
				attr: { "data-tab": tab.value },
			});
			tabBtn.createSpan({ text: tab.label });
			if (tab.premium && !premium) {
				const lock = tabBtn.createSpan({ cls: "arcadia-hub-tab-lock" });
				setIcon(lock, "lock");
				tabBtn.setAttribute("aria-label", `${tab.premium} (Premium)`);
			}
			tabBtn.addEventListener("click", () => {
				void this.setTab(tab.value, true);
			});
		}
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

	private renderLocked(def: TabDef): void {
		const area = this.contentArea;
		if (!area || !def.premium) return;
		const panel = area.createDiv({ cls: "arcadia-hub-locked" });
		const icon = panel.createDiv({ cls: "arcadia-hub-locked-icon" });
		setIcon(icon, "lock");
		panel.createEl("p", { text: `${def.premium} is a premium feature.`, cls: "arcadia-hub-locked-title" });
		if (def.pitch) panel.createEl("p", { text: def.pitch, cls: "arcadia-hub-muted" });
		const btn = panel.createEl("button", { text: "Unlock premium", cls: "arcadia-hub-btn arcadia-hub-btn-primary" });
		btn.addEventListener("click", () => {
			const premiumName = def.premium ?? "";
			new PremiumModal(this.app, this.plugin, premiumName, () => {
				void this.renderActiveTab();
			}).open();
		});
	}

	private async renderActiveTab(): Promise<void> {
		if (!this.contentArea) return;
		this.contentArea.empty();
		this.renderHeaderState();
		this.renderTabBar();

		// Unload whatever the previous tab rendered before building the new one
		if (this.tabComponent) this.removeChild(this.tabComponent);
		const tabComponent = this.addChild(new Component());
		this.tabComponent = tabComponent;

		const def = TABS.find((t) => t.value === this.activeTab);
		if (def?.premium && !this.plugin.isPremium()) {
			this.renderLocked(def);
			return;
		}

		switch (this.activeTab) {
			case "issues":
				await new IssuesView(this.plugin, this.contentArea, tabComponent).render();
				break;
			case "prs":
				await new PRView(this.plugin, this.contentArea, tabComponent).render();
				break;
			case "repos":
				await new ReposView(this.plugin, this.contentArea, tabComponent).render();
				break;
			case "actions":
				await new ActionsView(this.plugin, this.contentArea, tabComponent).render();
				break;
			case "overview":
				await new OverviewView(this.plugin, this.contentArea, tabComponent, (repo) => {
					this.activeTab = "issues";
					this.plugin.setActiveRepo(repo);
				}).render();
				break;
		}
	}

	async refresh(clearCache = true): Promise<void> {
		if (clearCache) this.plugin.githubAPI.clearCache();
		await this.renderActiveTab();
	}

	async onClose(): Promise<void> {
		// Child components (including tabComponent) are unloaded with the view
		this.contentArea = null;
		this.tabBar = null;
		this.repoDisplay = null;
		this.statusDot = null;
		this.tabComponent = null;
		await Promise.resolve();
	}
}
