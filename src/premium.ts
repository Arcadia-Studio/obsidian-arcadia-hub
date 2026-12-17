/** Names of the premium features, used in the upgrade modal and the UI. */
export const PREMIUM_FEATURES = {
	actions: "Actions view",
	overview: "Multi-repo overview",
	issueNotes: "Issue-to-note sync",
} as const;

export type PremiumFeature = (typeof PREMIUM_FEATURES)[keyof typeof PREMIUM_FEATURES];

/** Store page where a subscription can be bought or managed. */
export const STORE_URL = "https://arcadia-studio.lemonsqueezy.com";
