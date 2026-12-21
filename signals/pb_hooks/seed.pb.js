/// <reference path="../pb_data/types.d.ts" />
// LOCAL DEV ONLY. `SIGNALS_DEV=1 ./pocketbase/pocketbase seed`
//
// Creates 10 fake verified users (password: devpassword123), 5 sample
// questions from the SPEC §13 templates (2 drafts, 3 open with backdated
// forecasts) and 6 past questions that are closed and resolved through the
// real resolve hook, so the leaderboard and profiles have data.
//
// Refuses to run unless SIGNALS_DEV=1 and the users collection is empty.
// scripts/deploy.sh does not upload this file.

$app.rootCmd.addCommand(
  new Command({
    use: "seed",
    short: "Seed fake users, questions and forecasts (local dev only)",
    run: (cmd, args) => {
      try {
        runSeed();
      } catch (err) {
        console.log("Seeding failed:", err);
        throw err;
      }

      function runSeed() {
        const S = require(`${__hooks}/scoring.js`);
        const lib = require(`${__hooks}/lib.js`);

        if ($os.getenv("SIGNALS_DEV") !== "1") {
          console.log("Refusing to seed: set SIGNALS_DEV=1 (local development only).");
          return;
        }
        if ($app.countRecords("users") > 0) {
          console.log("Refusing to seed: the users collection is not empty.");
          return;
        }

        // Deterministic pseudo-random numbers so seeds are reproducible.
        let seed = 20261221;
        const rand = () => {
          seed = (seed * 1103515245 + 12345) % 2147483648;
          return seed / 2147483648;
        };
        const clampP = (p) => Math.round(Math.min(0.99, Math.max(0.01, p)) * 100) / 100;
        const H = 3600 * 1000;
        const D = 24 * H;
        const now = Date.now();
        const setRaw = (table, id, fields) => {
          const sets = Object.keys(fields)
            .map((k) => `[[${k}]] = {:${k}}`)
            .join(", ");
          $app
            .db()
            .newQuery(`UPDATE {{${table}}} SET ${sets} WHERE [[id]] = {:id}`)
            .bind(Object.assign({ id }, fields))
            .execute();
        };

        // ---- users
        const names = [
          ["amelia_tan", "Amelia Tan", "Trade economist, Singapore."],
          ["budi_s", "Budi Santoso", "Supply-chain analyst covering Indonesia."],
          ["chen_wei", "Chen Wei", "EV and battery industry watcher."],
          ["dewi_k", "Dewi Kartika", "Consumer trends in ASEAN."],
          ["farid_r", "Farid Rahman", "Malaysian exports and semiconductors."],
          ["grace_lim", "Grace Lim", "Macro and FX."],
          ["hao_zhang", "Hao Zhang", "Tariffs and customs data nerd."],
          ["isabel_ng", "Isabel Ng", "Markets, mostly Asia ex-Japan."],
          ["jun_park", "Jun Park", "Tech hardware supply chains."],
          ["kai_wong", "Kai Wong", "Generalist forecaster."],
        ];
        const usersCol = $app.findCollectionByNameOrId("users");
        const users = names.map(([username, display, bio], i) => {
          const u = new Record(usersCol);
          u.set("email", `${username}@example.test`);
          u.setPassword("devpassword123");
          u.set("username", username);
          u.set("display_name", display);
          u.set("bio", bio);
          u.set("verified", true);
          u.set("is_analyst", i < 2);
          $app.save(u);
          // skill: how close to the truth this user tends to be
          return { id: u.id, skill: 0.25 + 0.65 * (i / (names.length - 1)) };
        });

        const qCol = $app.findCollectionByNameOrId("questions");
        const fCol = $app.findCollectionByNameOrId("forecasts");
        const sCol = $app.findCollectionByNameOrId("snapshots");

        const makeQuestion = (q) => {
          const r = new Record(qCol);
          for (const k of Object.keys(q)) r.set(k, q[k]);
          $app.save(r);
          return r;
        };

        // Add backdated forecasts and an hourly-ish snapshot series.
        const addForecasts = (q, openT, endT, truth, howMany) => {
          const all = [];
          const pool = users.slice().sort(() => rand() - 0.5).slice(0, howMany);
          for (const u of pool) {
            let t = openT + rand() * (endT - openT) * 0.6;
            const updates = 1 + Math.floor(rand() * 3);
            for (let k = 0; k < updates && t < endT - H; k++) {
              const signal = truth === null ? 0.5 + (rand() - 0.5) * 0.6 : truth * u.skill + (1 - u.skill) * rand();
              const p = clampP(signal + (rand() - 0.5) * 0.15);
              const f = new Record(fCol);
              f.set("user", u.id);
              f.set("question", q.id);
              f.set("probability", p);
              if (rand() < 0.4) f.set("rationale", "Based on the latest monthly release and seasonal patterns.");
              $app.save(f);
              setRaw("forecasts", f.id, { created: lib.pbDate(t) });
              all.push({ user: u.id, p, t });
              t += rand() * (endT - t) * 0.7 + H;
            }
          }
          // Snapshots every 12h where the community prediction exists.
          for (let t = openT; t < endT; t += 12 * H) {
            const c = S.communityPrediction(all, t);
            if (c.p === null) continue;
            const s = new Record(sCol);
            s.set("question", q.id);
            s.set("community_p", c.p);
            s.set("n_forecasters", c.n);
            $app.save(s);
            setRaw("snapshots", s.id, { created: lib.pbDate(t), updated: lib.pbDate(t) });
          }
          return all.length;
        };

        const fmt = (ms) => lib.pbDate(ms);
        const common = {
          type: "binary",
          body:
            "Sample question for local development. Replace the threshold with one taken from the latest official release before launch.\n\n" +
            "**Why it matters:** this figure is closely watched by exporters and investors in the region.",
        };

        // ---- 5 sample questions from the SPEC templates
        const samples = [
          {
            title: "Will China's official year-on-year GDP growth for Q1 2027 be at or above 4.5%?",
            region: "CN",
            category: "macro",
            resolution_source: "National Bureau of Statistics of China",
            resolution_criteria:
              "Resolves **YES** if the first published NBS figure for real GDP growth in Q1 2027, year on year, is **4.5% or higher**. Resolves **NO** otherwise.\n\nUses the first published figure; later revisions are ignored. Annulled if not published within 60 days of the resolve-by date.",
            featured: true,
            status: "open",
            open_time: fmt(now - 20 * D),
            close_time: fmt(now + 90 * D),
            resolve_by: fmt(now + 120 * D),
          },
          {
            title: "Will China's exports to the US for March 2027 be higher than in March 2026?",
            region: "US-CN",
            category: "trade",
            resolution_source: "General Administration of Customs of China, monthly release",
            resolution_criteria:
              "Resolves **YES** if China's exports to the United States for March 2027 (USD terms, first published figure) exceed the figure for March 2026 as published in the same release. Resolves **NO** otherwise.",
            featured: true,
            status: "open",
            open_time: fmt(now - 12 * D),
            close_time: fmt(now + 100 * D),
            resolve_by: fmt(now + 130 * D),
          },
          {
            title: "Will Singapore's advance GDP estimate for Q1 2027 show year-on-year growth of at least 2.5%?",
            region: "SG",
            category: "macro",
            resolution_source: "Singapore Ministry of Trade and Industry (advance estimate)",
            resolution_criteria:
              "Resolves **YES** if MTI's advance estimate of Q1 2027 GDP growth, year on year, is **2.5% or higher**. Resolves **NO** otherwise.",
            status: "open",
            open_time: fmt(now - 6 * D),
            close_time: fmt(now + 95 * D),
            resolve_by: fmt(now + 110 * D),
          },
          {
            title: "Will Indonesia's year-on-year CPI inflation for February 2027 be below 2.0%?",
            region: "ID",
            category: "macro",
            resolution_source: "Statistics Indonesia (BPS)",
            resolution_criteria:
              "Resolves **YES** if BPS reports headline CPI inflation for February 2027, year on year, **below 2.0%**. Resolves **NO** otherwise.",
            status: "draft",
            close_time: fmt(now + 60 * D),
            resolve_by: fmt(now + 75 * D),
          },
          {
            title: "Will a major Chinese EV maker announce a new vehicle plant in Malaysia before 1 July 2027?",
            region: "MY",
            category: "ev-auto",
            resolution_source: "The company's official press release",
            resolution_criteria:
              "Resolves **YES** if BYD, Geely, Chery, SAIC or Great Wall publishes an official press release announcing a new vehicle assembly or manufacturing plant in Malaysia between the open date and 1 July 2027. Resolves **NO** otherwise.",
            status: "draft",
            close_time: fmt(now + 190 * D),
            resolve_by: fmt(now + 200 * D),
          },
        ];
        let nForecasts = 0;
        for (const q of samples) {
          const rec = makeQuestion(Object.assign({}, common, q));
          if (q.status === "open") {
            nForecasts += addForecasts(rec, S.toMs(q.open_time), now - H, null, 7);
          }
        }

        // ---- 6 past questions: open → closed → resolved via the real hooks
        const past = [
          ["Will Malaysia's exports for June 2026 grow year on year?", "MY", "trade", "Department of Statistics Malaysia", "yes"],
          ["Will the USD/CNY central parity rate on 1 August 2026 be above 7.10?", "CN", "markets", "China Foreign Exchange Trade System", "no"],
          ["Will Singapore's non-oil domestic exports for July 2026 grow year on year?", "SG", "trade", "Enterprise Singapore", "yes"],
          ["Will China's NBS manufacturing PMI for August 2026 be at or above 50?", "CN", "macro", "National Bureau of Statistics of China", "no"],
          ["Will Indonesia's Q2 2026 GDP growth be at or above 5.0% year on year?", "ID", "macro", "Statistics Indonesia (BPS)", "yes"],
          ["Will Vietnam's exports to the US in H1 2026 exceed USD 70 billion?", "US-SEA", "supply-chain", "US Census Bureau foreign trade data", "yes"],
        ];
        past.forEach(([title, region, category, source, resolution], i) => {
          const openT = now - (200 - i * 15) * D;
          const closeT = openT + 60 * D;
          let q = makeQuestion(
            Object.assign({}, common, {
              title,
              region,
              category,
              resolution_source: source,
              resolution_criteria: `Resolves **YES** if the first figure published by ${source} meets the condition in the title. Resolves **NO** otherwise.`,
              status: "open",
              close_time: fmt(now + 30 * D), // temporary; backdated below
              resolve_by: fmt(now + 60 * D),
            })
          );
          setRaw("questions", q.id, { open_time: fmt(openT), close_time: fmt(closeT), resolve_by: fmt(closeT + 30 * D) });
          nForecasts += addForecasts(q, openT, closeT, resolution === "yes" ? 1 : 0, 8);

          q = $app.findRecordById("questions", q.id);
          q.set("status", "closed");
          $app.save(q);

          q = $app.findRecordById("questions", q.id);
          q.set("status", "resolved");
          q.set("resolution", resolution);
          q.set("resolution_note", `The first published figure from ${source} resolved this question **${resolution.toUpperCase()}**.`);
          q.set("resolution_link", "https://example.com/official-release");
          $app.save(q);
        });

        console.log(
          `Seeded ${users.length} users, ${samples.length + past.length} questions, ${nForecasts} forecasts, ` +
            `${$app.countRecords("scores")} scores.`
        );
        console.log("Log in as amelia_tan@example.test / devpassword123 (any seeded user works).");
      }
    },
  })
);
