import { beforeAll, describe, expect, it } from 'vitest';
import { SITE_ENV_NAMES, type SiteEnvName } from '../../src/lib/site-env.ts';
import { loadTemplates, resources, type EnvTemplates } from './cfn-yaml.ts';

let rendered: Record<SiteEnvName, EnvTemplates>;
beforeAll(async () => {
  rendered = await loadTemplates();
});

describe.each(SITE_ENV_NAMES)('login.yaml of %s', (envName) => {
  const login = () => rendered[envName].templates.login.doc;
  const env = () => rendered[envName].env;

  it('is a plain template without parameters or a transform', () => {
    expect(login().AWSTemplateFormatVersion).toBe('2010-09-09');
    expect(login().Parameters).toBeUndefined();
    expect(login().Transform).toBeUndefined();
  });

  it('holds exactly the two custom login domains, each on its pool, under its app host, with its app certificate', () => {
    const custom = (pool: string, host: string, certificate: string) => ({
      Type: 'AWS::Cognito::UserPoolDomain',
      Properties: {
        UserPoolId: { 'Fn::ImportValue': `site-app-${pool}` },
        Domain: host,
        CustomDomainConfig: {
          CertificateArn: { 'Fn::ImportValue': `site-identity-${certificate}` },
          SecurityPolicy: 'TLS_V1_2_2021',
        },
        ManagedLoginVersion: 2,
      },
    });
    // Every resource and every key, so a DependsOn or any added resource or
    // property fails: the stack waits for the app hosts by being made later.
    expect(login().Resources).toEqual({
      CustomerLoginDomain: custom('CustomerUserPoolId', env().customerLoginDomain, 'PortalCertificateArn'),
      AdminLoginDomain: custom('AdminUserPoolId', env().adminLoginDomain, 'AdminCertificateArn'),
    });
    for (const [id, res] of resources(login())) expect(res.DependsOn, id).toBeUndefined();
    expect(env().customerLoginDomain).toBe(`auth.${env().portalDomain}`);
    expect(env().adminLoginDomain).toBe(`auth.${env().adminDomain}`);
  });

  it('outputs the CloudFront target of each login host', () => {
    expect(login().Outputs).toEqual({
      CustomerLoginTarget: { Value: { 'Fn::GetAtt': ['CustomerLoginDomain', 'CloudFrontDistribution'] } },
      AdminLoginTarget: { Value: { 'Fn::GetAtt': ['AdminLoginDomain', 'CloudFrontDistribution'] } },
    });
  });
});
