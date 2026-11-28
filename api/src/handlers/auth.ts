/**
 * The routes of the function `site-app-auth` (section 4.4 of the
 * specification, "Auth routes", and section 5): the two logins, the two
 * callbacks, sign-out and `GET /api/me`.
 *
 * A callback makes a session only from a single-use login state that this
 * browser started, and only from an ID token of the matching pool and client
 * (oidc.ts). A customer session needs a login linked to an active customer;
 * an administrator session needs an active `ADMIN#` record. Every other
 * callback makes no session: a failed check goes to the app's
 * `/signed-out/?error=signin`, a user with no access to the pool's
 * `/logout`, which sends the browser on to the app's
 * `/signed-out/no-access/`.
 *
 * Each app has its own cookies (D39): a customer sign-in sets and clears
 * only `__Host-Http-customer-login` and `__Host-Http-customer-session`, an
 * administrator sign-in only the admin ones, and every redirect goes to a
 * page of the app the route belongs to, `https://{PortalDomain}/…` or
 * `https://{AdminDomain}/…`. Sign-out and `GET /api/me` act for the app
 * their `Origin` names.
 *
 * This function also takes the HTTP API's six catch-all routes, such as
 * `GET /{proxy+}`: every `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `HEAD`
 * request that no route matches (`CATCH_ALL_FUNCTION` in routes.ts). No
 * handler serves them, so the router answers them 404 `not_found` before it
 * reads anything.
 */
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { getConfig, type Config, type PoolConfig } from '../config.ts';
import type { CustomerMeResponse, AdminMeResponse, LogoutResponse, SessionRole } from '../contract.ts';
import {
  LOGIN_COOKIES,
  SESSION_COOKIES,
  apiError,
  appPage,
  clearLoginCookie,
  clearSessionCookie,
  errorResponse,
  header,
  json,
  loginCookie,
  originApp,
  readCookie,
  redirect,
  type Handler,
  type HttpResponse,
} from '../lib/http.ts';
import { createSignIn, type SignIn } from '../lib/oidc.ts';
import { endSession, startSession, type SessionIdentity, type ValidSession } from '../lib/session.ts';
import { audit, createRouter, lazyRouter, liveDeps, type RouteHandler, type RouterDeps } from './router.ts';

export interface AuthDeps extends RouterDeps {
  readonly signIn: SignIn;
}

/**
 * The managed-login `/logout` of a pool, with the client and the page to
 * return to (https://docs.aws.amazon.com/cognito/latest/developerguide/logout-endpoint.html).
 */
export function poolLogout(pool: Pick<PoolConfig, 'loginDomain' | 'clientId'>, logoutUri: string): string {
  return `https://${pool.loginDomain}/logout?${new URLSearchParams({ client_id: pool.clientId, logout_uri: logoutUri }).toString()}`;
}

/** The router of the auth function. */
export function createAuthRouter(deps: AuthDeps): Handler {
  const { config, store, clock, logger, signIn } = deps;
  const sessionDeps = { store, clock };
  const signedOut = (app: SessionRole, query?: Record<string, string>): string => appPage(config, app, '/signed-out/', query);

  /** `GET /api/auth/<app>/login`: a new login state, its cookie, and 302 to the pool's `/oauth2/authorize`. */
  const login = (app: SessionRole): RouteHandler<undefined> => ({
    query: [],
    async handle() {
      const { state, authorizeUrl } = await signIn.startLogin(app);
      return redirect(302, authorizeUrl, config, [loginCookie(app, state)]);
    },
  });

  /** The session of a customer pool user whose login is linked to an active customer, or undefined. */
  async function customerIdentity(sub: string): Promise<SessionIdentity | undefined> {
    const link = await store.getLoginLink(sub);
    const profile = link === undefined ? undefined : await store.getCustomer(link.customerId);
    return profile?.status === 'active' ? { role: 'customer', sub, customerId: profile.customerId } : undefined;
  }

  /** The session of an admin pool user with an active `ADMIN#` record, or undefined. */
  async function adminIdentity(sub: string, email: string): Promise<SessionIdentity | undefined> {
    const admin = await store.getAdmin(sub);
    return admin?.status === 'active' ? { role: 'admin', sub, email } : undefined;
  }

  /**
   * `GET /api/auth/<app>/callback`. The login state is single-use, so the
   * login cookie is cleared on every answer.
   */
  const callback = (app: SessionRole): RouteHandler<undefined> => ({
    query: ['code', 'state', 'error', 'error_description'],
    async handle(request) {
      const { event, query } = request;
      const refuse = (reason: string): HttpResponse => {
        audit(logger, request, 'signin_fail', 'warn', { role: app, errorCode: reason });
        return redirect(303, signedOut(app, { error: 'signin' }), config, [clearLoginCookie(app)]);
      };
      const result = await signIn.finishLogin(app, {
        code: query.code,
        state: query.state,
        error: query.error,
        cookieState: readCookie(event, LOGIN_COOKIES[app]),
      });
      if (!result.ok) return refuse(result.reason);
      let identity: SessionIdentity | undefined;
      if (app === 'customer') identity = await customerIdentity(result.sub);
      // An admin session holds the email the session line shows (section 4.4), so a token without one cannot sign in.
      else if (result.email === undefined) return refuse('missing_email');
      else identity = await adminIdentity(result.sub, result.email);
      if (identity === undefined) {
        audit(logger, request, 'signin_fail', 'warn', { role: app, errorCode: 'no_access' });
        const noAccess = appPage(config, app, '/signed-out/no-access/');
        return redirect(303, poolLogout(config[app], noAccess), config, [clearLoginCookie(app)]);
      }
      const { cookie } = await startSession(sessionDeps, event, identity);
      audit(logger, request, 'signin_ok', 'info', {
        role: app,
        ...(identity.role === 'customer' ? { customerId: identity.customerId } : { actorSub: identity.sub }),
      });
      return redirect(303, appPage(config, app, '/'), config, [clearLoginCookie(app), cookie]);
    },
  });

  /**
   * `POST /api/auth/logout`: for the app its `Origin` names, and only that
   * app, ends the session, if there is one, and answers where the page goes
   * next: that pool's `/logout`, which returns to the app's `/signed-out/`,
   * or, without a session, the app's `/signed-out/` itself. The app's session
   * cookie is cleared whenever the request carries it, also when it names no
   * session, so the browser keeps none. The other app's session and cookie
   * are not touched. `wrapHandler` has already refused an `Origin` that names
   * no app; this router refuses it the same way.
   */
  const logout: RouteHandler<undefined> = {
    query: [],
    async handle(request) {
      const app = originApp(header(request.event, 'origin'), config);
      if (app === undefined) return errorResponse(apiError('bad_request'));
      const ended = await endSession(sessionDeps, request.event, app);
      const cookies = readCookie(request.event, SESSION_COOKIES[app]) === undefined ? [] : [clearSessionCookie(app)];
      if (ended === undefined) {
        const body: LogoutResponse = { location: signedOut(app) };
        return json(200, body, cookies);
      }
      audit(logger, request, 'signout', 'info', {
        role: ended.role,
        ...(ended.role === 'customer' ? { customerId: ended.customerId } : { actorSub: ended.sub }),
      });
      const body: LogoutResponse = { location: poolLogout(config[app], signedOut(app)) };
      return json(200, body, cookies);
    },
  };

  /**
   * `GET /api/me`: who the session is, for the session line of the pages.
   * The session is the one of the app the `Origin` names, so the portal only
   * ever gets the customer form and the admin app the admin form.
   */
  const me: RouteHandler<ValidSession> = {
    query: [],
    async handle({ session }) {
      const body: CustomerMeResponse | AdminMeResponse =
        session.role === 'customer'
          ? { role: 'customer', customer: { companyName: session.profile.companyName } }
          : { role: 'admin', email: session.record.email };
      return json(200, body);
    },
  };

  return createRouter(
    'auth',
    {
      'GET /api/auth/customer/login': login('customer'),
      'GET /api/auth/admin/login': login('admin'),
      'GET /api/auth/customer/callback': callback('customer'),
      'GET /api/auth/admin/callback': callback('admin'),
      'POST /api/auth/logout': logout,
      'GET /api/me': me,
    },
    deps,
  );
}

/** The auth function's dependencies in the running function. */
export function liveAuthDeps(config: Config): AuthDeps {
  const shared = liveDeps(config);
  const cognito = new CognitoIdentityProviderClient({ region: config.region });
  return { ...shared, signIn: createSignIn({ config, cognito, loginStates: shared.store, clock: shared.clock }) };
}

/** The auth function's router, built from the environment on its first request. */
export const router: Handler = lazyRouter(() => createAuthRouter(liveAuthDeps(getConfig())));
