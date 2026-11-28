import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { SITE_ENV_NAMES, readSharedEnv, type SiteEnvName } from '../../src/lib/site-env.ts';
import { TEMPLATE_NAMES } from '../lib/render.ts';
import {
  identityResources,
  identityStatements,
  list,
  loadTemplates,
  policySize,
  resolveSubs,
  resource,
  resources,
  type EnvTemplates,
  type Json,
  type Statement,
} from './cfn-yaml.ts';

let rendered: Record<SiteEnvName, EnvTemplates>;
beforeAll(async () => {
  rendered = await loadTemplates();
});

const { region } = readSharedEnv();

/** The handler permissions of site-app's resource types (U7's output), in the schemas' spelling. */
const handlerPermissions: Record<string, string[]> = JSON.parse(
  readFileSync(new URL('../permissions/handler-permissions.json', import.meta.url), 'utf8'),
);

/** Services whose actions site-cfn never holds, for any type: features this stack does not use (section 8.2). */
const EXCLUDED_SERVICES = [
  'kms',
  'ec2',
  'ecr',
  'elasticfilesystem',
  's3files',
  'kinesis',
  'firehose',
  's3tables',
  'payments',
  'route53',
  'codecommit',
];

/**
 * The actions site-cfn leaves out of one type's handler list. The first group
 * of each type is section 8.2's; the others are left out because the
 * Service Authorization Reference has no IAM action of that name, so no
 * request is ever authorized against it (as section 8.2 says of
 * s3:REST.PUT.OBJECT), because the stack never uses the feature, or because a
 * Deny of section 8.2 forbids the action.
 */
const EXCLUDED_ACTIONS: Record<string, string[]> = {
  'AWS::Amplify::App': ['iam:PassRole', 'sns:CreateTopic', 'sns:Subscribe', 'sns:Unsubscribe'],
  'AWS::Amplify::Branch': [
    'iam:PassRole',
    'sns:CreateTopic',
    'sns:Subscribe',
    'sns:Unsubscribe',
    's3:GetObjectAcl',
    's3:PutObject',
    's3:PutObjectAcl',
  ],
  'AWS::DynamoDB::Table': [
    'dynamodb:GetItem',
    'dynamodb:PutItem',
    'dynamodb:UpdateItem',
    'dynamodb:DeleteItem',
    'dynamodb:Query',
    'dynamodb:Scan',
    'dynamodb:BatchWriteItem',
    'dynamodb:ImportTable',
    'dynamodb:DescribeImport',
    'dynamodb:CreateTableReplica',
    'dynamodb:AssociateTableReplica',
    'dynamodb:EnableKinesisStreamingDestination',
    'dynamodb:DisableKinesisStreamingDestination',
    'dynamodb:UpdateKinesisStreamingDestination',
    'dynamodb:DescribeKinesisStreamingDestination',
    'logs:CreateLogGroup',
    'logs:CreateLogStream',
    'logs:DescribeLogGroups',
    'logs:DescribeLogStreams',
    'logs:PutLogEvents',
    'logs:PutRetentionPolicy',
    's3:GetObjectMetadata',
    's3:ListBucket',
  ],
  'AWS::Cognito::UserPool': ['iam:PassRole'],
  'AWS::Cognito::UserPoolDomain': ['cloudfront:updateDistribution'],
  'AWS::Cognito::UserPoolClient': [
    'iam:CreateServiceLinkedRole',
    'iam:DeleteRolePolicy',
    'iam:PassRole',
    'iam:PutRolePolicy',
  ],
  'AWS::S3::Bucket': [
    's3:DeleteObject',
    'iam:PassRole',
    // No IAM action of these names.
    's3:DeleteBucketAnalyticsConfiguration',
    's3:DeleteBucketCors',
    's3:DeleteBucketEncryption',
    's3:DeleteBucketLifecycle',
    's3:DeleteBucketMetricsConfiguration',
    's3:DeleteBucketReplication',
    's3:GetBucketDefaultStorageClass',
    's3:PutBucketDefaultStorageClass',
    's3:PutBucketReplication',
    's3:PutObjectLockConfiguration',
  ],
  'AWS::Logs::LogGroup': ['s3:REST.PUT.OBJECT'],
  // A customer-managed runtime alias, which the stack never uses.
  'AWS::Lambda::Function': ['lambda:AssociateRuntimeAlias'],
  // Denied on "*" by section 8.2, so no role's boundary can be removed.
  'AWS::IAM::Role': ['iam:DeleteRolePermissionsBoundary'],
};

/** The actions the cross-service grants of section 8.2 name; each stays scoped as its grant says. */
const CROSS_SERVICE = ['s3:GetObject', 's3:GetObjectVersion', 'iam:PassRole', 'iam:CreateServiceLinkedRole'];

/** Actions with no resource type in the Service Authorization Reference, which site-cfn grants on "*". */
const ON_ANY_RESOURCE = [
  'amplify:CreateApp',
  'cognito-idp:CreateUserPool',
  'cognito-idp:DescribeUserPoolDomain',
  'logs:CreateLogDelivery',
  'logs:DeleteIndexPolicy',
  'logs:DeleteResourcePolicy',
  'logs:DescribeIndexPolicies',
  'logs:DescribeLogGroups',
  'logs:DescribeResourcePolicies',
  'logs:PutIndexPolicy',
  'logs:PutResourcePolicy',
];

/** IAM compares action names without regard to case. */
const lower = (names: Iterable<string>): Set<string> => new Set([...names].map((name) => name.toLowerCase()));
const excludedFor = (type: string, action: string): boolean =>
  EXCLUDED_SERVICES.includes(action.slice(0, action.indexOf(':')).toLowerCase()) ||
  lower(EXCLUDED_ACTIONS[type] ?? []).has(action.toLowerCase());

const cross = lower(CROSS_SERVICE);
/** Every handler action site-cfn must allow, by its own-service and IAM statements. */
const required = lower(
  Object.entries(handlerPermissions).flatMap(([type, actions]) =>
    actions.filter((action) => !excludedFor(type, action) && !cross.has(action.toLowerCase())),
  ),
);
/** Every handler action site-cfn must not allow at all. */
const forbidden = [
  ...lower(
    Object.entries(handlerPermissions).flatMap(([type, actions]) => actions.filter((action) => excludedFor(type, action))),
  ),
].filter((action) => !required.has(action) && !cross.has(action));

const sub = (text: string) => ({ 'Fn::Sub': text });
const APP_ROLES = ['auth', 'customer', 'admin'].map((name) => sub(`arn:aws:iam::\${AWS::AccountId}:role/site-app-${name}-role`));

describe('the exclusion lists', () => {
  it('name only actions the handler lists hold', () => {
    for (const [type, actions] of Object.entries(EXCLUDED_ACTIONS)) {
      const listed = lower(handlerPermissions[type] ?? []);
      for (const action of actions) expect(listed.has(action.toLowerCase()), `${type} ${action}`).toBe(true);
    }
  });

  it('leave site-cfn something to grant and something to refuse', () => {
    expect(required.size).toBeGreaterThan(150);
    expect(forbidden).toEqual(expect.arrayContaining(['s3:putobject', 's3:deleteobject', 'dynamodb:putitem', 'kms:decrypt']));
  });
});

describe.each(SITE_ENV_NAMES)('bootstrap.yaml of %s', (envName) => {
  const doc = () => rendered[envName].templates.bootstrap.doc;
  const env = () => rendered[envName].env;
  const statements = (id: string): Statement[] => identityStatements(resource(doc(), id));
  const allows = (id: string) => statements(id).filter((statement) => statement.effect === 'Allow');
  const bySid = (id: string, sid: string): Statement => {
    const found = statements(id).find((statement) => statement.sid === sid);
    if (found === undefined) throw new Error(`${id} has no statement ${sid}`);
    return found;
  };

  it('trusts the GitHub OIDC provider for this environment deploy job only', () => {
    expect(resource(doc(), 'GitHubOidcProvider').Properties).toEqual({
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
    const role = resource(doc(), 'DeployRole').Properties;
    expect(role.RoleName).toBe('site-deploy');
    expect(role.MaxSessionDuration).toBe(3600);
    const shared = readSharedEnv();
    const sub = `repo:${shared.githubOwner}@${shared.githubOwnerId}/${shared.githubRepo}@${shared.githubRepoId}:environment:${envName}`;
    expect(role.AssumeRolePolicyDocument.Statement).toEqual([
      {
        Effect: 'Allow',
        Principal: { Federated: { 'Fn::GetAtt': ['GitHubOidcProvider', 'Arn'] } },
        Action: 'sts:AssumeRoleWithWebIdentity',
        Condition: {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': sub,
          },
        },
      },
    ]);
    expect(sub).not.toMatch(/[*?]/);
  });

  it('lets the deploy role do exactly the eight things of section 8.2, and nothing else', () => {
    const role = resource(doc(), 'DeployRole').Properties;
    // No managed policy, boundary or second inline policy beside site-deploy,
    // and no other resource of the stack that could attach one.
    expect(Object.keys(role).sort()).toEqual(['AssumeRolePolicyDocument', 'MaxSessionDuration', 'Policies', 'RoleName']);
    expect(resources(doc()).map(([id, res]) => `${id} ${res.Type}`)).toEqual([
      'GitHubOidcProvider AWS::IAM::OIDCProvider',
      'DeployRole AWS::IAM::Role',
      'CfnRole AWS::IAM::Role',
      'AppBoundary AWS::IAM::ManagedPolicy',
      'ArtifactsBucket AWS::S3::Bucket',
      'AlertTopic AWS::SNS::Topic',
      'AlertSubscription AWS::SNS::Subscription',
      'AlertTopicPolicy AWS::SNS::TopicPolicy',
    ]);
    for (const key of ['Roles', 'Users', 'Groups']) expect(resource(doc(), 'AppBoundary').Properties[key], key).toBeUndefined();

    const account = env().accountId;
    const [policy, ...others] = resolveSubs(role.Policies, doc(), account, region);
    expect(others).toEqual([]);
    expect(policy.PolicyName).toBe('site-deploy');
    expect(Object.keys(policy.PolicyDocument).sort()).toEqual(['Statement', 'Version']);
    expect(policy.PolicyDocument.Version).toBe('2012-10-17');
    // Action and Resource read as lists; every other key stays, so a
    // NotAction, NotResource or Principal fails too.
    const statements = list<Json>(policy.PolicyDocument.Statement).map((raw) => ({
      ...raw,
      Action: list(raw.Action),
      Resource: list(raw.Resource),
    }));
    const allow = (Sid: string, Action: string[], Resource: string, Condition?: Json) => ({
      Sid,
      Effect: 'Allow',
      Action,
      Resource: [Resource],
      ...(Condition === undefined ? {} : { Condition }),
    });
    expect(statements).toEqual([
      allow(
        'ChangeSets',
        [
          'cloudformation:CreateChangeSet',
          'cloudformation:DescribeChangeSet',
          'cloudformation:ExecuteChangeSet',
          'cloudformation:DeleteChangeSet',
          'cloudformation:DescribeStacks',
          'cloudformation:DescribeStackEvents',
          'cloudformation:GetTemplate',
          'cloudformation:GetTemplateSummary',
        ],
        `arn:aws:cloudformation:${region}:${account}:stack/site-app/*`,
      ),
      allow('SamTransform', ['cloudformation:CreateChangeSet'], `arn:aws:cloudformation:${region}:aws:transform/Serverless-2016-10-31`),
      allow('ValidateTemplate', ['cloudformation:ValidateTemplate'], '*'),
      allow('PassCfnRole', ['iam:PassRole'], `arn:aws:iam::${account}:role/site-cfn`, {
        StringEquals: { 'iam:PassedToService': 'cloudformation.amazonaws.com' },
      }),
      allow('ArtifactObjects', ['s3:PutObject', 's3:GetObject'], `arn:aws:s3:::site-artifacts-${account}/*`),
      allow('ArtifactsBucket', ['s3:ListBucket', 's3:GetBucketLocation'], `arn:aws:s3:::site-artifacts-${account}`),
      {
        ...allow(
          'SiteDeployments',
          ['amplify:CreateDeployment', 'amplify:StartDeployment'],
          `arn:aws:amplify:${region}:${account}:apps/*/branches/main`,
        ),
        Resource: [
          `arn:aws:amplify:${region}:${account}:apps/*/branches/main`,
          `arn:aws:amplify:${region}:${account}:apps/*/branches/main/deployments/*`,
        ],
      },
      allow('SiteDeploymentJobs', ['amplify:GetJob'], `arn:aws:amplify:${region}:${account}:apps/*/branches/main/jobs/*`),
    ]);
    const actions = allows('DeployRole').flatMap((statement) => statement.actions);
    for (const action of [
      'cloudformation:SetStackPolicy',
      'cloudformation:DeleteStack',
      'cloudformation:RollbackStack',
      'cloudformation:ContinueUpdateRollback',
    ]) {
      expect(actions).not.toContain(action);
    }
  });

  it('gives the deploy role exactly the three Amplify grants of section 8.2', () => {
    const amplify = allows('DeployRole').filter((statement) => statement.actions.some((a) => a.startsWith('amplify:')));
    expect(amplify.map((statement) => [statement.actions, statement.resources])).toEqual([
      [
        ['amplify:CreateDeployment', 'amplify:StartDeployment'],
        [
          sub('arn:aws:amplify:${AWS::Region}:${AWS::AccountId}:apps/*/branches/main'),
          sub('arn:aws:amplify:${AWS::Region}:${AWS::AccountId}:apps/*/branches/main/deployments/*'),
        ],
      ],
      [['amplify:GetJob'], [sub('arn:aws:amplify:${AWS::Region}:${AWS::AccountId}:apps/*/branches/main/jobs/*')]],
    ]);
  });

  it('has no wildcard in any Allow action of any role or policy, and no account-wide grant', () => {
    for (const name of TEMPLATE_NAMES) {
      const template = rendered[envName].templates[name].doc;
      for (const [id] of identityResources(template)) {
        for (const statement of identityStatements(resource(template, id))) {
          const actions = statement.actions.map((action) => action.toLowerCase());
          if (statement.effect === 'Allow') {
            for (const action of actions) expect(action, `${name} ${id}`).not.toContain('*');
          }
          expect(actions).not.toContain('s3:putaccountpublicaccessblock');
          expect(actions).not.toContain('cloudformation:setstackpolicy');
        }
      }
    }
  });

  it('keeps the three Deny statements of site-cfn', () => {
    expect(statements('CfnRole').filter((statement) => statement.effect === 'Deny')).toMatchObject([
      { actions: ['iam:DeleteRolePermissionsBoundary'], resources: ['*'] },
      {
        actions: ['iam:CreatePolicyVersion', 'iam:DeletePolicy', 'iam:DeletePolicyVersion', 'iam:SetDefaultPolicyVersion'],
        resources: [sub('arn:aws:iam::${AWS::AccountId}:policy/site-app-boundary')],
      },
      {
        actions: ['iam:*'],
        resources: [sub('arn:aws:iam::${AWS::AccountId}:role/site-deploy'), sub('arn:aws:iam::${AWS::AccountId}:role/site-cfn')],
      },
    ]);
  });

  it('lets site-cfn do every handler action of site-app, minus the exclusions, and nothing else', () => {
    const own = allows('CfnRole').filter(
      (statement) => !['SamTransform', 'ReadFunctionCode', 'PassAppRoles', 'CognitoEmailRole', 'ApiGatewayRole'].includes(statement.sid as string),
    );
    const granted = lower(own.flatMap((statement) => statement.actions));
    for (const action of required) expect(granted.has(action), action).toBe(true);
    for (const action of granted) expect(required.has(action), `${action} is in no handler list`).toBe(true);
    const all = lower(allows('CfnRole').flatMap((statement) => statement.actions));
    for (const action of forbidden) expect(all.has(action), action).toBe(false);
  });

  it('lets site-cfn run the SAM transform, and make a change set of nothing else', () => {
    // A change set made with this role as its service role runs the transform as this role.
    const changeSets = allows('CfnRole').filter((statement) => statement.actions.some((action) => action.toLowerCase().startsWith('cloudformation:')));
    expect(changeSets.map((statement) => [statement.sid, statement.actions, statement.resources])).toEqual([
      ['SamTransform', ['cloudformation:CreateChangeSet'], [sub('arn:aws:cloudformation:${AWS::Region}:aws:transform/Serverless-2016-10-31')]],
    ]);
  });

  it('grants an action on any resource only where it has no resource type', () => {
    const onAny = allows('CfnRole').filter((statement) => statement.resources.includes('*'));
    expect(onAny.flatMap((statement) => statement.actions).sort()).toEqual([...ON_ANY_RESOURCE].sort());
    expect(onAny.every((statement) => statement.resources.length === 1)).toBe(true);
  });

  it('scopes the own-service grants of site-cfn to the stack resources', () => {
    const arn = (service: string, rest: string) => sub(`arn:aws:${service}:\${AWS::Region}:\${AWS::AccountId}:${rest}`);
    const scopes: Record<string, Json[]> = {
      AmplifyApps: [arn('amplify', 'apps/*'), arn('amplify', 'apps/*/branches/*')],
      ApiGateway: ['/apis', '/apis/*', '/domainnames', '/domainnames/*', '/tags/*'].map((path) =>
        sub(`arn:aws:apigateway:\${AWS::Region}::${path}`),
      ),
      Alarms: [arn('cloudwatch', 'alarm:site-app-*')],
      UserPools: [arn('cognito-idp', 'userpool/*')],
      Table: [arn('dynamodb', 'table/site-data'), arn('dynamodb', 'table/site-data/index/*')],
      Functions: [arn('lambda', 'function:site-app-*')],
      LogGroups: [arn('logs', 'log-group:/aws/lambda/site-app-*')],
      ReceiptsBucket: [sub('arn:aws:s3:::site-receipts-${AWS::AccountId}')],
    };
    for (const [sid, resources] of Object.entries(scopes)) {
      const statement = bySid('CfnRole', sid);
      expect(statement.resources, sid).toEqual(resources);
      const service = statement.actions[0]?.split(':')[0];
      expect(statement.actions.every((action) => action.startsWith(`${service}:`)), sid).toBe(true);
    }
  });

  it('makes exactly the cross-service grants of section 8.2', () => {
    expect(bySid('CfnRole', 'ReadFunctionCode')).toMatchObject({
      actions: ['s3:GetObject', 's3:GetObjectVersion'],
      resources: [sub('arn:aws:s3:::${ArtifactsBucket}/*')],
    });
    expect(bySid('CfnRole', 'PassAppRoles')).toMatchObject({
      actions: ['iam:PassRole'],
      resources: APP_ROLES,
      condition: { StringEquals: { 'iam:PassedToService': 'lambda.amazonaws.com' } },
    });
    for (const [sid, service] of [
      ['CognitoEmailRole', 'email.cognito-idp.amazonaws.com'],
      ['ApiGatewayRole', 'ops.apigateway.amazonaws.com'],
    ] as const) {
      expect(bySid('CfnRole', sid)).toMatchObject({
        actions: ['iam:CreateServiceLinkedRole'],
        resources: [sub(`arn:aws:iam::\${AWS::AccountId}:role/aws-service-role/${service}/*`)],
        condition: { StringEquals: { 'iam:AWSServiceName': service } },
      });
    }
    const crossStatements = allows('CfnRole').filter((statement) =>
      statement.actions.some((action) => cross.has(action.toLowerCase())),
    );
    expect(crossStatements.map((statement) => statement.sid)).toEqual([
      'ReadFunctionCode',
      'PassAppRoles',
      'CognitoEmailRole',
      'ApiGatewayRole',
    ]);
  });

  it('lets site-cfn make only bounded site-app roles, and change only the three', () => {
    expect(bySid('CfnRole', 'CreateAppRoles')).toMatchObject({
      actions: [
        'iam:CreateRole',
        'iam:PutRolePolicy',
        'iam:AttachRolePolicy',
        'iam:DeleteRolePolicy',
        'iam:DetachRolePolicy',
        'iam:PutRolePermissionsBoundary',
      ],
      resources: [sub('arn:aws:iam::${AWS::AccountId}:role/site-app-*')],
      condition: { StringEquals: { 'iam:PermissionsBoundary': sub('arn:aws:iam::${AWS::AccountId}:policy/site-app-boundary') } },
    });
    expect(bySid('CfnRole', 'ManageAppRoles').resources).toEqual(APP_ROLES);
    expect(resource(doc(), 'CfnRole').Properties.AssumeRolePolicyDocument.Statement).toEqual([
      { Effect: 'Allow', Principal: { Service: 'cloudformation.amazonaws.com' }, Action: 'sts:AssumeRole' },
    ]);
  });

  it('keeps every policy within the IAM size quotas', () => {
    const resolved = (id: string, key: string) =>
      resolveSubs(resource(doc(), id).Properties[key], doc(), env().accountId, region);
    for (const id of ['DeployRole', 'CfnRole']) {
      // The quota counts every inline policy of a role together.
      const documents = resolved(id, 'Policies').map((policy: Json) => policy.PolicyDocument);
      const size = documents.reduce((total: number, document: Json) => total + policySize(document), 0);
      expect(size, id).toBeLessThanOrEqual(10240);
      expect(size, id).toBeGreaterThan(100);
    }
    expect(policySize(resolved('AppBoundary', 'PolicyDocument'))).toBeLessThanOrEqual(6144);
  });

  it('bounds the function roles to the logs, items, receipt files and user pool calls of section 8.2', () => {
    expect(resource(doc(), 'AppBoundary').Properties.ManagedPolicyName).toBe('site-app-boundary');
    expect(statements('AppBoundary').map((statement) => [statement.effect, statement.actions, statement.resources])).toEqual([
      ['Allow', ['logs:CreateLogStream', 'logs:PutLogEvents'], [sub('arn:aws:logs:${AWS::Region}:${AWS::AccountId}:log-group:/aws/lambda/site-app-*')]],
      [
        'Allow',
        ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:Query'],
        [
          sub('arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/site-data'),
          sub('arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/site-data/index/*'),
        ],
      ],
      ['Allow', ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], [sub('arn:aws:s3:::site-receipts-${AWS::AccountId}/receipts/*')]],
      [
        'Allow',
        [
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminDisableUser',
          'cognito-idp:AdminEnableUser',
          'cognito-idp:AdminDeleteUser',
          'cognito-idp:ListUsers',
          'cognito-idp:DescribeUserPoolClient',
        ],
        [sub('arn:aws:cognito-idp:${AWS::Region}:${AWS::AccountId}:userpool/*')],
      ],
    ]);
  });

  it('keeps a private, versioned artifacts bucket that expires only replaced versions and unfinished uploads', () => {
    expect(resource(doc(), 'ArtifactsBucket').Properties).toEqual({
      BucketName: sub('site-artifacts-${AWS::AccountId}'),
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
      BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] },
      VersioningConfiguration: { Status: 'Enabled' },
      LifecycleConfiguration: {
        Rules: [
          {
            Id: 'expire-old-artifact-versions',
            Status: 'Enabled',
            NoncurrentVersionExpiration: { NoncurrentDays: 30 },
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
          },
        ],
      },
    });
  });

  it('never expires a current artifact, which a rollback of site-app reads', () => {
    const rules: Record<string, Json>[] = resource(doc(), 'ArtifactsBucket').Properties.LifecycleConfiguration.Rules;
    const expiring = rules.filter((rule) => 'ExpirationInDays' in rule || 'ExpirationDate' in rule || 'Transitions' in rule);
    expect(rules.length).toBeGreaterThan(0);
    expect(expiring).toEqual([]);
  });

  it('sends the alarms of site-app, and only those, to the alert address', () => {
    expect(resource(doc(), 'AlertTopic').Properties).toEqual({ TopicName: 'site-alerts' });
    expect(resource(doc(), 'AlertSubscription').Properties).toEqual({
      TopicArn: { Ref: 'AlertTopic' },
      Protocol: 'email',
      Endpoint: env().alertEmail,
    });
    const policy = resource(doc(), 'AlertTopicPolicy').Properties;
    expect(policy.Topics).toEqual([{ Ref: 'AlertTopic' }]);
    expect(policy.PolicyDocument.Statement).toEqual([
      {
        Sid: 'SiteAlarms',
        Effect: 'Allow',
        Principal: { Service: 'cloudwatch.amazonaws.com' },
        Action: 'SNS:Publish',
        Resource: { Ref: 'AlertTopic' },
        Condition: {
          ArnLike: { 'aws:SourceArn': sub('arn:aws:cloudwatch:${AWS::Region}:${AWS::AccountId}:alarm:site-app-*') },
          StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } },
        },
      },
    ]);
  });

  it('outputs the roles and the bucket, and exports the alert topic', () => {
    expect(doc().Parameters).toBeUndefined();
    expect(doc().Outputs).toEqual({
      DeployRoleArn: { Value: { 'Fn::GetAtt': ['DeployRole', 'Arn'] } },
      CfnRoleArn: { Value: { 'Fn::GetAtt': ['CfnRole', 'Arn'] } },
      ArtifactsBucket: { Value: { Ref: 'ArtifactsBucket' } },
      AlertTopicArn: { Value: { Ref: 'AlertTopic' }, Export: { Name: 'site-bootstrap-AlertTopicArn' } },
    });
  });
});
