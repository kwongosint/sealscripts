// Every /api/* request goes to the Hono app (server/app.ts).
import { app } from '../../server/app';
import type { Env } from '../../server/db';

export const onRequest: PagesFunction<Env> = (ctx) => app.fetch(ctx.request, ctx.env, ctx as unknown as ExecutionContext);
