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
			<span class="word">seal scripts</span><span class="star" aria-hidden="true">*</span>
			<span class="product">Signals</span>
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
				<a href="/u/{auth.user.username}" aria-current={page.url.pathname === `/u/${auth.user.username}` ? 'page' : undefined}
					>{auth.user.display_name || auth.user.username}</a
				>
				<button class="link-btn" onclick={logout}>Log out</button>
			{:else}
				<a href="/login">Log in</a>
				<a class="btn small-btn" href="/signup">Sign up</a>
			{/if}
		</nav>
	</div>
	{#if auth.user && !auth.user.verified && !page.url.pathname.startsWith('/verify')}
		<div class="verify-bar">
			<div class="container small">
				Please verify your email to start forecasting. <a href="/verify">Resend the verification email</a>
			</div>
		</div>
	{/if}
</header>

<main id="main" class="container">
	{@render children()}
</main>

<footer class="site-footer">
	<div class="container small muted foot">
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
		background: var(--bg);
		padding: var(--s2) var(--s3);
		z-index: 10;
	}
	.site-header {
		border-bottom: 1px solid var(--line);
		background: var(--bg);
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
		text-decoration: none;
		display: inline-flex;
		align-items: baseline;
		gap: 0.15rem;
		color: var(--text);
	}
	.word {
		font-family: var(--font-serif);
		font-size: 1.35rem;
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.star {
		color: var(--accent);
		font-family: var(--font-serif);
		font-size: 1.5rem;
		font-weight: 700;
		line-height: 1;
	}
	.product {
		margin-left: var(--s2);
		font-size: var(--fs-sm);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: var(--text-muted);
	}
	nav {
		display: flex;
		align-items: center;
		gap: var(--s4);
		font-size: var(--fs-sm);
	}
	nav a {
		text-decoration: none;
	}
	nav a[aria-current='page'] {
		text-decoration: underline;
		text-decoration-color: var(--accent);
		text-decoration-thickness: 2px;
		text-underline-offset: 6px;
	}
	nav .sep {
		width: 1px;
		height: 1.25rem;
		background: var(--line);
	}
	.small-btn {
		min-height: 36px;
		padding: 0 var(--s4);
		color: #fff;
	}
	.menu-btn {
		display: none;
		min-height: 44px;
	}
	.verify-bar {
		background: var(--accent-soft);
		border-top: 1px solid var(--line);
		padding: var(--s2) 0;
	}
	main {
		padding-top: var(--s5);
		padding-bottom: var(--s7);
		min-height: 60vh;
	}
	.site-footer {
		border-top: 1px solid var(--line);
		padding: var(--s5) 0;
	}
	.foot .links {
		display: flex;
		gap: var(--s4);
		flex-wrap: wrap;
		margin: 0;
	}
	@media (max-width: 720px) {
		.menu-btn {
			display: inline-block;
		}
		nav {
			display: none;
			width: 100%;
			flex-direction: column;
			align-items: flex-start;
			gap: var(--s3);
			padding-bottom: var(--s4);
		}
		nav.open {
			display: flex;
		}
		nav .sep {
			display: none;
		}
	}
</style>
