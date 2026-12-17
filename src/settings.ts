import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type ArcadiaHubPlugin from "./main";
import { graceExpiryDate } from "./license";
import { MAX_AUTO_REFRESH_MINUTES, MAX_OVERVIEW_REPOS } from "./types";
import { STORE_URL } from "./premium";
import { normalizeRepoInput } from "./github/overview-view";

export class ArcadiaHubSettingTab extends PluginSettingTab {
	plugin: ArcadiaHubPlugin;

	constructor(app: App, plugin: ArcadiaHubPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// --- GitHub Section ---
		new Setting(containerEl).setName('GitHub integration').setHeading();

		new Setting(containerEl)
			.setName("Personal access token")
			.setDesc("GitHub token with repo scope. Stored locally in this vault's plugin settings.")
			.addText((text) => {
				text
					.setPlaceholder("ghp_xxxxxxxxxxxxxxxxxxxx")
					.setValue(this.plugin.settings.githubToken)
					.onChange((value) => {
						this.plugin.settings.githubToken = value.trim();
						void this.plugin.saveSettings();
					});
				text.inputEl.type = "password";
				text.inputEl.setAttribute("autocomplete", "off");
			});

		new Setting(containerEl)
			.setName("Default repository")
			.setDesc("Format: owner/repo (e.g. octocat/hello-world)")
			.addText((text) =>
				text
					.setPlaceholder("Owner/repo")
					.setValue(this.plugin.settings.defaultRepo)
					.onChange((value) => {
						this.plugin.settings.defaultRepo = value.trim();
						void this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Show closed issues")
			.setDesc("Include closed issues in the issues list")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showClosedIssues)
					.onChange((value) => {
						this.plugin.settings.showClosedIssues = value;
						void this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Issues per page")
			.setDesc("Number of issues to load per page (1-100)")
			.addText((text) =>
				text
					.setPlaceholder("25")
					.setValue(String(this.plugin.settings.issuesPerPage))
					.onChange((value) => {
						const num = parseInt(value, 10);
						if (!isNaN(num) && num >= 1 && num <= 100) {
							this.plugin.settings.issuesPerPage = num;
							void this.plugin.saveSettings();
						}
					})
			);

		new Setting(containerEl)
			.setName("Auto-refresh interval")
			.setDesc("Minutes between automatic refreshes. Set to 0 for manual refresh only. Maximum 1440 (one day).")
			.addText((text) =>
				text
					.setPlaceholder("0")
					.setValue(String(this.plugin.settings.autoRefreshMinutes))
					.onChange((value) => {
						const num = parseInt(value, 10);
						if (!isNaN(num) && num >= 0 && num <= MAX_AUTO_REFRESH_MINUTES) {
							this.plugin.settings.autoRefreshMinutes = num;
							void this.plugin.saveSettings();
						}
					})
			);

		// --- Premium Section ---
		new Setting(containerEl).setName("Premium features").setHeading();

		containerEl.createEl("p", {
			text: "Premium adds the Actions view, the multi-repo overview, and issue-to-note sync. These settings take effect once a license is active.",
			cls: "setting-item-description",
		});

		new Setting(containerEl)
			.setName("Overview repositories")
			.setDesc(`Repositories shown in the multi-repo overview, one owner/repo per line (up to ${MAX_OVERVIEW_REPOS}). You can also add and remove them from the Overview tab.`)
			.addTextArea((text) => {
				text
					.setPlaceholder("Owner/repo")
					.setValue(this.plugin.settings.overviewRepos.join("\n"))
					.onChange((value) => {
						const seen = new Set<string>();
						const repos: string[] = [];
						for (const line of value.split(/\r?\n/)) {
							const repo = normalizeRepoInput(line);
							if (!repo || seen.has(repo.toLowerCase())) continue;
							seen.add(repo.toLowerCase());
							repos.push(repo);
						}
						this.plugin.settings.overviewRepos = repos.slice(0, MAX_OVERVIEW_REPOS);
						void this.plugin.saveSettings();
					});
				text.inputEl.rows = 5;
			});

		new Setting(containerEl)
			.setName("Issue notes folder")
			.setDesc("Folder for notes created by \"Import GitHub issue as note\". Leave empty for the vault root.")
			.addText((text) =>
				text
					.setPlaceholder("GitHub issues")
					.setValue(this.plugin.settings.issueNotesFolder)
					.onChange((value) => {
						this.plugin.settings.issueNotesFolder = value.trim();
						void this.plugin.saveSettings();
					})
			);

		// --- License Section ---
		new Setting(containerEl).setName("License").setHeading();

		const licenseStatusEl = containerEl.createEl("p");
		this.renderLicenseStatus(licenseStatusEl);

		new Setting(containerEl)
			.setName("License key")
			.setDesc("Enter your Arcadia Hub Premium license key. Only the key is sent to Lemon Squeezy to check it.")
			.addText((text) =>
				text
					.setPlaceholder("Xxxx-xxxx-xxxx-xxxx")
					.setValue(this.plugin.settings.licenseKey)
					.onChange((value) => {
						const key = value.trim();
						if (key === this.plugin.settings.licenseKey) return;
						this.plugin.settings.licenseKey = key;
						// A status belongs to the key it was checked for
						this.plugin.settings.licenseStatus = null;
						void this.plugin.saveSettings();
						this.renderLicenseStatus(licenseStatusEl);
					})
			)
			.addButton((btn) =>
				btn
					.setButtonText("Validate")
					.setCta()
					.onClick(() => {
						if (!this.plugin.settings.licenseKey.trim()) {
							licenseStatusEl.setText("License status: enter a license key first.");
							return;
						}
						btn.setButtonText("Checking...").setDisabled(true);
						void this.plugin.refreshLicense().then((status) => {
							btn.setButtonText("Validate").setDisabled(false);
							this.renderLicenseStatus(licenseStatusEl);
							if (status?.valid) new Notice("Arcadia Hub Premium activated.");
							void this.plugin.refreshHubView(false);
						});
					})
			);

		new Setting(containerEl)
			.setName("Subscription")
			.setDesc("Premium is a subscription. Buy or manage it at the Arcadia Studio store.")
			.addButton((btn) =>
				btn
					.setButtonText("Open store")
					.onClick(() => {
						window.open(STORE_URL, "_blank");
					})
			);
	}

	private renderLicenseStatus(el: HTMLElement): void {
		const status = this.plugin.settings.licenseStatus;
		const active = this.plugin.isPremium();
		let desc: string;
		if (!this.plugin.settings.licenseKey.trim()) {
			desc = "no license key. The free GitHub module works without one.";
		} else if (!status) {
			desc = "not checked yet. Click validate.";
		} else if (status.valid) {
			desc = `active${status.customerEmail ? ` (${status.customerEmail})` : ""}${status.expiresAt ? `, renews or expires ${new Date(status.expiresAt).toLocaleDateString()}` : ""}`;
		} else if (status.offline && active) {
			const expiry = graceExpiryDate(status);
			desc = `active offline: the license server could not be reached. Premium keeps working until ${expiry ? expiry.toLocaleDateString() : "the license is revalidated"}.`;
		} else if (status.offline) {
			desc = status.lastValidated
				? "the license server has been unreachable for over 14 days. Premium is paused until the license can be revalidated."
				: "could not reach the license server. Check your connection and try again.";
		} else {
			desc = `invalid. ${status.message ?? "The key is invalid or expired."}`;
		}
		el.setText(`License status: ${desc}`);
		el.className = active ? "mod-success" : "mod-warning";
	}
}
