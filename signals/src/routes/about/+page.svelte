<svelte:head><title>How it works — Sealscripts Signals</title></svelte:head>

<article class="doc">
	<header class="page-head">
	<h1>How Sealscripts Signals works</h1>
	</header>
	<p>
		Signals is a forecasting platform for business, trade and economic questions about China and Southeast Asia. You give a
		probability that something will happen; when the official figure comes out, the question resolves and everyone's forecasts are
		scored. Over time you build a public track record.
	</p>

	<h2>Forecasting</h2>
	<ul>
		<li>Every question is a yes/no question with a fixed close date, an exact threshold and a named official source.</li>
		<li>Choose a probability from 1% to 99%. You can update it as often as you like (at most once a minute) until the question closes.</li>
		<li>Your forecasts on open questions are private. Everyone's individual forecasts and rationales become public when the question closes.</li>
		<li>
			The <strong>community forecast</strong> is the median of each forecaster's latest forecast, giving more weight to recent forecasts.
			It appears once at least three people have forecast.
		</li>
	</ul>

	<h2 id="scoring">Scoring</h2>
	<p>
		We use the <strong>Brier score</strong>: the squared difference between your probability and what happened (1 for yes, 0 for no).
		Saying 80% on something that happens scores (0.8 − 1)² = 0.04. Saying 80% on something that doesn't scores 0.64. Lower is better;
		always saying 50% scores 0.25.
	</p>
	<p>
		Scores are <strong>averaged over time</strong>. Your forecast counts for every moment it was your standing forecast, from your
		first forecast until the question closes. A forecast held for a month counts thirty times as much as one held for a day, so
		jumping in at the last minute with the answer already in sight doesn't earn much.
	</p>
	<ul>
		<li><strong>Coverage</strong> is the share of the question's open window during which you had a forecast.</li>
		<li>
			<strong>vs. community</strong> is the community's Brier score minus yours, over the same stretch of time. Positive means you beat
			the crowd. (Before a community forecast exists, the comparison counts as a tie.)
		</li>
		<li>
			The <strong>leaderboard</strong> ranks forecasters by average “vs. community” multiplied by average coverage, with a minimum of five
			resolved questions. Being right early, and consistently, is what moves you up.
		</li>
		<li>
			<strong>Monthly standings</strong> use the same score, counting only the questions resolved in that calendar month (UTC), with
			a minimum of three. Everyone starts fresh each month. When a month ends and its questions are scored, its standings are final
			and never change. Your profile keeps a recap of every month: your rank, how often you beat the crowd, and your best call.
		</li>
		<li>
			<strong>Calibration</strong> on your profile shows, for forecasts in each 10% band, how often the event actually happened. If your
			70% forecasts come true about 70% of the time, you're well calibrated.
		</li>
	</ul>

	<h2>Resolution</h2>
	<p>
		Questions are resolved by hand against the named official source (for example, the National Bureau of Statistics of China or
		Singapore's Ministry of Trade and Industry). Unless a question says otherwise, the first published figure is used, and later
		revisions are ignored. If the figure isn't published within 60 days of the resolve-by date, or a question turns out to be ambiguous,
		it is <strong>annulled</strong>: no one is scored and it doesn't count towards any statistics.
	</p>
	<p>Each resolution comes with a short note and a link to the official source. Scores appear within about 10–20 minutes of a resolution.</p>

	<h2 id="fairness">Fairness rules for the founder</h2>
	<p>The founder writes and resolves the questions, so a few rules keep that from tilting the results.</p>
	<ul>
		<li>
			The founder's name carries a <strong>Founder</strong> label wherever it appears. Her forecasts are scored like anyone's, and her
			track record is public on her profile, but she is never ranked on the leaderboard.
		</li>
		<li>
			Once anyone has forecast on a question, its resolution criteria, source, close date and resolve-by date can only change with a
			written reason. Every change is listed on the question page as "Amended [date]", with what it said before and after.
		</li>
		<li>Closing a question early is listed the same way.</li>
		<li>After a question is resolved or annulled, its criteria, source and dates can't change at all.</li>
	</ul>


	<p>
		Questions cover business, trade, markets, economics, technology and consumer trends. We don't run questions on politics, political
		leadership, military matters or elections, in China or anywhere else.
	</p>

	<h2>No money on outcomes</h2>
	<p>
		Signals is not a betting site or a prediction market. There are no cash prizes for accuracy, no buying or selling of positions, no
		tokens and no points that can be exchanged for anything of value. Scores are reputation only.
	</p>

	<h2>Not advice</h2>
	<p>
		Forecasts and community predictions are opinions. Nothing on this site is investment, legal or tax advice.
	</p>
</article>

<style>
	.doc {
		max-width: 44rem;
	}
	h2 {
		margin-top: var(--s7);
		padding-top: var(--s5);
		border-top: 1px solid var(--line);
		font-size: clamp(1.75rem, 3.2vw, 2.5rem);
		letter-spacing: -0.04em;
	}
	.doc :global(p),
	li {
		color: #cfcfcf;
	}
	li {
		margin-bottom: var(--s2);
	}
</style>
