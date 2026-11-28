// The Lambda entry of site-app-customer: the customer router inside the rules every request follows.
import { getConfig } from '../config.ts';
import { wrapHandler } from '../lib/http.ts';
import { router } from '../handlers/customer.ts';

export const handler = wrapHandler(router, { siteOrigin: getConfig().siteOrigin });
