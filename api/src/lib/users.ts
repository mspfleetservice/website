/**
 * The customers' logins in the customer user pool (sections 3.3, 4.4 and 5 of
 * the specification): create one with an emailed invitation, send the
 * invitation again, turn a login off and on, delete it, and read each login's
 * state for the admin pages.
 *
 * The admin calls name the user by email. The pool signs users in with their
 * email (`UsernameAttributes: [email]`), so Cognito makes the username itself,
 * and "you can use an email address or phone number in place of the username
 * in all APIs except the ListUsers operation"
 * (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html).
 * ListUsers finds a login by its `sub` instead.
 *
 * Every Cognito call goes through `callUpstream`, so a failure reaches the
 * top-level catch as an UpstreamError (502 `upstream_error`) that keeps the
 * name of Cognito's exception. `isUsernameExists` and `isUnsupportedUserState`
 * recognize the two a handler answers with 409 instead.
 */
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  ListUsersCommand,
  type CognitoIdentityProviderClient,
  type ListUsersCommandInput,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import type { LoginStatus } from '../contract.ts';
import { UpstreamError, callUpstream } from './http.ts';

/** AdminCreateUser's exception for an email that already has a login (409 `email_in_use`). */
export const USERNAME_EXISTS = 'UsernameExistsException';

/** AdminCreateUser's exception for a user in a state it cannot handle, such as a RESEND to a confirmed user (E10). */
export const UNSUPPORTED_USER_STATE = 'UnsupportedUserStateException';

/** The cause name when AdminCreateUser answers without the new user's `sub`. */
export const MISSING_SUB = 'MissingSub';

/** The most users ListUsers returns in one page (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_ListUsers.html). */
export const LIST_USERS_PAGE_SIZE = 60;

/** True when a thrown value is the UpstreamError of AdminCreateUser for an email that already has a login. */
export function isUsernameExists(thrown: unknown): boolean {
  return thrown instanceof UpstreamError && thrown.causeName === USERNAME_EXISTS;
}

/** True when a thrown value is the UpstreamError of a call refused for the user's state. */
export function isUnsupportedUserState(thrown: unknown): boolean {
  return thrown instanceof UpstreamError && thrown.causeName === UNSUPPORTED_USER_STATE;
}

/**
 * The state of one login, as the admin pages show it (section 4.4): a turned
 * off login is `off` whatever its status; then `FORCE_CHANGE_PASSWORD` is
 * `invited`, `CONFIRMED` is `active`, `RESET_REQUIRED` is `reset_required`,
 * and anything else is `unknown`.
 */
export function loginStatusOf(user: Pick<UserType, 'Enabled' | 'UserStatus'>): LoginStatus {
  if (user.Enabled === false) return 'off';
  switch (user.UserStatus) {
    case 'FORCE_CHANGE_PASSWORD':
      return 'invited';
    case 'CONFIRMED':
      return 'active';
    case 'RESET_REQUIRED':
      return 'reset_required';
    default:
      return 'unknown';
  }
}

/** The value of one attribute of a user, such as `sub`. */
function attribute(user: Pick<UserType, 'Attributes'>, name: string): string | undefined {
  return user.Attributes?.find((entry) => entry.Name === name)?.Value;
}

/**
 * A ListUsers filter that matches one `sub` exactly. Quotation marks within
 * the value are escaped with a backslash, as the ListUsers reference asks,
 * and so is the backslash itself.
 */
export function subFilter(sub: string): string {
  return `sub = "${sub.replace(/[\\"]/g, (char) => `\\${char}`)}"`;
}

/** The customers' logins, as the admin handlers use them. */
export interface CustomerLogins {
  /**
   * Creates the login of a new customer: `Username` and the `email`
   * attribute are the email, `email_verified` is `true`, and the invitation
   * goes by email, because the default delivery is SMS (E11). Returns the new
   * user's `sub`. An email that already has a login throws the UpstreamError
   * that `isUsernameExists` recognizes.
   */
  create(email: string): Promise<{ sub: string }>;
  /** Sends the invitation again with a new temporary password, by email (E8, E9). */
  resendInvitation(email: string): Promise<void>;
  /** Turns a login off: Cognito blocks its sign-in and revokes its tokens (E34). */
  disable(email: string): Promise<void>;
  /** Turns a login back on. */
  enable(email: string): Promise<void>;
  /** Deletes a login, to undo a customer create whose records were not written (section 3.3). */
  delete(email: string): Promise<void>;
  /** The state of every login by its `sub`, read page by page with ListUsers. */
  statuses(): Promise<Map<string, LoginStatus>>;
  /** The state of one login, from ListUsers with `Filter: sub = "<sub>"`; `unknown` when no user matches. */
  statusOf(sub: string): Promise<LoginStatus>;
}

export interface CustomerLoginsOptions {
  /** A client for the Region of the pool. */
  cognito: Pick<CognitoIdentityProviderClient, 'send'>;
  /** The customer user pool ID. */
  poolId: string;
}

/** The customers' logins in the customer pool, through the AWS SDK. */
export function createCustomerLogins(options: CustomerLoginsOptions): CustomerLogins {
  const { cognito, poolId } = options;

  /** Every user ListUsers returns for the input, following each pagination token to the last page. */
  async function listUsers(input: Omit<ListUsersCommandInput, 'UserPoolId' | 'Limit' | 'PaginationToken'>): Promise<UserType[]> {
    const users: UserType[] = [];
    let token: string | undefined;
    do {
      const page = await callUpstream(() =>
        cognito.send(new ListUsersCommand({ ...input, UserPoolId: poolId, Limit: LIST_USERS_PAGE_SIZE, PaginationToken: token })),
      );
      users.push(...(page.Users ?? []));
      token = page.PaginationToken;
    } while (token !== undefined);
    return users;
  }

  return {
    async create(email) {
      const output = await callUpstream(() =>
        cognito.send(
          new AdminCreateUserCommand({
            UserPoolId: poolId,
            Username: email,
            UserAttributes: [
              { Name: 'email', Value: email },
              { Name: 'email_verified', Value: 'true' },
            ],
            DesiredDeliveryMediums: ['EMAIL'],
          }),
        ),
      );
      const sub = output.User === undefined ? undefined : attribute(output.User, 'sub');
      if (sub === undefined || sub === '') throw new UpstreamError(MISSING_SUB);
      return { sub };
    },

    async resendInvitation(email) {
      await callUpstream(() =>
        cognito.send(new AdminCreateUserCommand({ UserPoolId: poolId, Username: email, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'] })),
      );
    },

    async disable(email) {
      await callUpstream(() => cognito.send(new AdminDisableUserCommand({ UserPoolId: poolId, Username: email })));
    },

    async enable(email) {
      await callUpstream(() => cognito.send(new AdminEnableUserCommand({ UserPoolId: poolId, Username: email })));
    },

    async delete(email) {
      await callUpstream(() => cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: email })));
    },

    async statuses() {
      const result = new Map<string, LoginStatus>();
      for (const user of await listUsers({ AttributesToGet: ['sub'] })) {
        const sub = attribute(user, 'sub');
        if (sub !== undefined) result.set(sub, loginStatusOf(user));
      }
      return result;
    },

    async statusOf(sub) {
      const users = await listUsers({ AttributesToGet: ['sub'], Filter: subFilter(sub) });
      const user = users.find((candidate) => attribute(candidate, 'sub') === sub);
      return user === undefined ? 'unknown' : loginStatusOf(user);
    },
  };
}
