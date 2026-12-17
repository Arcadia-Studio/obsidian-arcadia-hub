// Lemon Squeezy license validation for Arcadia Hub
// Validates license keys against the Lemon Squeezy public licensing API.
// Only the license key is sent; no vault content or GitHub data.

import { requestUrl } from 'obsidian';

/** Lemon Squeezy product id of Arcadia Hub. Keys for other products are rejected. */
export const HUB_PRODUCT_ID = 941740;

export const LICENSE_VALIDATE_URL = 'https://api.lemonsqueezy.com/v1/licenses/validate';

/** Revalidate a cached license at most once per day. */
export const LICENSE_CACHE_DURATION = 24 * 60 * 60 * 1000;

/** Keep premium features active for up to 14 days when the license server is unreachable. */
export const OFFLINE_GRACE_PERIOD = 14 * 24 * 60 * 60 * 1000;

/** How often the plugin checks whether the cached status is stale while Obsidian stays open. */
export const LICENSE_RECHECK_INTERVAL = 60 * 60 * 1000;

export const WRONG_PRODUCT_MESSAGE = 'This key is for a different product.';

export interface LicenseStatus {
	valid: boolean;
	/** True when the last check failed because the license server was unreachable. */
	offline?: boolean;
	/** Short human-readable detail for the last check (shown in settings). */
	message?: string;
	instanceId?: string;
	customerEmail?: string;
	expiresAt?: string;
	/** Timestamp of the last check attempt (successful or not). */
	lastChecked: number;
	/** Timestamp of the last successful validation. Used for the offline grace period. */
	lastValidated?: number;
}

/** Minimal shape of the Lemon Squeezy POST /v1/licenses/validate response. */
interface LemonSqueezyValidateResponse {
	valid?: boolean;
	error?: string | null;
	license_key?: { expires_at?: string | null } | null;
	instance?: { id?: string } | null;
	meta?: { customer_email?: string; product_id?: number | string | null } | null;
}

function offlineStatus(message: string): LicenseStatus {
	return { valid: false, offline: true, message, lastChecked: Date.now() };
}

/**
 * True when the response names no product, or names Arcadia Hub.
 * Lemon Squeezy sends product_id as a number; a numeric string is accepted too.
 */
export function isHubProduct(productId: unknown): boolean {
	if (productId === undefined || productId === null || productId === '') return true;
	return Number(productId) === HUB_PRODUCT_ID;
}

/**
 * Validates a license key against the Lemon Squeezy public API.
 * Network failures, server errors, rate limits and replies without a verdict
 * are reported as `offline: true` so callers apply the grace period instead
 * of revoking a paid license.
 */
export async function validateLicense(licenseKey: string): Promise<LicenseStatus> {
	let response;
	try {
		response = await requestUrl({
			url: LICENSE_VALIDATE_URL,
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'Accept': 'application/json',
			},
			body: JSON.stringify({ license_key: licenseKey }),
			throw: false,
		});
	} catch {
		// The request never reached the server (no connection, DNS failure, etc.)
		return offlineStatus('Could not reach the license server.');
	}

	let data: LemonSqueezyValidateResponse | null = null;
	try {
		data = (response.json as LemonSqueezyValidateResponse | null) ?? null;
	} catch {
		// Non-JSON body (gateway or proxy error page); treated as transient below
	}

	// Server errors, rate limits, and bodies without a boolean verdict (captive
	// portals, proxies, retired endpoints) say nothing about the key itself
	if (
		response.status >= 500 ||
		response.status === 429 ||
		!data ||
		typeof data.valid !== 'boolean'
	) {
		return offlineStatus(
			`License server returned an unexpected response (HTTP ${response.status}). Will retry later.`
		);
	}

	if (data.valid) {
		if (!isHubProduct(data.meta?.product_id)) {
			return { valid: false, message: WRONG_PRODUCT_MESSAGE, lastChecked: Date.now() };
		}
		const now = Date.now();
		return {
			valid: true,
			instanceId: data.instance?.id,
			customerEmail: data.meta?.customer_email,
			expiresAt: data.license_key?.expires_at ?? undefined,
			lastChecked: now,
			lastValidated: now,
		};
	}

	// The server answered with a parsed verdict, so this is a definitive rejection
	const detail = typeof data.error === 'string' && data.error
		? data.error
		: 'License key is invalid or expired.';
	return { valid: false, message: detail, lastChecked: Date.now() };
}

/**
 * True while a cached status does not need a new check. Offline results are
 * never considered fresh, so the hourly recheck retries until the server answers.
 */
export function isCacheValid(status: LicenseStatus): boolean {
	if (status.offline) return false;
	return Date.now() - status.lastChecked < LICENSE_CACHE_DURATION;
}

/**
 * Returns true when premium features should be available right now.
 * A license validated within the offline grace period stays active
 * even when the license server cannot be reached.
 */
export function isPremiumActive(settings: { licenseKey: string; licenseStatus: LicenseStatus | null }): boolean {
	if (!settings.licenseKey.trim()) return false;
	const status = settings.licenseStatus;
	if (!status) return false;
	const lastValidated = status.lastValidated ?? (status.valid ? status.lastChecked : 0);
	if (status.valid) {
		// A valid result older than one cache period plus the grace period means
		// the plugin has not been able to recheck for too long
		return Date.now() - lastValidated < LICENSE_CACHE_DURATION + OFFLINE_GRACE_PERIOD;
	}
	if (status.offline) {
		return lastValidated > 0 && Date.now() - lastValidated < OFFLINE_GRACE_PERIOD;
	}
	return false;
}

/** End of the offline grace window, or null when it does not apply. */
export function graceExpiryDate(status: LicenseStatus | null): Date | null {
	if (!status?.offline || !status.lastValidated) return null;
	return new Date(status.lastValidated + OFFLINE_GRACE_PERIOD);
}
