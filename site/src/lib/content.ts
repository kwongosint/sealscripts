import { getCollection, getEntry } from 'astro:content';

// Drafts show in `npm run dev` only, never on the built site.
const visible = ({ data }: { data: { draft: boolean } }) => import.meta.env.DEV || !data.draft;

export const getPosts = async () =>
	(await getCollection('blog', visible)).sort(
		(a, b) => b.data.date.valueOf() - a.data.date.valueOf() || a.id.localeCompare(b.id),
	);

export const getGuides = async () =>
	(await getCollection('guides', visible)).sort(
		(a, b) => a.data.order - b.data.order || a.data.title.localeCompare(b.data.title),
	);

/** A slot's text, or undefined if it is empty in copy.md. */
export const copyText = async (name: string) => (await getEntry('copy', name))?.data.text || undefined;

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
export const formatDate = (d: Date) => dateFormat.format(d);
