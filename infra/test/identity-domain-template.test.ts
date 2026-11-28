import { beforeAll, describe, expect, it } from 'vitest';
import { SITE_ENV_NAMES, type SiteEnvName } from '../../src/lib/site-env.ts';
import { loadTemplates, resource, resourcesOfType, type EnvTemplates, type Json } from './cfn-yaml.ts';

let rendered: Record<SiteEnvName, EnvTemplates>;
beforeAll(async () => {
  rendered = await loadTemplates();
});

/** The subdomains of section 8.3, written out. */
const SUBDOMAINS: Record<SiteEnvName, { Prefix: string; BranchName: string }[]> = {
  'msp-prod': [
    { Prefix: '', BranchName: 'main' },
    { Prefix: 'www', BranchName: 'main' },
  ],
  'msp-dev': [{ Prefix: '', BranchName: 'main' }],
};

/** The hosts of the three certificates of section 8.1, by logical ID, written out. */
const CERTIFICATES: Record<SiteEnvName, Record<string, string[]>> = {
  'msp-prod': {
    Certificate: ['mspfleetservice.com', 'www.mspfleetservice.com', 'api.mspfleetservice.com'],
    PortalCertificate: ['portal.mspfleetservice.com', 'auth.portal.mspfleetservice.com'],
    AdminCertificate: ['admin.mspfleetservice.com', 'auth.admin.mspfleetservice.com'],
  },
  'msp-dev': {
    Certificate: ['dev.mspfleetservice.com', 'api.dev.mspfleetservice.com'],
    PortalCertificate: ['portal.dev.mspfleetservice.com', 'auth.portal.dev.mspfleetservice.com'],
    AdminCertificate: ['admin.dev.mspfleetservice.com', 'auth.admin.dev.mspfleetservice.com'],
  },
};

describe.each(SITE_ENV_NAMES)('identity.yaml and domain.yaml of %s', (envName) => {
  const identity = () => rendered[envName].templates.identity.doc;
  const domain = () => rendered[envName].templates.domain.doc;
  const env = () => rendered[envName].env;

  it('asks for three DNS-validated certificates: the site, redirect and API hosts, and each app host with its login host, with no wildcard', () => {
    expect(resourcesOfType(identity(), 'AWS::CertificateManager::Certificate').map(([id]) => id)).toEqual(
      Object.keys(CERTIFICATES[envName]),
    );
    for (const [id, expected] of Object.entries(CERTIFICATES[envName])) {
      const certificate = resource(identity(), id).Properties;
      // Every property, so any added one fails.
      expect(Object.keys(certificate).sort(), id).toEqual(['DomainName', 'SubjectAlternativeNames', 'ValidationMethod']);
      const names = [certificate.DomainName, ...certificate.SubjectAlternativeNames];
      expect(names, id).toEqual(expected);
      for (const name of names) expect(name).not.toContain('*');
      expect(certificate.ValidationMethod).toBe('DNS');
    }
    const { siteDomain, redirectDomains, apiDomain, portalDomain, customerLoginDomain, adminDomain, adminLoginDomain } =
      env();
    expect(Object.values(CERTIFICATES[envName])).toEqual([
      [siteDomain, ...redirectDomains, apiDomain],
      [portalDomain, customerLoginDomain],
      [adminDomain, adminLoginDomain],
    ]);
  });

  it('verifies the mail domain with Easy DKIM 2048-bit, and the test recipients in msp-dev only', () => {
    expect(resource(identity(), 'MailDomainIdentity').Properties).toEqual({
      EmailIdentity: env().mailDomain,
      DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' },
    });
    const recipients = resourcesOfType(identity(), 'AWS::SES::EmailIdentity')
      .filter(([id]) => id !== 'MailDomainIdentity')
      .map(([id, res]) => {
        expect(id).toMatch(/^TestRecipient[A-Za-z0-9]+$/);
        expect(Object.keys(res)).toEqual(['Type', 'Properties']);
        return res.Properties.EmailIdentity;
      });
    expect(recipients).toEqual(env().sesTestRecipients);
    expect(recipients.length > 0).toBe(envName === 'msp-dev');
  });

  it('exports the three certificate ARNs and the mail identity ARN', () => {
    expect(identity().Outputs).toEqual({
      CertificateArn: { Value: { Ref: 'Certificate' }, Export: { Name: 'site-identity-CertificateArn' } },
      PortalCertificateArn: {
        Value: { Ref: 'PortalCertificate' },
        Export: { Name: 'site-identity-PortalCertificateArn' },
      },
      AdminCertificateArn: { Value: { Ref: 'AdminCertificate' }, Export: { Name: 'site-identity-AdminCertificateArn' } },
      EmailIdentityArn: {
        Value: { 'Fn::Sub': 'arn:aws:ses:${AWS::Region}:${AWS::AccountId}:identity/${MailDomainIdentity}' },
        Export: { Name: 'site-identity-EmailIdentityArn' },
      },
    });
  });

  it('puts each host on its own Amplify app with its own custom certificate and the subdomains of section 8.3', () => {
    const association = (app: string, domainName: string, certificate: string, subdomains: Json) => ({
      Type: 'AWS::Amplify::Domain',
      Properties: {
        AppId: { 'Fn::ImportValue': `site-app-${app}` },
        DomainName: domainName,
        CertificateSettings: {
          CertificateType: 'CUSTOM',
          CustomCertificateArn: { 'Fn::ImportValue': `site-identity-${certificate}` },
        },
        SubDomainSettings: subdomains,
        EnableAutoSubDomain: false,
      },
    });
    const root = [{ Prefix: '', BranchName: 'main' }];
    // Every resource and property, so any added one fails.
    expect(domain().Resources).toEqual({
      SiteDomain: association('AppId', env().siteDomain, 'CertificateArn', SUBDOMAINS[envName]),
      PortalDomain: association('PortalAppId', env().portalDomain, 'PortalCertificateArn', root),
      AdminDomain: association('AdminAppId', env().adminDomain, 'AdminCertificateArn', root),
    });
  });

  it('holds no Cognito resource in domain.yaml: the login domains are in site-login', () => {
    for (const [id, res] of Object.entries<Json>(domain().Resources)) {
      expect(res.Type, id).not.toMatch(/^AWS::Cognito::/);
    }
    expect(domain().Outputs).toBeUndefined();
  });
});
