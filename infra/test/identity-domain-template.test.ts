import { beforeAll, describe, expect, it } from 'vitest';
import { SITE_ENV_NAMES, type SiteEnvName } from '../../src/lib/site-env.ts';
import { loadTemplates, resource, resourcesOfType, type EnvTemplates } from './cfn-yaml.ts';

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

describe.each(SITE_ENV_NAMES)('identity.yaml and domain.yaml of %s', (envName) => {
  const identity = () => rendered[envName].templates.identity.doc;
  const domain = () => rendered[envName].templates.domain.doc;
  const env = () => rendered[envName].env;

  it('asks for one DNS-validated certificate of the site, redirect and API hosts, with no wildcard', () => {
    const certificate = resource(identity(), 'Certificate').Properties;
    const names = [certificate.DomainName, ...certificate.SubjectAlternativeNames];
    expect(names).toEqual([env().siteDomain, ...env().redirectDomains, env().apiDomain]);
    for (const name of names) expect(name).not.toContain('*');
    expect(certificate.ValidationMethod).toBe('DNS');
    expect(resourcesOfType(identity(), 'AWS::CertificateManager::Certificate')).toHaveLength(1);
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

  it('exports the certificate and the mail identity ARNs', () => {
    expect(identity().Outputs).toEqual({
      CertificateArn: { Value: { Ref: 'Certificate' }, Export: { Name: 'site-identity-CertificateArn' } },
      EmailIdentityArn: {
        Value: { 'Fn::Sub': 'arn:aws:ses:${AWS::Region}:${AWS::AccountId}:identity/${MailDomainIdentity}' },
        Export: { Name: 'site-identity-EmailIdentityArn' },
      },
    });
  });

  it('puts the site host on the Amplify app with the custom certificate and the subdomains of section 8.3', () => {
    expect(Object.keys(domain().Resources)).toEqual(['SiteDomain']);
    expect(resource(domain(), 'SiteDomain')).toEqual({
      Type: 'AWS::Amplify::Domain',
      Properties: {
        AppId: { 'Fn::ImportValue': 'site-app-AppId' },
        DomainName: env().siteDomain,
        CertificateSettings: {
          CertificateType: 'CUSTOM',
          CustomCertificateArn: { 'Fn::ImportValue': 'site-identity-CertificateArn' },
        },
        SubDomainSettings: SUBDOMAINS[envName],
        EnableAutoSubDomain: false,
      },
    });
  });
});
