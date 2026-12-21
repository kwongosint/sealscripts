<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { auth, logout, refreshAuth } from '#lib/auth.svelte.ts';
	import { onMount } from 'svelte';

	let { children } = $props();
	let menuOpen = $state(false);

	onMount(() => {
		refreshAuth();
	});

	const nav = [
		{ href: '/', label: 'Questions' },
		{ href: '/leaderboard', label: 'Leaderboard' },
		{ href: '/about', label: 'How it works' }
	];
	const isActive = (href: string) => (href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href));

	$effect(() => {
		void page.url.pathname;
		menuOpen = false;
	});
</script>

<a class="skip" href="#main">Skip to content</a>

<header class="site-header">
	<div class="container bar">
		<a class="brand" href="/" aria-label="Sealscripts Signals home">
			<img class="mark" src="/logo.svg" alt="" width="40" height="33" />
		</a>
		<button class="menu-btn link-btn" aria-expanded={menuOpen} aria-controls="site-nav" onclick={() => (menuOpen = !menuOpen)}>
			Menu
		</button>
		<nav id="site-nav" class={{ open: menuOpen }} aria-label="Main">
			{#each nav as item}
				<a href={item.href} aria-current={isActive(item.href) ? 'page' : undefined}>{item.label}</a>
			{/each}
			<span class="sep" aria-hidden="true"></span>
			{#if auth.user}
				{#if auth.user.is_admin}<a href="/admin" aria-current={page.url.pathname.startsWith('/admin') ? 'page' : undefined}>Manage</a>{/if}
				<a href="/u/{auth.user.username}" aria-current={page.url.pathname === `/u/${auth.user.username}` ? 'page' : undefined}
					>{auth.user.display_name || auth.user.username}</a
				>
				<button class="link-btn" onclick={logout}>Log out</button>
			{:else}
				<a class="btn small-btn" href="/login?next={encodeURIComponent(page.url.pathname + page.url.search)}">Sign in</a>
			{/if}
		</nav>
	</div>
</header>

<main id="main" class="container">
	{@render children()}
</main>

<footer class="site-footer">
	<div class="container small foot">
		<img class="foot-mark" src="/logo.svg" alt="" width="28" height="23" />
		<p>
			Sealscripts Signals — forecasts on business, trade and economics in China and Southeast Asia. Forecasts are opinions,
			not investment, legal or tax advice. No money on outcomes, ever.
		</p>
		<p class="links">
			<a href="/about">How it works</a>
			<a href="/terms">Terms</a>
			<a href="/privacy">Privacy</a>
			<a href="https://sealscripts.com">sealscripts.com</a>
		</p>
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
		background: var(--surface);
		padding: var(--s2) var(--s3);
		z-index: 10;
	}
	.site-header {
		background: var(--ink);
		color: var(--ink-text);
		position: sticky;
		top: 0;
		z-index: 20;
		border-bottom: 1px solid rgb(255 255 255 / 0.06);
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 64px;
		gap: var(--s4);
		flex-wrap: wrap;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		padding: var(--s1) 0;
		border-radius: var(--radius);
		transition: transform 0.2s;
	}
	.brand:hover {
		transform: rotate(-12deg);
	}
	.mark {
		display: block;
		width: 40px;
		height: auto;
	}
	nav {
		display: flex;
		align-items: center;
		gap: var(--s1);
		font-size: var(--fs-sm);
	}
	nav a,
	nav .link-btn {
		color: var(--ink-muted);
		text-decoration: none;
		padding: 0.45rem 0.8rem;
		border-radius: 999px;
		font-weight: 500;
	}
	nav a:hover,
	nav .link-btn:hover {
		color: #fff;
		background: rgb(255 255 255 / 0.08);
	}
	nav a[aria-current='page'] {
		color: #fff;
		background: rgb(255 255 255 / 0.12);
	}
	nav .sep {
		width: 1px;
		height: 1.25rem;
		background: rgb(255 255 255 / 0.15);
		margin: 0 var(--s2);
	}
	nav .small-btn {
		min-height: 38px;
		padding: 0 var(--s5);
		color: #fff;
		background: var(--accent);
		font-weight: 600;
	}
	nav .small-btn:hover {
		background: var(--accent-hover);
	}
	.menu-btn {
		display: none;
		min-height: 44px;
		color: var(--ink-text);
		text-decoration: none;
		font-weight: 600;
	}
	main {
		padding-top: var(--s6);
		padding-bottom: var(--s7);
		min-height: 60vh;
	}
	.site-footer {
		background: var(--ink);
		color: var(--ink-muted);
		padding: var(--s6) 0;
	}
	.foot-mark {
		display: block;
		margin-bottom: var(--s3);
	}
	.foot p {
		max-width: 46rem;
	}
	.foot .links {
		display: flex;
		gap: var(--s4);
		flex-wrap: wrap;
		margin: 0;
	}
	.foot a {
		color: var(--ink-text);
		text-decoration-color: rgb(255 255 255 / 0.3);
	}
	.foot a:hover {
		color: #fff;
	}
	@media (max-width: 760px) {
		.menu-btn {
			display: inline-block;
		}
		nav {
			display: none;
			width: 100%;
			flex-direction: column;
			align-items: stretch;
			gap: var(--s1);
			padding-bottom: var(--s4);
		}
		nav.open {
			display: flex;
		}
		nav .sep {
			display: none;
		}
		nav .small-btn {
			justify-content: center;
			margin-top: var(--s2);
		}
		nav .link-btn {
			text-align: left;
		}
	}
</style>
