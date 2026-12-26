<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { auth, logout, refreshAuth } from '#lib/auth.svelte.ts';
	import Icon from '#lib/Icon.svelte';
	import { ui } from '#lib/ui.svelte.ts';
	import { onMount } from 'svelte';

	let { children } = $props();

	onMount(() => {
		refreshAuth();
	});

	const path = $derived(page.url.pathname);
	const isActive = (href: string) => (href === '/' ? path === '/' || path.startsWith('/q/') : path.startsWith(href));
	const nextParam = $derived(encodeURIComponent(page.url.pathname + page.url.search));

	const dock = $derived([
		{ href: '/', label: 'Questions', short: 'Questions', icon: 'grid' },
		{ href: '/leaderboard', label: 'Leaderboard', short: 'Ranks', icon: 'trophy' },
		{ href: '/about', label: 'How it works', short: 'Guide', icon: 'book' },
		...(auth.user?.is_admin ? [{ href: '/admin', label: 'Manage', short: 'Manage', icon: 'sliders' }] : []),
		...(auth.user ? [{ href: `/u/${auth.user.username}`, label: 'My record', short: 'Me', icon: 'user' }] : [])
	]);
	const onQuestion = $derived(path.startsWith('/q/') && ui.canForecast);
	const year = new Date().getFullYear();
</script>

<a class="skip" href="#main">Skip to content</a>

<header class="site-header">
	<div class="bar">
		<div class="left">
			<a class="brand" href="/" aria-label="Sealscripts Signals home">
				<img class="mark" src="/logo.svg" alt="" width="36" height="30" />
			</a>
			<nav class="top-links" aria-label="Main">
				<a href="/" aria-current={isActive('/') ? 'page' : undefined}>Questions</a>
				<a href="/leaderboard" aria-current={isActive('/leaderboard') ? 'page' : undefined}>Leaderboard</a>
				<a href="/about" aria-current={isActive('/about') ? 'page' : undefined}>How it works</a>
				{#if auth.user?.is_admin}<a href="/admin" aria-current={isActive('/admin') ? 'page' : undefined}>Manage</a>{/if}
			</nav>
		</div>
		<div class="right">
			{#if auth.user}
				<a class="who" href="/u/{auth.user.username}">{auth.user.display_name || auth.user.username}</a>
				<button class="out" onclick={logout} aria-label="Log out" title="Log out"><Icon name="log-out" size={18} /></button>
			{:else if auth.loaded}
				<a class="get" href="/login?next={nextParam}">Sign in</a>
			{/if}
		</div>
	</div>
</header>

<main id="main" class="container">
	{@render children()}
</main>

<!-- Floating dock: the main navigation on phones, a shortcut bar on desktop. -->
<nav class="dock" aria-label="Quick">
	<div class="dock-icons">
		{#each dock as d (d.href)}
			<a href={d.href} aria-current={isActive(d.href) ? 'page' : undefined} title={d.label} aria-label={d.label}>
				<Icon name={d.icon} />
				<span class="dock-label" aria-hidden="true">{d.short}</span>
			</a>
		{/each}
	</div>
	{#if onQuestion}
		<a class="dock-cta to-form" href="#forecast">Forecast</a>
	{:else if auth.loaded && !auth.user}
		<a class="dock-cta" href="/login?next={nextParam}">Sign in</a>
	{/if}
</nav>

<footer class="site-footer">
	<div class="container">
		<div class="foot-top">
			<div class="foot-word">
				<p class="giant" aria-hidden="true">SIGNALS<span>.</span></p>
				<a class="home-link" href="https://sealscripts.com">sealscripts.com</a>
				<p class="disclaimer">
					Not investment, legal or tax advice. Scores are reputation only.
				</p>
			</div>
			<ul class="foot-nav">
				<li><a href="/">Questions</a></li>
				<li><a href="/leaderboard">Leaderboard</a></li>
				<li><a href="/about">How it works</a></li>
			</ul>
		</div>
		<div class="foot-bottom">
			<p>© {year} Sealscripts</p>
			<p class="legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></p>
		</div>
	</div>
</footer>

<style>
	.skip {
		position: absolute;
		left: -9999px;
	}
	.skip:focus {
		left: var(--s4);
		top: var(--s2);
		background: #fff;
		color: #000;
		padding: var(--s2) var(--s3);
		border-radius: var(--radius);
		z-index: 200;
	}

	/* Header */
	.site-header {
		position: sticky;
		top: 0;
		z-index: 100;
		background: rgb(5 5 5 / 0.82);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s5);
		height: var(--header-h);
		padding: 0 var(--gutter);
		font-size: var(--fs-sm);
		font-weight: 500;
		letter-spacing: -0.01em;
	}
	.left,
	.right {
		display: flex;
		align-items: center;
		gap: var(--s7);
	}
	.right {
		gap: var(--s3);
	}
	.brand {
		display: block;
		transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.brand:hover {
		transform: rotate(22.5deg); /* one arm of the asterisk */
	}
	.mark {
		display: block;
		width: 36px;
		height: auto;
	}
	.top-links {
		display: flex;
		gap: var(--s6);
	}
	.top-links a,
	.who {
		color: #888;
		text-decoration: none;
	}
	.top-links a:hover,
	.top-links a[aria-current='page'],
	.who:hover {
		color: #fff;
	}
	.who {
		max-width: 14rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.get,
	.out {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 42px;
		padding: 0 1.25rem;
		background: var(--raise);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		color: var(--text);
		text-decoration: none;
		font: inherit;
		cursor: pointer;
		transition: background 0.3s, color 0.3s, border-color 0.3s;
	}
	.out {
		padding: 0;
		width: 42px;
	}
	.get:hover,
	.out:hover {
		background: #fff;
		border-color: #fff;
		color: #000;
	}

	main {
		min-height: 70vh;
		padding-top: var(--s7);
		padding-bottom: var(--s7);
	}

	/* Dock */
	.dock {
		position: fixed;
		left: 50%;
		bottom: 1.75rem;
		transform: translateX(-50%);
		z-index: 110;
		display: flex;
		align-items: center;
		gap: var(--s2);
		padding: var(--s2);
		background: rgb(17 17 17 / 0.8);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
		border: 1px solid rgb(255 255 255 / 0.1);
		border-radius: var(--radius);
		box-shadow: 0 24px 48px -12px rgb(0 0 0 / 0.7);
	}
	.dock-icons {
		display: flex;
		gap: var(--s1);
	}
	.dock-icons:not(:last-child) {
		padding-right: var(--s3);
		border-right: 1px solid var(--line-strong);
	}
	.dock-icons a {
		position: relative;
		display: grid;
		place-items: center;
		width: 46px;
		height: 46px;
		border-radius: var(--radius);
		color: #fff;
		transition: background 0.2s;
	}
	.dock-icons a:hover {
		background: #222;
		color: #fff;
	}
	.dock-icons a[aria-current='page'] {
		background: #222;
	}
	.dock-icons a[aria-current='page']::after {
		content: '';
		position: absolute;
		bottom: 5px;
		width: 14px;
		height: 2px;
		background: var(--brand);
	}
	.dock-label {
		position: absolute !important;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	/* Secondary look: the page's own button is the one primary action. */
	.dock-cta {
		display: inline-flex;
		align-items: center;
		min-height: 46px;
		padding: 0 1.25rem;
		background: var(--raise);
		color: #fff;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		font-size: var(--fs-xs);
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		text-decoration: none;
		white-space: nowrap;
		transition: background 0.2s;
	}
	.dock-cta:hover {
		background: #fff;
		border-color: #fff;
		color: #000;
	}
	/* On wide screens the forecast form sits beside the chart, so the shortcut is noise. */
	@media (min-width: 901px) {
		.dock-cta.to-form {
			display: none;
		}
		.dock-icons:has(+ .to-form) {
			padding-right: 0;
			border-right: 0;
		}
	}

	/* Footer */
	.site-footer {
		border-top: 1px solid #1a1a1a;
		padding: var(--s8) 0 calc(var(--s6) + 5rem); /* room for the dock */
	}
	.foot-top {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: var(--s7);
		flex-wrap: wrap;
	}
	.giant {
		margin: 0 0 var(--s5);
		font-size: clamp(4.5rem, 14vw, 13rem);
		font-weight: 900;
		line-height: 0.82;
		letter-spacing: -0.06em;
		color: #fff;
		user-select: none;
	}
	.giant span {
		color: var(--brand);
	}
	.home-link {
		display: inline-block;
		font-size: clamp(1.5rem, 3vw, 2.25rem);
		font-weight: 600;
		letter-spacing: -0.03em;
		text-decoration: none;
		margin-bottom: var(--s4);
	}
	.disclaimer {
		max-width: 34rem;
		color: #777;
		font-size: var(--fs-sm);
		margin: 0;
	}
	.foot-nav {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--s3);
	}
	.foot-nav a {
		color: #888;
		text-decoration: none;
		font-size: var(--fs-lg);
		font-weight: 500;
		letter-spacing: -0.02em;
	}
	.foot-nav a:hover {
		color: #fff;
	}
	.foot-bottom {
		display: flex;
		justify-content: space-between;
		gap: var(--s4);
		flex-wrap: wrap;
		margin-top: var(--s7);
		padding-top: var(--s5);
		border-top: 1px solid #161616;
		font-family: var(--font-mono);
		font-size: 0.625rem;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: #6a6a6a;
	}
	.foot-bottom p {
		margin: 0;
	}
	.legal {
		display: flex;
		gap: var(--s6);
	}
	.legal a {
		color: #6a6a6a;
		text-decoration: none;
	}
	.legal a:hover {
		color: #fff;
	}

	@media (max-width: 960px) {
		.top-links {
			display: none;
		}
	}
	@media (max-width: 640px) {
		:global(:root) {
			--header-h: 64px;
		}
		.dock {
			left: var(--s3);
			right: var(--s3);
			bottom: var(--s3);
			transform: none;
			justify-content: space-between;
		}
		.dock-icons {
			flex: 1;
			justify-content: space-around;
		}
		.dock-icons {
			gap: 0;
		}
		.dock-icons:not(:last-child) {
			padding-right: var(--s2);
		}
		.dock-icons a {
			width: auto;
			min-width: 42px;
			height: 52px;
			padding: 0 var(--s1);
			grid-template-rows: auto auto;
			gap: 3px;
			align-content: center;
		}
		.dock-label {
			position: static !important;
			width: auto;
			height: auto;
			clip-path: none;
			font-size: 0.625rem;
			color: #999;
		}
		.dock-icons a[aria-current='page'] .dock-label {
			color: #fff;
		}
		.dock-icons a[aria-current='page']::after {
			display: none;
		}
		.dock-cta {
			min-height: 52px;
			padding: 0 0.85rem;
			letter-spacing: 0.06em;
		}
		.who {
			max-width: 9rem;
		}
		main {
			padding-top: var(--s6);
		}
		.site-footer {
			padding-top: var(--s7);
		}
		.foot-top {
			gap: var(--s6);
		}
		.foot-nav {
			grid-auto-flow: column;
			gap: var(--s5);
		}
		.foot-nav a {
			font-size: var(--fs-md);
		}
	}
</style>
