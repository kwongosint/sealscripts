/**
 * Settings for the main site. Anything left as '' shows a visible [placeholder] on the site.
 */
export const site = {
	name: 'Sealscripts',
	email: 'jude@sealscripts.com',
	signalsUrl: 'https://signals.sealscripts.com',

	// Your publication's address, e.g. 'https://yourname.substack.com' (no slash at the end).
	// Used for the footer link and for the signup form.
	substackUrl: 'https://sealscripts.substack.com',
	// Full profile addresses.
	linkedinUrl: 'https://www.linkedin.com/company/sealscripts/',
	blueskyUrl: 'https://bsky.app/profile/sealscripts.com',

	// The last part of your Formspree form address. For https://formspree.io/f/abcdwxyz use 'abcdwxyz'.
	formspreeId: 'xdezjobd',

	// Newsletter popup, shown once per visitor.
	popup: {
		enabled: true,
		delaySeconds: 15,
	},
};

/** Post countries. If you change this list, change it in /.pages.yml too. */
export const countries = ['China', 'Singapore', 'Malaysia', 'Indonesia'] as const;
export type Country = (typeof countries)[number];
export const countrySlug = (c: Country) => c.toLowerCase();

/** The four services, in order. Their words are in content/copy.md. */
export const services = ['social and growth', 'due diligence', 'market research', 'security advisory'] as const;
export const serviceId = (s: string) => s.replaceAll(' ', '-');
