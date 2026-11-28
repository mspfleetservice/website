/**
 * The authorization rule every route follows (sections 4.1, 4.2 and 4.4 of
 * the specification, and section 7, "Reading another customer's data"):
 *
 * - a route of role `none` needs no session and reads nothing;
 * - every other route runs the session check of section 4.2 first, on the
 *   cookie of the route's own app (D39): the customer cookie for a
 *   `customer` route, the admin cookie for an `admin` route, and for `GET
 *   /api/me` the cookie of the app its `Origin` names; a refused session is
 *   answered before the handler reads or writes anything else;
 * - the API never answers 403 (decision D23): a session of the other role
 *   gets 404 `not_found`, the answer a missing item gets.
 *
 * How a refusal is answered depends on the route's kind:
 *
 * - fetch routes: no valid session → 401 `signed_out`; a session of the
 *   other role → 404 `not_found`;
 * - the customer file route: no valid session → 303 to
 *   `https://{PortalDomain}/`; an administrator session → 303 to
 *   `https://{PortalDomain}/?error=file`, the answer the route gives a
 *   receipt that is missing or not the customer's;
 * - the admin file route: no valid session → 303 to
 *   `https://{AdminDomain}/`; a customer session → 404 `not_found`, as on
 *   every admin route;
 * - `GET /api/me` with an `Origin` that names no app → 400 `bad_request`, the
 *   answer `wrapHandler` gives such a request before any router runs.
 *
 * The authorization tests AZ4 and AZ5 of section 9.2 state the two
 * wrong-role answers.
 *
 * The customer's identity comes only from the session, never from the URL or
 * the body, and an S3 key only from a stored record that lies under the
 * session's own customer.
 */
import type { Route } from '../routes.ts';
import {
  apiError,
  appPage,
  errorResponse,
  homeOf,
  redirect,
  requestApp,
  type HttpEvent,
  type HttpResponse,
  type RedirectTargets,
} from './http.ts';
import { receiptObjectPrefix } from './keys.ts';
import { requireSession, type SessionDeps, type SessionFailure, type ValidSession } from './session.ts';

export interface AuthorizeDeps extends SessionDeps {
  /** Where a redirect may go; the function's Config passes. */
  readonly targets: RedirectTargets;
}

/** The outcome of the rule: the valid session (none for a route of role `none`), or the answer to send instead. */
export type Authorization =
  | { readonly ok: true; readonly session: ValidSession | undefined }
  | { readonly ok: false; readonly response: HttpResponse };

/** The answer to a refused session on `route` (the table above). */
export function refusal(route: Route, failure: SessionFailure, targets: RedirectTargets): HttpResponse {
  if (route.kind === 'navigation') {
    if (failure === 'signed_out') return redirect(303, homeOf(route, targets).href, targets);
    if (route.role === 'customer') return redirect(303, appPage(targets, 'customer', '/', { error: 'file' }), targets);
  }
  return errorResponse(apiError(failure));
}

/** Runs the session check the route's role asks for, and answers a refusal the way the route's kind needs. */
export async function authorize(route: Route, event: HttpEvent, deps: AuthorizeDeps): Promise<Authorization> {
  if (route.role === 'none') return { ok: true, session: undefined };
  const app = requestApp(event, route, deps.targets);
  if (app === undefined) return { ok: false, response: errorResponse(apiError('bad_request')) };
  const check = await requireSession(deps, event, route.role, app);
  if (check.ok) return { ok: true, session: check.session };
  return { ok: false, response: refusal(route, check.failure, deps.targets) };
}

/**
 * True when an S3 key read from a stored receipt lies under the customer's
 * own prefix, `receipts/{customerId}/` (section 4.4, the customer file
 * route). A file is never presigned for a key that fails it.
 */
export function objectKeyAllowed(s3Key: string, customerId: string): boolean {
  return s3Key.startsWith(receiptObjectPrefix(customerId));
}
