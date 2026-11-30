import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG_VARIABLES, readConfig } from '../../api/src/config.ts';
import { CATCH_ALL_FUNCTION, CATCH_ALL_ROUTE_KEYS, routes } from '../../api/src/routes.ts';
import { SITE_ENV_NAMES, readSharedEnv, type SiteEnvName } from '../../src/lib/site-env.ts';
import { TEMPLATE_NAMES } from '../lib/render.ts';
import {
  identityStatements,
  list,
  loadTemplates,
  resolveSubs,
  resource,
  resources,
  resourcesOfType,
  statementsOf,
  type EnvTemplates,
  type Json,
} from './cfn-yaml.ts';

let rendered: Record<SiteEnvName, EnvTemplates>;
beforeAll(async () => {
  rendered = await loadTemplates();
});

const { region } = readSharedEnv();
const stackPolicy = JSON.parse(readFileSync(new URL('../stack-policy.json', import.meta.url), 'utf8'));
const ALERT_TOPIC = { 'Fn::ImportValue': 'site-bootstrap-AlertTopicArn' };
const FUNCTIONS = {
  AuthFunction: { name: 'auth', role: 'AuthRole', logGroup: 'AuthLogGroup' },
  CustomerFunction: { name: 'customer', role: 'CustomerRole', logGroup: 'CustomerLogGroup' },
  AdminFunction: { name: 'admin', role: 'AdminRole', logGroup: 'AdminLogGroup' },
} as const;
const WRITE_ACTIONS = ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem'];
const TABLE_ARN = { 'Fn::Sub': 'arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/${Table}' };
const INDEX_ARN = { 'Fn::Sub': 'arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/${Table}/index/gsi1' };

/** The partitions a DynamoDB statement names through dynamodb:LeadingKeys. */
const leadingKeys = (statement: { condition: Json }): string[] =>
  list<string>(statement.condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']);

/** Each of the actions on each of the partitions, as "action partition" pairs. */
const pairs = (actions: string[], partitions: string[]): string[] =>
  actions.flatMap((action) => partitions.map((partition) => `dynamodb:${action} ${partition}`));

/** The item access of section 8.4, as "action partition" pairs; "index/gsi1" is the Query on the index. */
const ITEM_ACCESS: Record<string, string[]> = {
  AuthRole: [
    ...pairs(['GetItem'], ['SESSION#*', 'LOGINSTATE#*', 'LOGIN#*', 'CUSTOMER#*', 'ADMIN#*']),
    ...pairs(['PutItem', 'UpdateItem', 'DeleteItem'], ['SESSION#*', 'LOGINSTATE#*']),
  ],
  CustomerRole: [
    ...pairs(['GetItem'], ['CUSTOMER#*', 'SESSION#*']),
    ...pairs(['Query'], ['CUSTOMER#*']),
    ...pairs(['UpdateItem', 'DeleteItem'], ['SESSION#*']),
  ],
  AdminRole: [
    ...pairs(['GetItem'], ['CUSTOMER#*', 'SESSION#*', 'ADMIN#*']),
    ...pairs(['Query'], ['CUSTOMER#*']),
    ...pairs(['PutItem'], ['CUSTOMER#*', 'LOGIN#*']),
    ...pairs(['UpdateItem', 'DeleteItem'], ['CUSTOMER#*', 'SESSION#*']),
    ...pairs(['Query'], ['index/gsi1']),
  ],
};

const same = (a: Json, b: Json): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The settings of both sign-in pages, and the read of Cognito's merged defaults they were copied from (D38). */
const BRANDING_SETTINGS: Json = JSON.parse(readFileSync(new URL('../branding/settings.json', import.meta.url), 'utf8'));
const COGNITO_DEFAULTS: Json = JSON.parse(
  readFileSync(new URL('../branding/cognito-defaults.json', import.meta.url), 'utf8'),
);

/** The shop's mark, the site's icon. */
const MARK = readFileSync(new URL('../../public/favicon.svg', import.meta.url));

/**
 * The rule that answers a path with no file with status 404 and the app's own
 * /404.html (section 8.4, D43): a 404 rewrite, "404-200", never the "404"
 * redirect, which answers with a 302 to /404.html.
 */
const NOT_FOUND = { Source: '/<*>', Target: '/404.html', Status: '404-200' };

/** One Amplify custom header, as the custom-header YAML reads. */
const header = (key: string, value: string) => ({ key, value });

/**
 * An app's custom headers of section 8.4, read from the custom-header YAML,
 * with `robots` as the X-Robots-Tag of every path.
 */
const customHeaders = (robots: string) => ({
  customHeaders: [
    {
      pattern: '**',
      headers: [
        header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains'),
        header('X-Content-Type-Options', 'nosniff'),
        header('X-Frame-Options', 'DENY'),
        header('Content-Security-Policy', "frame-ancestors 'none'"),
        header('Referrer-Policy', 'strict-origin-when-cross-origin'),
        header('X-Robots-Tag', robots),
      ],
    },
    { pattern: '_astro/**', headers: [header('Cache-Control', 'public, max-age=31536000, immutable')] },
  ],
});

describe.each(SITE_ENV_NAMES)('app.yaml of %s', (envName) => {
  const doc = () => rendered[envName].templates.app.doc;
  const env = () => rendered[envName].env;
  const props = (id: string) => resource(doc(), id).Properties;

  it('is a SAM template without parameters', () => {
    expect(doc().Transform).toBe('AWS::Serverless-2016-10-31');
    expect(doc().Parameters).toBeUndefined();
  });

  it('gives the functions exactly the variables api/src/config.ts reads, and they pass its checks', () => {
    const globals = doc().Globals.Function;
    expect(globals).toMatchObject({ Runtime: 'nodejs24.x', Architectures: ['arm64'], MemorySize: 512, Timeout: 10 });
    const variables = globals.Environment.Variables;
    expect(Object.keys(variables).sort()).toEqual(CONFIG_VARIABLES.filter((name) => name !== 'AWS_REGION').sort());
    expect(variables).toMatchObject({
      TABLE_NAME: 'site-data',
      RECEIPTS_BUCKET: { 'Fn::Sub': 'site-receipts-${AWS::AccountId}' },
      PORTAL_ORIGIN: `https://${env().portalDomain}`,
      ADMIN_ORIGIN: `https://${env().adminDomain}`,
      API_ORIGIN: `https://${env().apiDomain}`,
      CUSTOMER_POOL_ID: { Ref: 'CustomerUserPool' },
      CUSTOMER_CLIENT_ID: { Ref: 'CustomerClient' },
      CUSTOMER_LOGIN_DOMAIN: env().customerLoginDomain,
      ADMIN_POOL_ID: { Ref: 'AdminUserPool' },
      ADMIN_CLIENT_ID: { Ref: 'AdminClient' },
      ADMIN_LOGIN_DOMAIN: env().adminLoginDomain,
    });
    expect(variables).not.toHaveProperty('SITE_ORIGIN');
    const deployed: Record<string, string> = { AWS_REGION: region };
    for (const [name, value] of Object.entries<Json>(variables)) {
      if (value?.Ref?.endsWith('UserPool')) deployed[name] = `${region}_ExAmPlE`;
      else if (value?.Ref?.endsWith('Client')) deployed[name] = '1example23456789';
      else deployed[name] = resolveSubs(value, doc(), env().accountId, region);
    }
    const config = readConfig(deployed);
    expect(config.receiptsBucket).toBe(`site-receipts-${env().accountId}`);
    // The API sends people to the custom sign-in hosts, the Domain of each
    // pool's login domain in site-login (section 8.1).
    expect(config.customer.loginDomain).toBe(env().customerLoginDomain);
    expect(config.admin.loginDomain).toBe(env().adminLoginDomain);
  });

  it('sets up both user pools as section 8.4 says', () => {
    const customer = props('CustomerUserPool');
    const admin = props('AdminUserPool');
    for (const pool of [customer, admin]) {
      expect(pool.UserPoolTier).toBe('ESSENTIALS');
      expect(pool.UsernameAttributes).toEqual(['email']);
      expect(pool.UsernameConfiguration).toEqual({ CaseSensitive: false });
      expect(pool.AdminCreateUserConfig.AllowAdminCreateUserOnly).toBe(true);
      expect(pool.AccountRecoverySetting).toEqual({ RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }] });
      expect(pool.EmailConfiguration).toMatchObject({
        EmailSendingAccount: 'DEVELOPER',
        SourceArn: { 'Fn::ImportValue': 'site-identity-EmailIdentityArn' },
      });
      expect(pool.DeletionProtection).toBe('ACTIVE');
    }
    expect(customer.UserPoolName).toBe('site-customers');
    expect(admin.UserPoolName).toBe('site-admins');
    expect(customer.MfaConfiguration).toBe('OFF');
    expect(customer.EnabledMfas).toBeUndefined();
    expect(admin.MfaConfiguration).toBe('ON');
    expect(admin.EnabledMfas).toEqual(['SOFTWARE_TOKEN_MFA']);
    const noRules = { RequireLowercase: false, RequireNumbers: false, RequireSymbols: false, RequireUppercase: false };
    expect(customer.Policies.PasswordPolicy).toEqual({ MinimumLength: 15, ...noRules, TemporaryPasswordValidityDays: 7 });
    expect(admin.Policies.PasswordPolicy).toEqual({ MinimumLength: 8, ...noRules, TemporaryPasswordValidityDays: 7 });
  });

  it('gives each pool its client and branding, and no login domain: those are in site-login', () => {
    expect(resourcesOfType(doc(), 'AWS::Cognito::UserPoolDomain')).toEqual([]);
    expect(rendered[envName].templates.app.text).not.toContain('amazoncognito.com');
    for (const [kind, origin] of [
      ['Customer', `https://${env().portalDomain}`],
      ['Admin', `https://${env().adminDomain}`],
    ] as const) {
      const pool = { Ref: `${kind}UserPool` };
      // Every property, so any added one fails: the access and ID tokens keep
      // their 60-minute default, and the client has no name.
      expect(props(`${kind}Client`)).toEqual({
        UserPoolId: pool,
        GenerateSecret: true,
        AllowedOAuthFlowsUserPoolClient: true,
        AllowedOAuthFlows: ['code'],
        AllowedOAuthScopes: ['openid', 'email'],
        SupportedIdentityProviders: ['COGNITO'],
        CallbackURLs: [`https://${env().apiDomain}/api/auth/${kind.toLowerCase()}/callback`],
        LogoutURLs: [`${origin}/signed-out/`, `${origin}/signed-out/no-access/`],
        ExplicitAuthFlows: ['ALLOW_USER_SRP_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'],
        PreventUserExistenceErrors: 'ENABLED',
        EnableTokenRevocation: true,
        RefreshTokenValidity: 60,
        TokenValidityUnits: { RefreshToken: 'minutes' },
        ReadAttributes: ['email', 'email_verified'],
      });
      // Every property: the shop's settings and its mark as the form logo and
      // the favicon (D38), on the client of the pool's own app.
      expect(props(`${kind}Branding`)).toEqual({
        UserPoolId: pool,
        ClientId: { Ref: `${kind}Client` },
        UseCognitoProvidedValues: false,
        Settings: BRANDING_SETTINGS,
        Assets: ['FORM_LOGO', 'FAVICON_SVG'].map((Category) => ({
          Category,
          ColorMode: 'DYNAMIC',
          Extension: 'SVG',
          Bytes: MARK.toString('base64'),
        })),
      });
    }
  });

  it('keeps the table of section 3.1', () => {
    const table = props('Table');
    // Every property, so any added one (a stream, a second index) fails.
    expect(table).toEqual({
      TableName: 'site-data',
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: expect.any(Array),
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'gsi1',
          KeySchema: [
            { AttributeName: 'gsi1pk', KeyType: 'HASH' },
            { AttributeName: 'gsi1sk', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      DeletionProtectionEnabled: true,
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    const byName = (a: Json, b: Json) => String(a.AttributeName).localeCompare(String(b.AttributeName));
    expect([...table.AttributeDefinitions].sort(byName)).toEqual(
      ['gsi1pk', 'gsi1sk', 'pk', 'sk'].map((name) => ({ AttributeName: name, AttributeType: 'S' })),
    );
  });

  it('keeps the receipts bucket of section 3.2: private, versioned, old versions expire, no CORS', () => {
    const bucket = props('ReceiptsBucket');
    expect(bucket.BucketName).toEqual({ 'Fn::Sub': 'site-receipts-${AWS::AccountId}' });
    expect(bucket.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });
    expect(bucket.OwnershipControls).toEqual({ Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] });
    expect(bucket.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
    ]);
    expect(bucket.VersioningConfiguration).toEqual({ Status: 'Enabled' });
    expect(bucket.LifecycleConfiguration.Rules).toEqual([
      {
        Id: 'receipts-old-versions',
        Status: 'Enabled',
        Prefix: 'receipts/',
        NoncurrentVersionExpiration: { NoncurrentDays: 30 },
        ExpiredObjectDeleteMarker: true,
      },
    ]);
    expect(bucket.CorsConfiguration).toBeUndefined();

    const policy = props('ReceiptsBucketPolicy');
    expect(policy.Bucket).toEqual({ Ref: 'ReceiptsBucket' });
    const [plainHttp, oldSignatures, ...rest] = statementsOf(policy.PolicyDocument);
    expect(rest).toEqual([]);
    expect(plainHttp?.raw).toMatchObject({
      Effect: 'Deny',
      Principal: '*',
      Action: 's3:*',
      Condition: { Bool: { 'aws:SecureTransport': 'false' } },
    });
    expect(plainHttp?.resources).toEqual([
      { 'Fn::Sub': 'arn:aws:s3:::${ReceiptsBucket}' },
      { 'Fn::Sub': 'arn:aws:s3:::${ReceiptsBucket}/*' },
    ]);
    expect(oldSignatures?.raw).toMatchObject({
      Effect: 'Deny',
      Principal: '*',
      Action: 's3:*',
      Resource: { 'Fn::Sub': 'arn:aws:s3:::${ReceiptsBucket}/*' },
      Condition: { NumericGreaterThan: { 's3:signatureAge': 600000 } },
    });
  });

  it('retains the data, and the stack policy names resources that exist', () => {
    for (const id of ['Table', 'ReceiptsBucket', 'CustomerUserPool', 'AdminUserPool']) {
      expect(resource(doc(), id), id).toMatchObject({ DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
    }
    const [allow, deny, ...rest] = stackPolicy.Statement;
    expect(rest).toEqual([]);
    expect(allow).toEqual({ Effect: 'Allow', Action: 'Update:*', Principal: '*', Resource: '*' });
    expect(deny).toMatchObject({ Effect: 'Deny', Action: ['Update:Replace', 'Update:Delete'], Principal: '*' });
    const ids = deny.Resource.map((name: string) => name.replace(/^LogicalResourceId\//, ''));
    expect(ids).toEqual(['Table', 'ReceiptsBucket', 'CustomerUserPool', 'AdminUserPool']);
    for (const id of ids) expect(doc().Resources[id], id).toBeDefined();
  });

  it('serves the API on its own host only, with CORS for the two app origins and the throttles', () => {
    const api = props('HttpApi');
    expect(resource(doc(), 'HttpApi').Type).toBe('AWS::Serverless::HttpApi');
    expect(api.DefinitionBody).toEqual({ openapi: '3.0.1', info: { title: 'site-app', version: '1' }, paths: {} });
    expect(api.DisableExecuteApiEndpoint).toBe(true);
    expect(api.CorsConfiguration).toEqual({
      AllowOrigins: [`https://${env().portalDomain}`, `https://${env().adminDomain}`],
      AllowCredentials: true,
      AllowHeaders: ['x-portal-request', 'content-type'],
      AllowMethods: ['GET', 'POST', 'DELETE'],
      MaxAge: 600,
    });
    expect(api.CorsConfiguration.AllowOrigins).not.toContain(`https://${env().siteDomain}`);
    expect(api.Domain).toEqual({
      DomainName: env().apiDomain,
      CertificateArn: { 'Fn::ImportValue': 'site-identity-CertificateArn' },
      EndpointConfiguration: 'REGIONAL',
      SecurityPolicy: 'TLS_1_2',
    });
    expect(api.DefaultRouteSettings).toEqual({ ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 });
    // The upload route and each catch-all route have their own throttle of 1
    // a second with a burst of 2, below the default.
    expect(api.RouteSettings).toEqual({
      'POST /api/admin/customers/{customerId}/receipts': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'GET /{proxy+}': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'POST /{proxy+}': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'PUT /{proxy+}': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'PATCH /{proxy+}': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'DELETE /{proxy+}': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'HEAD /{proxy+}': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
    });
    expect(Object.keys(api.RouteSettings).slice(1)).toEqual(CATCH_ALL_ROUTE_KEYS);
  });

  it('hosts the site and the two apps on Amplify apps with no Git provider, the rules and the headers of section 8.4', () => {
    const portal = `https://${env().portalDomain}`;
    const admin = `https://${env().adminDomain}`;
    const moved = (source: string, target: string) => ({ Source: source, Target: target, Status: '301' });
    const apps = {
      AmplifyApp: {
        name: 'site',
        branch: 'AmplifyBranch',
        rules: [
          ...(envName === 'msp-prod' ? [moved('https://www.mspfleetservice.com', 'https://mspfleetservice.com')] : []),
          moved('/portal', `${portal}/`),
          moved('/portal/<*>', `${portal}/<*>`),
          moved('/admin', `${admin}/`),
          moved('/admin/<*>', `${admin}/<*>`),
          moved('/signed-out', `${portal}/signed-out/`),
          moved('/signed-out/<*>', `${portal}/signed-out/<*>`),
          NOT_FOUND,
        ],
        // Not published until the owner says so, in both environments.
        robots: 'noindex, nofollow',
      },
      PortalApp: { name: 'portal', branch: 'PortalBranch', rules: [NOT_FOUND], robots: 'noindex' },
      AdminApp: { name: 'admin', branch: 'AdminBranch', rules: [NOT_FOUND], robots: 'noindex' },
    };
    expect(resourcesOfType(doc(), 'AWS::Amplify::App').map(([id]) => id)).toEqual(Object.keys(apps));
    expect(resourcesOfType(doc(), 'AWS::Amplify::Branch').map(([id]) => id)).toEqual(
      Object.values(apps).map((app) => app.branch),
    );
    for (const [id, app] of Object.entries(apps)) {
      const properties = props(id);
      // Every property, so any added one fails: no Repository, AccessToken or
      // OauthToken (no Git provider), no BasicAuthConfig, no build settings, no
      // environment variables, no service role and no automatic branches.
      expect(properties, id).toEqual({
        Name: app.name,
        Platform: 'WEB',
        CustomRules: app.rules,
        CustomHeaders: expect.any(String),
      });
      expect(parse(properties.CustomHeaders), id).toEqual(customHeaders(app.robots));
      expect(props(app.branch), app.branch).toEqual({
        AppId: { 'Fn::GetAtt': [id, 'AppId'] },
        BranchName: 'main',
        Stage: 'PRODUCTION',
      });
    }
  });

  /** Every HttpApi event of the three functions, with the function it is on. */
  const httpEvents = () =>
    Object.entries(FUNCTIONS).flatMap(([id, fn]) =>
      Object.entries<Json>(props(id).Events).map(([name, event]) => ({ id, name, fn: fn.name, event })),
    );

  it('routes exactly the rows of api/src/routes.ts and the six catch-all routes to the three functions', () => {
    const events = httpEvents().map(({ fn, event }) => {
      expect(event.Type).toBe('HttpApi');
      // ApiId, Method and Path and nothing else: an event with no Path and no
      // Method would be the API's $default route
      // (https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-property-function-httpapi.html).
      expect(event.Properties).toEqual({ ApiId: { Ref: 'HttpApi' }, Method: expect.any(String), Path: expect.any(String) });
      return `${event.Properties.Method} ${event.Properties.Path} ${fn}`;
    });
    const catchAll = CATCH_ALL_ROUTE_KEYS.map((key) => `${key} ${CATCH_ALL_FUNCTION}`);
    expect(events.sort()).toEqual([...routes.map((route) => `${route.method} ${route.path} ${route.function}`), ...catchAll].sort());
    expect(resourcesOfType(doc(), 'AWS::Serverless::Function').map(([id]) => id).sort()).toEqual(
      Object.keys(FUNCTIONS).sort(),
    );
    expect(resourcesOfType(doc(), 'AWS::ApiGatewayV2::Route')).toEqual([]);
  });

  it('puts the six catch-all routes, GET, POST, PUT, PATCH, DELETE and HEAD on /{proxy+}, on the auth function only', () => {
    const greedy = httpEvents().filter(({ event }) => String(event.Properties.Path).includes('+'));
    expect(greedy.map(({ id, name, event }) => [id, name, event.Properties.Method, event.Properties.Path])).toEqual([
      ['AuthFunction', 'CatchAllGet', 'GET', '/{proxy+}'],
      ['AuthFunction', 'CatchAllPost', 'POST', '/{proxy+}'],
      ['AuthFunction', 'CatchAllPut', 'PUT', '/{proxy+}'],
      ['AuthFunction', 'CatchAllPatch', 'PATCH', '/{proxy+}'],
      ['AuthFunction', 'CatchAllDelete', 'DELETE', '/{proxy+}'],
      ['AuthFunction', 'CatchAllHead', 'HEAD', '/{proxy+}'],
    ]);
    expect(CATCH_ALL_FUNCTION).toBe(FUNCTIONS.AuthFunction.name);
  });

  it('has no event of any function for OPTIONS, ANY or $default, so API Gateway answers every CORS preflight itself', () => {
    // "API Gateway automatically sends a response to preflight OPTIONS
    // requests, even if there isn't an OPTIONS route configured for your API",
    // and the $default route and an ANY route take OPTIONS requests too
    // (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html,
    // https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-routes.html).
    for (const { id, name, event } of httpEvents()) {
      const method = String(event.Properties?.Method).toUpperCase();
      expect(['OPTIONS', 'ANY'], `${id}.${name}`).not.toContain(method);
      expect(event.Properties?.Path, `${id}.${name}`).toEqual(expect.stringMatching(/^\//));
      expect(event.Properties?.Method, `${id}.${name}`).toEqual(expect.stringMatching(/^[A-Z]+$/));
    }
    expect(JSON.stringify(doc())).not.toMatch(/"\$default"|x-amazon-apigateway-any-method|"options"|"OPTIONS"|"ANY"|"any"/);
  });

  it('bundles each function from api/dist with its own role and a log group that keeps 90 days', () => {
    for (const [id, fn] of Object.entries(FUNCTIONS)) {
      expect(props(id)).toMatchObject({
        FunctionName: `site-app-${fn.name}`,
        CodeUri: `../../../api/dist/${fn.name}/`,
        Handler: 'index.handler',
        Role: { 'Fn::GetAtt': [fn.role, 'Arn'] },
        LoggingConfig: { LogGroup: { Ref: fn.logGroup } },
      });
      expect(props(fn.logGroup)).toEqual({ LogGroupName: `/aws/lambda/site-app-${fn.name}`, RetentionInDays: 90 });
    }
    expect(resourcesOfType(doc(), 'AWS::Logs::LogGroup')).toHaveLength(3);
  });

  it('bounds each function role and scopes each statement to the stack resources', () => {
    // No separate policy resource attaches more to a role: the three roles are the only IAM resources.
    expect(
      resources(doc())
        .filter(([, res]) => String(res.Type).startsWith('AWS::IAM::'))
        .map(([id]) => id)
        .sort(),
    ).toEqual(Object.values(FUNCTIONS).map((fn) => fn.role).sort());
    const boundary = identityStatements(resource(rendered[envName].templates.bootstrap.doc, 'AppBoundary'));
    const bounded = new Set(boundary.flatMap((statement) => statement.actions));
    for (const [, fn] of Object.entries(FUNCTIONS)) {
      const role = resource(doc(), fn.role);
      expect(role.Properties.RoleName).toBe(`site-app-${fn.name}-role`);
      expect(role.Properties.PermissionsBoundary).toEqual({
        'Fn::Sub': 'arn:aws:iam::${AWS::AccountId}:policy/site-app-boundary',
      });
      expect(role.Properties.AssumeRolePolicyDocument.Statement).toEqual([
        { Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' },
      ]);
      expect(role.Properties.Policies).toHaveLength(1);
      // The one inline policy is all a role holds: a managed policy would add to it.
      expect(Object.keys(role.Properties).sort(), fn.role).toEqual([
        'AssumeRolePolicyDocument',
        'PermissionsBoundary',
        'Policies',
        'RoleName',
      ]);
      for (const statement of identityStatements(role)) {
        // Only Action and Resource name what a statement grants: a NotAction
        // or NotResource statement grants all but its list, which the other
        // checks here and below read as granting nothing.
        expect(
          Object.keys(statement.raw).filter((key) => !['Sid', 'Effect', 'Action', 'Resource', 'Condition'].includes(key)),
          `${fn.role} ${statement.sid}`,
        ).toEqual([]);
        expect(statement.effect).toBe('Allow');
        for (const target of statement.resources) expect(target, fn.role).not.toBe('*');
        for (const action of statement.actions) expect(bounded.has(action), `${fn.role} ${action}`).toBe(true);
        expect(statement.actions).not.toContain('s3:DeleteObjectVersion');
        expect(statement.actions).not.toContain('s3:ListBucket');
      }
      const logs = identityStatements(role).filter((statement) => statement.actions.some((a) => a.startsWith('logs:')));
      expect(logs.map((statement) => [statement.actions, statement.resources])).toEqual([
        [
          ['logs:CreateLogStream', 'logs:PutLogEvents'],
          [{ 'Fn::Sub': `arn:aws:logs:\${AWS::Region}:\${AWS::AccountId}:log-group:\${${fn.logGroup}}:*` }],
        ],
      ]);
    }
  });

  it('names the partitions of every DynamoDB statement but the one index Query', () => {
    const unconditioned: string[] = [];
    for (const [, fn] of Object.entries(FUNCTIONS)) {
      for (const statement of identityStatements(resource(doc(), fn.role))) {
        if (!statement.actions.some((action) => action.startsWith('dynamodb:'))) continue;
        if (statement.resources.length === 1 && same(statement.resources[0], INDEX_ARN)) {
          expect(statement.actions).toEqual(['dynamodb:Query']);
          expect(statement.condition).toBeUndefined();
          unconditioned.push(fn.name);
          continue;
        }
        expect(statement.resources).toEqual([TABLE_ARN]);
        expect(leadingKeys(statement).length, `${fn.role} ${statement.sid}`).toBeGreaterThan(0);
        expect(statement.condition.Null).toEqual({ 'dynamodb:LeadingKeys': 'false' });
      }
    }
    expect(unconditioned).toEqual(['admin']);
  });

  it('gives each role exactly the item actions on exactly the partitions of section 8.4', () => {
    // Each DynamoDB action of each Allow statement, paired with each
    // partition its LeadingKeys name, or "index/gsi1" for the index ARN. A
    // table statement without LeadingKeys, any other resource, or a
    // statement with NotAction or NotResource gives a pair that section 8.4
    // never lists, so it fails too.
    const access = (role: string): string[] =>
      identityStatements(resource(doc(), role))
        .filter((statement) => statement.effect === 'Allow')
        .flatMap((statement) => {
          const inverted = ['NotAction', 'NotResource'].filter((key) => key in statement.raw);
          if (inverted.length > 0) return [`${inverted.join('+')} ${statement.sid}`];
          const actions = statement.actions.filter((action) => action.toLowerCase().startsWith('dynamodb:'));
          const partitions = statement.resources.flatMap((target): string[] => {
            if (same(target, INDEX_ARN)) return ['index/gsi1'];
            if (!same(target, TABLE_ARN)) return [JSON.stringify(target)];
            const keys = leadingKeys(statement);
            return keys.length > 0 ? keys : ['(any partition)'];
          });
          return actions.flatMap((action) => partitions.map((partition) => `${action} ${partition}`));
        })
        .sort();
    for (const [role, expected] of Object.entries(ITEM_ACCESS)) {
      expect(access(role), role).toEqual([...expected].sort());
    }
  });

  it('lets each role write only its own partitions, and none write ADMIN# items', () => {
    const writes = (role: string): string[] =>
      identityStatements(resource(doc(), role))
        .filter((statement) => statement.actions.some((action) => WRITE_ACTIONS.includes(action)))
        .flatMap(leadingKeys);
    expect(new Set(writes('AuthRole'))).toEqual(new Set(['SESSION#*', 'LOGINSTATE#*']));
    expect(new Set(writes('CustomerRole'))).toEqual(new Set(['SESSION#*']));
    expect(new Set(writes('AdminRole'))).toEqual(new Set(['CUSTOMER#*', 'LOGIN#*', 'SESSION#*']));
    for (const role of ['AuthRole', 'CustomerRole', 'AdminRole']) {
      expect(writes(role).some((key) => key.startsWith('ADMIN#')), role).toBe(false);
    }
  });

  it('gives the user pool and receipt actions only where section 8.4 does', () => {
    const actionsOn = (role: string, prefix: string) =>
      identityStatements(resource(doc(), role))
        .filter((statement) => statement.actions.some((action) => action.startsWith(prefix)))
        .map((statement) => [statement.actions.sort(), statement.resources]);
    const receipts = [{ 'Fn::Sub': 'arn:aws:s3:::${ReceiptsBucket}/receipts/*' }];
    const customerPool = { 'Fn::GetAtt': ['CustomerUserPool', 'Arn'] };
    const adminPool = { 'Fn::GetAtt': ['AdminUserPool', 'Arn'] };
    expect(actionsOn('AuthRole', 'cognito-idp:')).toEqual([[['cognito-idp:DescribeUserPoolClient'], [customerPool, adminPool]]]);
    expect(actionsOn('AuthRole', 's3:')).toEqual([]);
    expect(actionsOn('CustomerRole', 'cognito-idp:')).toEqual([]);
    expect(actionsOn('CustomerRole', 's3:')).toEqual([[['s3:GetObject'], receipts]]);
    expect(actionsOn('AdminRole', 'cognito-idp:')).toEqual([
      [
        [
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminDeleteUser',
          'cognito-idp:AdminDisableUser',
          'cognito-idp:AdminEnableUser',
          'cognito-idp:ListUsers',
        ],
        [customerPool],
      ],
    ]);
    expect(actionsOn('AdminRole', 's3:')).toEqual([[['s3:DeleteObject', 's3:GetObject', 's3:PutObject'], receipts]]);
  });

  it('raises the four alarms of section 8.4 on the alert topic', () => {
    const alarms = Object.fromEntries(
      resourcesOfType(doc(), 'AWS::CloudWatch::Alarm').map(([, alarm]) => [alarm.Properties.AlarmName, alarm.Properties]),
    );
    const common = {
      Statistic: 'Sum',
      Period: 300,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      TreatMissingData: 'notBreaching',
      AlarmActions: [ALERT_TOPIC],
      OKActions: [ALERT_TOPIC],
    };
    const api = [{ Name: 'ApiId', Value: { Ref: 'HttpApi' } }];
    expect(alarms).toEqual({
      'site-app-server-errors': { ...common, AlarmName: 'site-app-server-errors', Namespace: 'SiteApp', MetricName: 'ServerErrors', Threshold: 1 },
      'site-app-api-5xx': {
        ...common,
        AlarmName: 'site-app-api-5xx',
        Namespace: 'AWS/ApiGateway',
        MetricName: '5xx',
        Dimensions: api,
        Threshold: 1,
      },
      'site-app-api-flood': {
        ...common,
        AlarmName: 'site-app-api-flood',
        Namespace: 'AWS/ApiGateway',
        MetricName: 'Count',
        Dimensions: api,
        Threshold: 300,
      },
      'site-app-site-bytes': {
        ...common,
        AlarmName: 'site-app-site-bytes',
        Namespace: 'AWS/AmplifyHosting',
        MetricName: 'BytesDownloaded',
        Dimensions: [{ Name: 'App', Value: { 'Fn::GetAtt': ['AmplifyApp', 'AppId'] } }],
        Threshold: 100000000,
      },
    });
  });

  it('exports the three app IDs and the two pool IDs, and outputs what section 8.4 lists', () => {
    expect(doc().Outputs).toEqual({
      AppId: { Value: { 'Fn::GetAtt': ['AmplifyApp', 'AppId'] }, Export: { Name: 'site-app-AppId' } },
      PortalAppId: { Value: { 'Fn::GetAtt': ['PortalApp', 'AppId'] }, Export: { Name: 'site-app-PortalAppId' } },
      AdminAppId: { Value: { 'Fn::GetAtt': ['AdminApp', 'AppId'] }, Export: { Name: 'site-app-AdminAppId' } },
      DefaultDomain: { Value: { 'Fn::GetAtt': ['AmplifyApp', 'DefaultDomain'] } },
      CustomerUserPoolId: { Value: { Ref: 'CustomerUserPool' }, Export: { Name: 'site-app-CustomerUserPoolId' } },
      AdminUserPoolId: { Value: { Ref: 'AdminUserPool' }, Export: { Name: 'site-app-AdminUserPoolId' } },
      HttpApiId: { Value: { Ref: 'HttpApi' } },
    });
  });
});

/** DESIGN.md's color tokens that have a hex value, written as Cognito writes a color: lower-case rrggbbaa. */
const DESIGN_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(
    parse(readFileSync(new URL('../../DESIGN.md', import.meta.url), 'utf8').split(/^---$/m)[1] as string)
      .colors as Record<string, string>,
  )
    .filter(([, value]) => /^#[0-9A-Fa-f]{6}$/.test(value))
    .map(([name, value]) => [name, `${value.slice(1).toLowerCase()}ff`]),
);

/**
 * The settings the shop changes from Cognito's defaults, each with the
 * DESIGN.md token it takes (section 6.3): the primary button black with white
 * words, the links ink and the focus black on the light page; the mirror,
 * white, on the dark one, as --focus is white on a dark band. The light page
 * ground is steel, so the white form stands on it as a white panel stands on
 * the site's steel band; the dark ground stays Cognito's.
 */
const SHOP_COLORS: Record<string, string> = {
  'components.pageBackground.lightMode.color': 'steel',
  'components.primaryButton.lightMode.defaults.backgroundColor': 'black',
  'components.primaryButton.lightMode.hover.backgroundColor': 'black',
  'components.primaryButton.lightMode.active.backgroundColor': 'black',
  'components.primaryButton.darkMode.defaults.backgroundColor': 'white',
  'components.primaryButton.darkMode.defaults.textColor': 'black',
  'components.primaryButton.darkMode.hover.backgroundColor': 'white',
  'components.primaryButton.darkMode.hover.textColor': 'black',
  'components.primaryButton.darkMode.active.backgroundColor': 'white',
  'components.primaryButton.darkMode.active.textColor': 'black',
  'componentClasses.link.lightMode.defaults.textColor': 'ink',
  'componentClasses.link.lightMode.hover.textColor': 'ink',
  'componentClasses.link.darkMode.defaults.textColor': 'white',
  'componentClasses.link.darkMode.hover.textColor': 'white',
  'componentClasses.focusState.lightMode.borderColor': 'black',
  'componentClasses.focusState.darkMode.borderColor': 'white',
};

/**
 * The changes that are not colors: Cognito's defaults hide the form logo, and
 * D38 shows the mark there; and none of Cognito's own pictures shows: not its
 * picture behind the form (the ground is a color), not its graphics on the
 * form's steps, and not its ICO favicon beside the shop's SVG mark.
 */
const SHOP_SWITCHES: Record<string, Json> = {
  'components.form.logo.enabled': true,
  'components.pageBackground.image.enabled': false,
  'categories.form.displayGraphics': false,
  'components.favicon.enabledTypes': ['SVG'],
};

/** Every leaf of a settings object by its dotted path; a list is one leaf. */
function leaves(value: Json, path = ''): [string, Json][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [[path, value]];
  return Object.entries(value).flatMap(([key, entry]) => leaves(entry, path === '' ? key : `${path}.${key}`));
}

/** The value at a dotted path of the settings, or undefined when the path is not there. */
const valueAt = (path: string): Json => path.split('.').reduce<Json>((node, key) => node?.[key], BRANDING_SETTINGS);

/** The color at a dotted path of the settings; fails the test when the path is not there. */
function setting(path: string): string {
  const value = valueAt(path);
  expect(value, path).toBeTypeOf('string');
  return value;
}

/**
 * The switches that keep each of Cognito's default pictures off the sign-in
 * pages, by asset category: each must be false. The header and the footer,
 * with their logos and backgrounds, are off in Cognito's defaults; the
 * picture behind the form and the graphics on the form's steps are switched
 * off by the shop (SHOP_SWITCHES).
 */
const PICTURE_SWITCHES: Record<string, string[]> = {
  PAGE_BACKGROUND: ['components.pageBackground.image.enabled'],
  FORM_BACKGROUND: ['components.form.backgroundImage.enabled'],
  PAGE_HEADER_BACKGROUND: ['categories.global.pageHeader.enabled', 'components.pageHeader.backgroundImage.enabled'],
  PAGE_HEADER_LOGO: ['categories.global.pageHeader.enabled', 'components.pageHeader.logo.enabled'],
  PAGE_FOOTER_BACKGROUND: ['categories.global.pageFooter.enabled', 'components.pageFooter.backgroundImage.enabled'],
  PAGE_FOOTER_LOGO: ['categories.global.pageFooter.enabled', 'components.pageFooter.logo.enabled'],
  EMAIL_GRAPHIC: ['categories.form.displayGraphics'],
  SMS_GRAPHIC: ['categories.form.displayGraphics'],
  AUTH_APP_GRAPHIC: ['categories.form.displayGraphics'],
  PASSWORD_GRAPHIC: ['categories.form.displayGraphics'],
  PASSKEY_GRAPHIC: ['categories.form.displayGraphics'],
};

/** WCAG 2.2 relative luminance of an opaque rrggbbaa color. */
function luminance(color: string): number {
  expect(color, 'an opaque rrggbbaa color').toMatch(/^[0-9a-f]{6}ff$/);
  const [r, g, b] = [0, 2, 4]
    .map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.2 contrast ratio of two opaque colors. */
function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

const MODES = ['lightMode', 'darkMode'] as const;
const BUTTON_STATES = ['defaults', 'hover', 'active'] as const;
const LINK_STATES = ['defaults', 'hover'] as const;
/** The two surfaces a link or the page text sits on in each mode: the form and the page around it. */
const surfaces = (mode: string) => [`components.form.${mode}.backgroundColor`, `components.pageBackground.${mode}.color`];

describe('the sign-in page branding (D38)', () => {
  it('copies the read of Cognito merged defaults key by key and changes only the shop colors and switches', () => {
    expect(COGNITO_DEFAULTS.UseCognitoProvidedValues).toBe(true);
    const defaults = new Map(leaves(COGNITO_DEFAULTS.Settings));
    const ours = new Map(leaves(BRANDING_SETTINGS));
    expect([...ours.keys()].sort()).toEqual([...defaults.keys()].sort());
    const changed = Object.fromEntries([...ours].filter(([path, value]) => !same(value, defaults.get(path))));
    expect(changed).toEqual({
      ...Object.fromEntries(Object.entries(SHOP_COLORS).map(([path, token]) => [path, DESIGN_COLORS[token]])),
      ...SHOP_SWITCHES,
    });
  });

  it('sets every changed color to a DESIGN.md token, and none to the red the Call buttons keep', () => {
    const tokens = new Map(Object.entries(DESIGN_COLORS).map(([name, value]) => [value, name]));
    const defaults = new Map(leaves(COGNITO_DEFAULTS.Settings));
    const changedColors = leaves(BRANDING_SETTINGS).filter(
      ([path, value]) => /color$/i.test(path) && !same(value, defaults.get(path)),
    );
    expect(changedColors.map(([path]) => path).sort()).toEqual(Object.keys(SHOP_COLORS).sort());
    for (const [path, value] of changedColors) {
      expect(tokens.get(value), path).toBe(SHOP_COLORS[path]);
      expect(tokens.get(value), path).not.toMatch(/^red/);
    }
  });

  it('measures contrast as WCAG 2.2 does', () => {
    expect(contrast('000000ff', 'ffffffff')).toBe(21);
    expect(contrast('ffffffff', 'ffffffff')).toBe(1);
    expect(contrast('767676ff', 'ffffffff')).toBeGreaterThan(4.5);
    expect(contrast('777777ff', 'ffffffff')).toBeLessThan(4.5);
    expect(() => contrast('00000080', 'ffffffff')).toThrow();
  });

  it('gives the button words and the links at least 4.5:1 in both modes (WCAG 1.4.3)', () => {
    for (const mode of MODES) {
      for (const state of BUTTON_STATES) {
        const button = `components.primaryButton.${mode}.${state}`;
        const ratio = contrast(setting(`${button}.textColor`), setting(`${button}.backgroundColor`));
        expect(ratio, button).toBeGreaterThanOrEqual(4.5);
      }
      for (const state of LINK_STATES) {
        const link = `componentClasses.link.${mode}.${state}.textColor`;
        for (const surface of surfaces(mode)) {
          expect(contrast(setting(link), setting(surface)), `${link} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('gives the page text at least 4.5:1 on the form and on the page ground in both modes (WCAG 1.4.3)', () => {
    for (const mode of MODES) {
      for (const text of ['bodyColor', 'headingColor', 'descriptionColor']) {
        const color = `components.pageText.${mode}.${text}`;
        for (const surface of surfaces(mode)) {
          expect(contrast(setting(color), setting(surface)), `${color} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('gives the primary button and the focus ring at least 3:1 against what they sit on in both modes (WCAG 1.4.11)', () => {
    for (const mode of MODES) {
      for (const state of BUTTON_STATES) {
        const fill = `components.primaryButton.${mode}.${state}.backgroundColor`;
        for (const surface of surfaces(mode)) {
          expect(contrast(setting(fill), setting(surface)), `${fill} on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
      const focus = `componentClasses.focusState.${mode}.borderColor`;
      for (const surface of [...surfaces(mode), `componentClasses.input.${mode}.defaults.backgroundColor`]) {
        expect(contrast(setting(focus), setting(surface)), `${focus} on ${surface}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it.each(SITE_ENV_NAMES)("shows none of Cognito's own pictures in %s: each is the shop's mark or switched off", (envName) => {
    const { doc } = rendered[envName].templates.app;
    const marks: string[] = resource(doc, 'CustomerBranding').Properties.Assets.map((asset: Json) => asset.Category);
    expect(marks).toEqual(['FORM_LOGO', 'FAVICON_SVG']);
    // Every category Cognito has a default picture for is named here, so one it adds fails.
    const categories = new Set<string>(COGNITO_DEFAULTS.Assets.map((asset: Json) => asset.Category));
    expect([...categories].sort()).toEqual(
      [...marks, ...Object.keys(PICTURE_SWITCHES), 'FAVICON_ICO', 'IDP_BUTTON_ICON'].sort(),
    );
    for (const [category, switches] of Object.entries(PICTURE_SWITCHES)) {
      for (const path of switches) expect(valueAt(path), `${category}: ${path}`).toBe(false);
    }
    // Only the shop's SVG mark is a favicon, as on the site, never Cognito's ICO.
    expect(valueAt('components.favicon.enabledTypes')).toEqual(['SVG']);
    // An identity provider's button icon shows only beside an external provider, and neither client has one.
    for (const client of ['CustomerClient', 'AdminClient']) {
      expect(resource(doc, client).Properties.SupportedIdentityProviders, client).toEqual(['COGNITO']);
    }
  });

  it.each(SITE_ENV_NAMES)('gives both pools of %s the same settings and mark', (envName) => {
    const { doc } = rendered[envName].templates.app;
    const [customer, admin] = ['CustomerBranding', 'AdminBranding'].map((id) => resource(doc, id).Properties);
    expect(customer.UseCognitoProvidedValues).toBe(false);
    expect(admin.UseCognitoProvidedValues).toBe(false);
    expect(customer.Settings).toEqual(BRANDING_SETTINGS);
    expect(admin.Settings).toEqual(customer.Settings);
    expect(admin.Assets).toEqual(customer.Assets);
    for (const asset of customer.Assets) expect(Buffer.from(asset.Bytes, 'base64'), asset.Category).toEqual(MARK);
  });

  it.each(SITE_ENV_NAMES)(
    'keeps app.yaml of %s within the 1 MB CloudFormation takes from S3 and each branding request within 2 MB',
    (envName) => {
      const { text, doc } = rendered[envName].templates.app;
      expect(Buffer.byteLength(text)).toBeLessThan(1_000_000);
      for (const [id, res] of resourcesOfType(doc, 'AWS::Cognito::ManagedLoginBranding')) {
        expect(Buffer.byteLength(JSON.stringify(res.Properties)), id).toBeLessThan(2_000_000);
      }
    },
  );
});

describe('every template', () => {
  it('has no CloudFront, WAF or Budgets resource', () => {
    for (const envName of SITE_ENV_NAMES) {
      for (const name of TEMPLATE_NAMES) {
        for (const [id, res] of resources(rendered[envName].templates[name].doc)) {
          expect(res.Type, `${envName} ${name} ${id}`).not.toMatch(/^AWS::(CloudFront|WAFv2|Budgets)::/);
        }
      }
    }
  });
});
