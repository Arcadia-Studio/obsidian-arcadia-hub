import { Notice, Plugin, WorkspaceLeaf, MarkdownView, TFile } from "obsidian";
import { ArcadiaHubSettings, DEFAULT_SETTINGS, HubTab, MAX_AUTO_REFRESH_MINUTES } from "./types";
import { ArcadiaHubSettingTab } from "./settings";
import { GitHubAPI } from "./github/github-api";
import { HubView, HUB_VIEW_TYPE } from "./hub-view";
import { CreateIssueModal } from "./github/create-issue-modal";
import {
	validateLicense,
	isCacheValid,
	isPremiumActive,
	graceExpiryDate,
	LicenseStatus,
	LICENSE_RECHECK_INTERVAL,
} from "./license";
import { PremiumModal } from "./premium-modal";
import { PREMIUM_FEATURES } from "./premium";
import { IssueNoteSync, ImportIssueModal } from "./issue-notes";

export default class ArcadiaHubPlugin extends Plugin {
	settings: ArcadiaHubSettings = DEFAULT_SETTINGS;
	githubAPI: GitHubAPI = new GitHubAPI("");
	issueNotes: IssueNoteSync = new IssueNoteSync(this);
	/** Repo picked in the Repos tab this session; empty means "use the default repo". */
	private activeRepo = "";
	private refreshInterval: number | null = null;
	private configuredRefreshMinutes = -1;
	private offlineNoticeShown = false;
	private licenseCheck: Promise<LicenseStatus | null> | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();

		// Initialize GitHub API
		this.githubAPI = new GitHubAPI(this.settings.githubToken);

		// Register the hub sidebar view
		this.registerView(HUB_VIEW_TYPE, (leaf) => new HubView(leaf, this));

		// Add settings tab
		this.addSettingTab(new ArcadiaHubSettingTab(this.app, this));

		// Add ribbon icon
		this.addRibbonIcon("git-branch", "Open Arcadia Hub", () => {
			void this.activateView();
		});

		// --- Free commands ---
		this.addCommand({
			id: "open-hub",
			name: "Open hub",
			callback: () => { void this.activateView(); },
		});

		this.addCommand({
			id: "view-github-issues",
			name: "View GitHub issues",
			callback: () => { void this.activateView("issues"); },
		});

		this.addCommand({
			id: "view-pull-requests",
			name: "View pull requests",
			callback: () => { void this.activateView("prs"); },
		});

		this.addCommand({
			id: "create-issue-from-note",
			name: "Create issue from note",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view) return false;
				if (checking) return true;

				const file = view.file;
				const title = file?.basename || "";
				const editor = view.editor;
				const body = editor.getSelection() || editor.getValue();
				this.openCreateIssueModal(title, body);
				return true;
			},
		});

		// --- Premium commands (free users see the upgrade modal) ---
		this.addCommand({
			id: "view-actions-runs",
			name: "View GitHub Actions runs",
			callback: () => { void this.activateView("actions"); },
		});

		this.addCommand({
			id: "open-repo-overview",
			name: "Open multi-repo overview",
			callback: () => { void this.activateView("overview"); },
		});

		this.addCommand({
			id: "import-issue-as-note",
			name: "Import GitHub issue as note",
			callback: () => {
				if (!this.requirePremium(PREMIUM_FEATURES.issueNotes)) return;
				new ImportIssueModal(this.app, this).open();
			},
		});

		this.addCommand({
			id: "refresh-issue-note",
			name: "Refresh GitHub issue note",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !this.issueNotes.getIssueRef(file)) return false;
				if (checking) return true;
				if (!this.requirePremium(PREMIUM_FEATURES.issueNotes)) return true;
				void this.issueNotes.refreshFile(file, true);
				return true;
			},
		});

		this.addCommand({
			id: "refresh-all-issue-notes",
			name: "Refresh all GitHub issue notes",
			callback: () => {
				if (!this.requirePremium(PREMIUM_FEATURES.issueNotes)) return;
				void this.issueNotes.refreshAll();
			},
		});

		// Setup auto-refresh
		this.setupAutoRefresh();

		// Revalidate the license once the workspace is ready, then check hourly
		// whether the cached result has gone stale while Obsidian stays open
		this.app.workspace.onLayoutReady(() => {
			void this.refreshLicenseIfStale();
		});
		this.registerInterval(
			window.setInterval(() => { void this.refreshLicenseIfStale(); }, LICENSE_RECHECK_INTERVAL)
		);
	}

	async loadSettings(): Promise<void> {
		const stored = (await this.loadData()) as (Partial<ArcadiaHubSettings> & { isPro?: unknown }) | null;
		const settings = Object.assign({}, DEFAULT_SETTINGS, stored) as ArcadiaHubSettings & { isPro?: unknown };

		// 1.0.x stored a separate isPro flag; premium is now derived from the license status
		delete settings.isPro;

		// A status saved before 1.1.0 has no lastValidated and was never checked
		// against the product id: keep its grace window but recheck right away
		const status = settings.licenseStatus;
		if (status && status.valid && status.lastValidated === undefined) {
			settings.licenseStatus = { ...status, lastValidated: status.lastChecked, lastChecked: 0 };
		}

		if (!Array.isArray(settings.overviewRepos)) settings.overviewRepos = [];
		settings.overviewRepos = settings.overviewRepos.filter(
			(r): r is string => typeof r === "string" && r.trim().length > 0
		);
		if (typeof settings.issueNotesFolder !== "string") {
			settings.issueNotesFolder = DEFAULT_SETTINGS.issueNotesFolder;
		}

		this.settings = settings;
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);

		// Update GitHub API token if changed
		this.githubAPI.setToken(this.settings.githubToken);

		// Reconfigure auto-refresh only when the interval actually changed
		if (this.settings.autoRefreshMinutes !== this.configuredRefreshMinutes) {
			this.setupAutoRefresh();
		}
	}

	/** True when a valid license (or one within the offline grace period) is stored. */
	isPremium(): boolean {
		return isPremiumActive(this.settings);
	}

	/**
	 * Returns true when premium features are available. Otherwise shows
	 * the upgrade modal naming the feature and returns false.
	 */
	requirePremium(featureName: string, onUnlock?: () => void): boolean {
		if (this.isPremium()) return true;
		new PremiumModal(this.app, this, featureName, onUnlock).open();
		return false;
	}

	getActiveRepo(): string {
		return this.activeRepo || this.settings.defaultRepo;
	}

	setActiveRepo(repo: string): void {
		this.activeRepo = repo;
		// Cached data is still valid; only the repo changed
		void this.refreshHubView(false);
	}

	openCreateIssueModal(title = "", body = ""): void {
		new CreateIssueModal(this.app, this, title, body).open();
	}

	async refreshHubView(clearCache = true): Promise<void> {
		const leaves = this.app.workspace.getLeavesOfType(HUB_VIEW_TYPE);
		for (const leaf of leaves) {
			if (leaf.view instanceof HubView) {
				await leaf.view.refresh(clearCache);
			}
		}
	}

	async activateView(tab?: HubTab): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(HUB_VIEW_TYPE);
		let leaf: WorkspaceLeaf;

		if (existing.length > 0) {
			leaf = existing[0];
		} else {
			const rightLeaf = this.app.workspace.getRightLeaf(false);
			if (!rightLeaf) return;
			leaf = rightLeaf;
			await leaf.setViewState({
				type: HUB_VIEW_TYPE,
				active: true,
			});
		}

		await this.app.workspace.revealLeaf(leaf);

		if (tab && leaf.view instanceof HubView) {
			await leaf.view.setTab(tab, true);
		}
	}

	/** Opens a note in a new tab. */
	async openFile(file: TFile): Promise<void> {
		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.openFile(file);
	}

	/** Revalidates the stored license key only when the cached status is stale. */
	private async refreshLicenseIfStale(): Promise<void> {
		if (!this.settings.licenseKey.trim()) return;
		const status = this.settings.licenseStatus;
		if (status && isCacheValid(status)) return;
		await this.refreshLicense();
	}

	/**
	 * Validates the stored license key now. A network failure keeps the last
	 * successful validation and applies the 14-day offline grace period; it
	 * never deactivates a previously valid license outright.
	 */
	refreshLicense(): Promise<LicenseStatus | null> {
		// Collapse concurrent checks (startup, hourly timer, settings button)
		if (!this.licenseCheck) {
			this.licenseCheck = this.doRefreshLicense().finally(() => {
				this.licenseCheck = null;
			});
		}
		return this.licenseCheck;
	}

	private async doRefreshLicense(): Promise<LicenseStatus | null> {
		const key = this.settings.licenseKey.trim();
		if (!key) {
			if (this.settings.licenseStatus) {
				this.settings.licenseStatus = null;
				await this.saveData(this.settings);
			}
			return null;
		}

		const wasPremium = this.isPremium();
		const previous = this.settings.licenseStatus;
		const status = await validateLicense(key);

		// The key may have been edited while the request was in flight
		if (this.settings.licenseKey.trim() !== key) return this.settings.licenseStatus;

		if (status.offline && previous) {
			// Carry over details from the last successful validation so the
			// grace period and settings display keep working offline
			status.lastValidated = previous.lastValidated ?? (previous.valid ? previous.lastChecked : undefined);
			status.customerEmail = previous.customerEmail;
			status.expiresAt = previous.expiresAt;
			status.instanceId = previous.instanceId;
		}

		this.settings.licenseStatus = status;
		await this.saveData(this.settings);

		if (status.offline) {
			if (!this.offlineNoticeShown && status.lastValidated) {
				this.offlineNoticeShown = true;
				const expiry = graceExpiryDate(status);
				if (this.isPremium() && expiry) {
					new Notice(`Arcadia Hub: license server unreachable. Premium features stay active until ${expiry.toLocaleDateString()}.`);
				} else {
					new Notice("Arcadia Hub: the license server has been unreachable for over 14 days. Premium features are paused until the license can be revalidated.");
				}
			}
		} else {
			this.offlineNoticeShown = false;
			if (wasPremium && !status.valid) {
				new Notice(`Arcadia Hub: your license is no longer valid (${status.message ?? "invalid or expired"}). Premium features are disabled.`);
			}
		}

		if (wasPremium !== this.isPremium()) void this.refreshHubView(false);
		return status;
	}

	private setupAutoRefresh(): void {
		if (this.refreshInterval !== null) {
			window.clearInterval(this.refreshInterval);
			this.refreshInterval = null;
		}

		// Clamp to a day: setInterval treats delays above ~24.8 days as 0,
		// which would refresh (and call GitHub) continuously.
		const minutes = Math.min(this.settings.autoRefreshMinutes, MAX_AUTO_REFRESH_MINUTES);
		this.configuredRefreshMinutes = this.settings.autoRefreshMinutes;
		if (minutes > 0) {
			this.refreshInterval = window.setInterval(
				() => { void this.refreshHubView(); },
				minutes * 60 * 1000
			);
			this.registerInterval(this.refreshInterval);
		}
	}
}
