import { App, Modal, Notice, Setting } from 'obsidian';
import type { LicenseStatus } from './license';
import { STORE_URL } from './premium';

interface PremiumPlugin {
	settings: {
		licenseKey: string;
		licenseStatus: LicenseStatus | null;
	};
	saveSettings(): Promise<void>;
	refreshLicense(): Promise<LicenseStatus | null>;
	isPremium(): boolean;
}

const FEATURE_SUMMARY = 'Premium adds the Actions view, the multi-repo overview, and issue-to-note sync. It is a subscription; the free GitHub module stays free.';

export class PremiumModal extends Modal {
	private plugin: PremiumPlugin;
	private featureName: string;
	private textInputEl: HTMLInputElement | null = null;
	private onUnlock?: () => void;

	constructor(app: App, plugin: PremiumPlugin, featureName: string, onUnlock?: () => void) {
		super(app);
		this.plugin = plugin;
		this.featureName = featureName;
		this.onUnlock = onUnlock;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('arcadia-hub-premium-modal');
		new Setting(contentEl).setName('Premium feature').setHeading();
		contentEl.createEl('p', {
			text: `${this.featureName} is part of Arcadia Hub Premium.`,
		});
		contentEl.createEl('p', {
			text: FEATURE_SUMMARY,
			cls: 'setting-item-description',
		});
		contentEl.createEl('p', {
			text: 'Subscribe to unlock it, or enter your existing license key below.',
			cls: 'setting-item-description',
		});

		let licenseKey = this.plugin.settings.licenseKey;

		new Setting(contentEl)
			.setName('License key')
			.setDesc('Enter your license key')
			.addText(text => {
				this.textInputEl = text.inputEl;
				text
					.setPlaceholder('Xxxx-xxxx-xxxx-xxxx')
					.setValue(licenseKey)
					.onChange((value) => {
						licenseKey = value.trim();
					});
			});

		const feedbackEl = contentEl.createEl('p', {
			cls: 'setting-item-description',
		});

		new Setting(contentEl)
			.addButton(btn => btn
				.setButtonText('Subscribe')
				.setCta()
				.onClick(() => {
					window.open(STORE_URL, '_blank');
				})
			)
			.addButton(btn => btn
				.setButtonText('Activate')
				.onClick(() => {
					if (!licenseKey) {
						feedbackEl.setText('Enter a license key first.');
						this.textInputEl?.focus();
						return;
					}
					btn.setButtonText('Checking...').setDisabled(true);
					void this.activate(licenseKey, feedbackEl).finally(() => {
						btn.setButtonText('Activate').setDisabled(false);
					});
				})
			);
	}

	private async activate(licenseKey: string, feedbackEl: HTMLElement): Promise<void> {
		if (licenseKey !== this.plugin.settings.licenseKey) {
			// A status belongs to the key it was checked for
			this.plugin.settings.licenseKey = licenseKey;
			this.plugin.settings.licenseStatus = null;
			await this.plugin.saveSettings();
		}
		const status = await this.plugin.refreshLicense();
		if (status?.offline) {
			feedbackEl.setText('Could not reach the license server. Check your connection and try again.');
			return;
		}
		if (status?.valid && this.plugin.isPremium()) {
			new Notice('Arcadia Hub Premium activated.');
			this.close();
			this.onUnlock?.();
			return;
		}
		feedbackEl.setText(status?.message ?? 'License key is invalid or expired. Check your key and try again.');
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
