# Sealscripts main site

The site at sealscripts.com: static Astro, hosted on Cloudflare Pages, with posts edited in the browser through Pages CMS. Signals is a separate project in `../signals` and shares no code with this one.

| To change | Edit |
| --- | --- |
| Any words on the site | `content/copy.md` (or **Site copy** in Pages CMS) |
| Substack, LinkedIn, Bluesky, Formspree, popup on/off | `src/site.config.ts` |
| Posts and guides | Pages CMS |
| Colours, type sizes, spacing | `src/styles/tokens.css` |
| The fields in the editor | `../.pages.yml` **and** `src/content.config.ts`, which must match |

Anything not filled in shows in red as `[COPY: …]`, `[URL: …]`, `[ID: …]`, `[IMAGE: …]` or `[POSTS: …]`. The build log also lists the empty copy slots. Guides stays out of the menu and home page until the first guide is published.

## 1. Local dev and build

Needs Node 22.23.4 or later. Run everything from the `site` folder.

```bash
npm install
```

```bash
npm run dev
```

Opens at <http://localhost:4321>. Drafts show here, but never on the built site.

```bash
npm run build
```

```bash
npm run preview
```

`build` writes the finished site to `dist/`. `preview` serves it locally.

### Import the old Squarespace posts

1. In Squarespace: **Settings → Import & export content → Export → WordPress**. Save the XML file outside this repo.
2. Run the import while the Squarespace site is still up, because the images are downloaded from it:

   ```bash
   npm run import:squarespace -- path/to/export.xml
   ```

3. Read the report (also saved as `import-report.txt`). It lists images it couldn't download, and posts with no cover, excerpt or country. A country is set only when a post's category or tag is one of the four names.
4. If it lists old addresses that changed, paste those lines into a new file, `public/_redirects`, so old links keep working.
5. Check the posts with `npm run dev`, then commit them.

Running it again never overwrites a post or image unless you add `--force`.

## 2. Create the Cloudflare project

Cloudflare's dashboard now creates Workers rather than Pages projects from a repository. This site runs on a Worker that only serves the built files; `wrangler.jsonc` tells Cloudflare where they are.

1. Cloudflare dashboard, same account as Signals: **Workers & Pages → Create → From Git repository**, and pick `kwongosint/sealscripts`.
2. Settings (for an existing project: **Settings → Build**):

   | Setting | Value |
   | --- | --- |
   | Project name | `sealscripts` (must match `name` in `wrangler.jsonc`) |
   | Production branch | `main` |
   | Root directory | `site` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Build variables | none |

   The Node version comes from `.node-version`.
3. Deploy, and check the `*.workers.dev` address it gives you.
4. **Settings → Build → Build watch paths**: include `site/*`. Changes to Signals then don't rebuild this site.
5. Optional: turn on Cloudflare **Web Analytics** for sealscripts.com. It uses no cookies.

## 3. Connect Pages CMS

1. **Check the default branch first.** On GitHub: **Settings → General → Default branch**. It was `claude/confident-gauss-osmix8` when this was written. Change it to `main`, or posts can be saved to a branch that the live site isn't built from.
2. Go to <https://app.pagescms.org> and sign in with GitHub.
3. Install its GitHub app for `kwongosint/sealscripts` only.
4. Open the repo and make sure the branch shown is `main`. **Blog**, **Guides** and **Site copy** appear in the sidebar. They come from `.pages.yml`.

To publish a post, on a computer or phone:

1. **Blog → New entry**. Fill in the title, date, cover image, its description, and countries. Then write the post.
2. The filename becomes the address: `my-post.md` is `/blog/my-post`. Don't rename it after publishing.
3. New posts start as drafts. Turn **Draft** off and save to publish. Cloudflare rebuilds the site in a few minutes.

Good to know:

- The date only sets the order of posts, newest first. It isn't shown on the site or in the RSS feed. A future date does not delay a post. Keep it as a draft until you want it live.
- Make cover images 16:9 and at least 2240 px wide. Other shapes are cropped to 16:9.
- Images must be JPG, PNG, WebP, GIF or AVIF, under 15 MB. The iPhone's HEIC format isn't accepted.
- If a post doesn't appear, look at the latest deployment of the `sealscripts` project in Cloudflare. When a build fails, the previous version of the site stays up.
- For a guide, paste the product's Polar checkout link. Polar takes the payment and delivers the file.

## 4. Move the domain to Cloudflare DNS

The registration stays at Squarespace. Only the nameservers change. Do this once the `*.pages.dev` site is ready.

**A. Copy the records**

1. In Squarespace, open **Domains → sealscripts.com → DNS** and take screenshots of every record.
2. In Cloudflare: **Add a domain → sealscripts.com → Free plan**. It scans for records but can miss some, so compare its list with your screenshots line by line and add what's missing.
3. Set every copied record to **DNS only** (grey cloud) for now.

| Check | Type | Why |
| --- | --- | --- |
| `@` → mail servers, with their priorities | MX | **Email for jude@ (and hello@, which Signals' pages use) stops without these** |
| `@` → `v=spf1 …` | TXT | Your mail gets marked as spam without it. Keep only one SPF record |
| `google._domainkey` or any `…._domainkey` | TXT or CNAME | DKIM mail signature |
| `_dmarc` | TXT | Mail policy |
| `@` → `google-site-verification=…` and similar | TXT | Proof of ownership for Google and others |
| `_atproto` | TXT | **Your Bluesky handle is sealscripts.com. It can stop verifying without this record** |
| `signals` → `signals.pages.dev` (or the address shown there now) | CNAME | **Signals goes offline without it** |
| `@` → Squarespace addresses (usually four) | A | Keeps the old site up during the move |
| `www` → Squarespace | CNAME | Same |
| Any other subdomain, e.g. a Substack custom domain | any | Copy it as it is |

Don't copy the old `NS` or `SOA` records.

**Find out what runs jude@ first.** If it is Google Workspace or another mailbox provider, the records above are all it needs. If it is Squarespace's own *email forwarding*, ask Squarespace whether it works with outside nameservers before you switch. If it doesn't, set up a replacement first.

**B. Switch the nameservers**

1. In Squarespace's domain settings, turn **DNSSEC** off if it is on. Wait a day before the next step: switching too early can take the whole domain offline.
2. Replace the nameservers with the two that Cloudflare shows you.
3. Wait for Cloudflare to email that the domain is active. This can take up to a day.
4. Check that the old site still loads, that <https://signals.sealscripts.com> loads and signs you in, and that jude@ can both receive and send mail.

If something breaks, compare the records again. You can also set the nameservers back to Squarespace's.

**C. Put the new site on the domain**

1. In the `sealscripts` project: **Domains → add a custom domain → `sealscripts.com`**. If it reports a conflict, delete the four Squarespace `A` records on `@` and try again.
2. Do the same for `www.sealscripts.com`. The record to delete there is the `www` CNAME.
3. Send `www` to the main address: **Rules → Redirect Rules**, use the "Redirect from WWW to root" template.
4. Don't touch the MX, TXT or `signals` records.

## 5. Turn off the Squarespace site plan

Only after all of this is true:

- [ ] sealscripts.com and www.sealscripts.com show the new site
- [ ] No red `[…]` placeholders are left
- [ ] Old posts and their images are imported, and a few old links work
- [ ] The contact form delivers a test message
- [ ] The newsletter signup works, and a Polar checkout link opens
- [ ] jude@ sends and receives, and Signals works
- [ ] A few days have passed without problems

Then cancel the **website** subscription only. Before confirming, check that:

- the **domain** subscription for sealscripts.com stays active and set to renew automatically
- any **Google Workspace** or email subscription billed through Squarespace stays active

## Dependencies

- `astro`: the site builder.
- `@fontsource-variable/newsreader`, `@fontsource-variable/hanken-grotesk`: the two fonts, served from this site.
- `turndown`, `fast-xml-parser`: used only by the import script. You can remove them once the import is done.
