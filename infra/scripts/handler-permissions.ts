import { HANDLER_PERMISSIONS_FILE, writeHandlerPermissions } from '../lib/handler-permissions.ts';

await writeHandlerPermissions(process.argv[2], HANDLER_PERMISSIONS_FILE);
