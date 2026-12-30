import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { copyLoader } from './lib/copy-loader';
import { countries } from './site.config';

// The editor can save an empty field as '' or null. Treat both as "not filled in" so a missing
// optional field shows a placeholder instead of breaking the build.
const optional = <T extends z.ZodType>(type: T) =>
	z.preprocess((v) => (v === '' || v === null ? undefined : v), type.optional());

const blog = defineCollection({
	loader: glob({ base: './src/content/blog', pattern: '*.md' }),
	schema: ({ image }) =>
		z.object({
			title: z.string(),
			date: z.coerce.date(),
			cover: optional(image()),
			cover_alt: optional(z.string()),
			excerpt: optional(z.string()),
			countries: z.preprocess((v) => v || [], z.array(z.enum(countries))),
			draft: z.preprocess((v) => v ?? false, z.boolean()),
		}),
});

const guides = defineCollection({
	loader: glob({ base: './src/content/guides', pattern: '*.json' }),
	schema: ({ image }) =>
		z.object({
			title: z.string(),
			cover: optional(image()),
			cover_alt: optional(z.string()),
			price: optional(z.coerce.string()),
			polar_url: optional(z.url({ protocol: /^https$/ })),
			order: z.preprocess((v) => v ?? 0, z.number()),
			draft: z.preprocess((v) => v ?? false, z.boolean()),
		}),
});

const copy = defineCollection({
	loader: copyLoader('content/copy.md'),
	schema: z.object({ text: z.string() }),
});

export const collections = { blog, guides, copy };
