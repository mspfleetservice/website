/**
 * Prints the hosts file of the deploy check for the environment SITE_ENV
 * names, which has no default here. A one-line entry: hostsFileFor in
 * src/lib/deploy-check.ts holds the logic. The build job runs
 * `node scripts/deploy-hosts.ts > build/hosts-<env>.txt` for each
 * environment (section 8.5 of the portal specification).
 */
import { hostsFileFor } from '../src/lib/deploy-check.ts';

process.stdout.write(hostsFileFor(process.env.SITE_ENV));
