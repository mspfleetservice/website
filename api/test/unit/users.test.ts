/**
 * The customers' logins (sections 4.4 and 9.1 of the specification), against
 * a fake Cognito client: the SDK's own serializers run, and the requests are
 * answered in memory.
 */
import { describe, expect, it } from 'vitest';
import type { LoginStatus } from '../../src/contract.ts';
import { UpstreamError } from '../../src/lib/http.ts';
import {
  LIST_USERS_PAGE_SIZE,
  MISSING_SUB,
  createCustomerLogins,
  isUnsupportedUserState,
  isUsernameExists,
  loginStatusOf,
  subFilter,
} from '../../src/lib/users.ts';
import { fakeCognito, testConfig, type CognitoAnswer, type CognitoCall } from '../fixtures/fake-provider.ts';

const config = testConfig();
const poolId = config.customer.poolId;
const email = 'dana.whitfield@northwind-freight.example';
const sub = '0f8e2b4c-6a1d-4e3f-9b7a-2c5d8e1f4a6b';

function logins(respond: (call: CognitoCall) => CognitoAnswer) {
  const { client, calls } = fakeCognito(config.region, respond);
  return { logins: createCustomerLogins({ cognito: client, poolId }), calls };
}

/** A user of a ListUsers page. */
const user = (userSub: string | undefined, UserStatus: string, Enabled = true): Record<string, unknown> => ({
  Username: randomUsername(),
  Attributes: userSub === undefined ? [] : [{ Name: 'sub', Value: userSub }],
  Enabled,
  UserStatus,
});

let counter = 0;
const randomUsername = (): string => `user-${(counter += 1)}`;

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (thrown) {
    return thrown;
  }
  throw new Error('The promise did not reject.');
}

describe('loginStatusOf', () => {
  it.each<[string, boolean | undefined, string | undefined, LoginStatus]>([
    ['turned off, whatever the status', false, 'CONFIRMED', 'off'],
    ['turned off while invited', false, 'FORCE_CHANGE_PASSWORD', 'off'],
    ['invited', true, 'FORCE_CHANGE_PASSWORD', 'invited'],
    ['signed in', true, 'CONFIRMED', 'active'],
    ['reset required', true, 'RESET_REQUIRED', 'reset_required'],
    ['another status', true, 'UNCONFIRMED', 'unknown'],
    ['an unknown status', true, 'EXTERNAL_PROVIDER', 'unknown'],
    ['no status', true, undefined, 'unknown'],
    ['no Enabled field, confirmed', undefined, 'CONFIRMED', 'active'],
  ])('maps %s', (_name, Enabled, UserStatus, expected) => {
    expect(loginStatusOf({ Enabled, UserStatus: UserStatus as never })).toBe(expected);
  });
});

describe('subFilter', () => {
  it('quotes the sub', () => {
    expect(subFilter(sub)).toBe(`sub = "${sub}"`);
  });

  it('escapes quotation marks and backslashes with a backslash', () => {
    expect(subFilter('a"b\\c')).toBe('sub = "a\\"b\\\\c"');
  });
});

describe('create', () => {
  it('creates the login by email, with a verified email and an emailed invitation', async () => {
    const { logins: target, calls } = logins(() => ({
      output: { User: { Username: sub, Attributes: [{ Name: 'email', Value: email }, { Name: 'sub', Value: sub }], UserStatus: 'FORCE_CHANGE_PASSWORD', Enabled: true } },
    }));
    await expect(target.create(email)).resolves.toEqual({ sub });
    expect(calls).toEqual([
      {
        operation: 'AdminCreateUser',
        input: {
          UserPoolId: poolId,
          Username: email,
          UserAttributes: [
            { Name: 'email', Value: email },
            { Name: 'email_verified', Value: 'true' },
          ],
          DesiredDeliveryMediums: ['EMAIL'],
        },
      },
    ]);
  });

  it('keeps UsernameExistsException as the cause, which isUsernameExists recognizes', async () => {
    const { logins: target } = logins(() => ({ error: 'UsernameExistsException', message: 'An account with the given email already exists.' }));
    const thrown = await rejection(target.create(email));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('UsernameExistsException');
    expect(isUsernameExists(thrown)).toBe(true);
    expect(isUnsupportedUserState(thrown)).toBe(false);
  });

  it.each([
    ['no user', {}],
    ['a user without attributes', { User: { Username: 'x' } }],
    ['a user without a sub', { User: { Username: 'x', Attributes: [{ Name: 'email', Value: email }] } }],
    ['an empty sub', { User: { Username: 'x', Attributes: [{ Name: 'sub', Value: '' }] } }],
  ])('fails as an upstream error when Cognito answers %s', async (_name, output) => {
    const { logins: target } = logins(() => ({ output }));
    const thrown = await rejection(target.create(email));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe(MISSING_SUB);
  });
});

describe('resendInvitation', () => {
  it('sends RESEND by email', async () => {
    const { logins: target, calls } = logins(() => ({ output: { User: { Username: sub } } }));
    await expect(target.resendInvitation(email)).resolves.toBeUndefined();
    expect(calls).toEqual([
      {
        operation: 'AdminCreateUser',
        input: { UserPoolId: poolId, Username: email, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'] },
      },
    ]);
  });

  it('keeps UnsupportedUserStateException as the cause, which isUnsupportedUserState recognizes', async () => {
    const { logins: target } = logins(() => ({ error: 'UnsupportedUserStateException' }));
    const thrown = await rejection(target.resendInvitation(email));
    expect(isUnsupportedUserState(thrown)).toBe(true);
    expect(isUsernameExists(thrown)).toBe(false);
  });
});

describe('disable, enable and delete', () => {
  it.each([
    ['disable', 'AdminDisableUser'],
    ['enable', 'AdminEnableUser'],
    ['delete', 'AdminDeleteUser'],
  ] as const)('%s calls %s with the email as the username', async (method, operation) => {
    const { logins: target, calls } = logins(() => ({ output: {} }));
    await expect(target[method](email)).resolves.toBeUndefined();
    expect(calls).toEqual([{ operation, input: { UserPoolId: poolId, Username: email } }]);
  });

  it.each(['disable', 'enable', 'delete'] as const)('%s fails as an upstream error with the cause name', async (method) => {
    const { logins: target } = logins(() => ({ error: 'UserNotFoundException' }));
    const thrown = await rejection(target[method](email));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('UserNotFoundException');
    expect(isUsernameExists(thrown)).toBe(false);
    expect(isUnsupportedUserState(thrown)).toBe(false);
  });

  it('turns a network failure into an upstream error', async () => {
    const { logins: target } = logins(() => ({ throws: Object.assign(new Error('socket hang up'), { name: 'TimeoutError' }) }));
    const thrown = await rejection(target.disable(email));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('TimeoutError');
  });
});

describe('statuses', () => {
  it('reads every page, 60 users at a time, and maps each login by its sub', async () => {
    const firstPage = Array.from({ length: LIST_USERS_PAGE_SIZE }, (_, index) => user(`sub-${index}`, 'CONFIRMED'));
    const { logins: target, calls } = logins((call) => {
      if (call.input.PaginationToken === undefined) return { output: { Users: firstPage, PaginationToken: 'page-2' } };
      if (call.input.PaginationToken === 'page-2') {
        return { output: { Users: [user('sub-invited', 'FORCE_CHANGE_PASSWORD'), user('sub-off', 'CONFIRMED', false)], PaginationToken: 'page-3' } };
      }
      return { output: { Users: [user('sub-reset', 'RESET_REQUIRED'), user(undefined, 'CONFIRMED')] } };
    });
    const statuses = await target.statuses();
    expect(calls.map((call) => call.input)).toEqual([
      { UserPoolId: poolId, Limit: 60, AttributesToGet: ['sub'] },
      { UserPoolId: poolId, Limit: 60, AttributesToGet: ['sub'], PaginationToken: 'page-2' },
      { UserPoolId: poolId, Limit: 60, AttributesToGet: ['sub'], PaginationToken: 'page-3' },
    ]);
    expect(calls.every((call) => call.operation === 'ListUsers')).toBe(true);
    expect(statuses.size).toBe(LIST_USERS_PAGE_SIZE + 3);
    expect(statuses.get('sub-0')).toBe('active');
    expect(statuses.get('sub-59')).toBe('active');
    expect(statuses.get('sub-invited')).toBe('invited');
    expect(statuses.get('sub-off')).toBe('off');
    expect(statuses.get('sub-reset')).toBe('reset_required');
  });

  it('answers an empty map for a pool without users, even when a page has no Users field', async () => {
    const { logins: target } = logins(() => ({ output: {} }));
    expect((await target.statuses()).size).toBe(0);
  });

  it('fails as an upstream error when a page fails', async () => {
    const { logins: target, calls } = logins((call) =>
      call.input.PaginationToken === undefined ? { output: { Users: [user(sub, 'CONFIRMED')], PaginationToken: 'next' } } : { error: 'TooManyRequestsException' },
    );
    const thrown = await rejection(target.statuses());
    expect((thrown as UpstreamError).causeName).toBe('TooManyRequestsException');
    expect(calls).toHaveLength(2);
  });
});

describe('statusOf', () => {
  it('finds the login by an exact sub filter', async () => {
    const { logins: target, calls } = logins(() => ({ output: { Users: [user(sub, 'FORCE_CHANGE_PASSWORD')] } }));
    await expect(target.statusOf(sub)).resolves.toBe('invited');
    expect(calls).toEqual([
      { operation: 'ListUsers', input: { UserPoolId: poolId, Limit: 60, AttributesToGet: ['sub'], Filter: `sub = "${sub}"` } },
    ]);
  });

  it('answers unknown when no user matches', async () => {
    const { logins: target } = logins(() => ({ output: { Users: [] } }));
    await expect(target.statusOf(sub)).resolves.toBe('unknown');
  });

  it('answers unknown when only another sub comes back', async () => {
    const { logins: target } = logins(() => ({ output: { Users: [user('another-sub', 'CONFIRMED'), user(undefined, 'CONFIRMED')] } }));
    await expect(target.statusOf(sub)).resolves.toBe('unknown');
  });

  it('answers off for a turned-off login', async () => {
    const { logins: target } = logins(() => ({ output: { Users: [user(sub, 'CONFIRMED', false)] } }));
    await expect(target.statusOf(sub)).resolves.toBe('off');
  });

  it('fails as an upstream error when Cognito fails', async () => {
    const { logins: target } = logins(() => ({ error: 'InternalErrorException', statusCode: 500 }));
    const thrown = await rejection(target.statusOf(sub));
    expect((thrown as UpstreamError).causeName).toBe('InternalErrorException');
  });
});

describe('the predicates', () => {
  it('are false for anything but an upstream error with the cause', () => {
    for (const value of [undefined, null, 'UsernameExistsException', new Error('UsernameExistsException'), { causeName: 'UsernameExistsException' }]) {
      expect(isUsernameExists(value)).toBe(false);
      expect(isUnsupportedUserState(value)).toBe(false);
    }
    expect(isUsernameExists(new UpstreamError('UsernameExistsException'))).toBe(true);
    expect(isUnsupportedUserState(new UpstreamError('UnsupportedUserStateException'))).toBe(true);
  });
});
