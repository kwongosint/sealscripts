// /embed/q/:slug: the embeddable question card, served by the same Hono app.
import { app } from '../../server/app';
import type { Env } from '../../server/db';

export const onRequest: PagesFunction<Env> = (ctx) => app.fetch(ctx.request, ctx.env, ctx as unknown as ExecutionContext);
