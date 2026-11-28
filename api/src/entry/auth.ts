// The Lambda entry of site-app-auth: the auth router inside the rules every request follows.
import { getConfig } from '../config.ts';
import { wrapHandler } from '../lib/http.ts';
import { router } from '../handlers/auth.ts';

export const handler = wrapHandler(router, { siteOrigin: getConfig().siteOrigin });
