/**
 * The publish check's pure rules (docs/design/self-test.md): the source
 * policy match, the attribution check, the self-test's price, pass bar and
 * validity, and the order of what blocks a publish.
 */
import { describe, expect, it } from 'vitest';
import { classifySource, credits, isFetchedKind, policyDomain, policyFor, sourceHost, sourceHosts, type SourcePolicyRow } from '@/lib/domain/source-policy';
import {
  blocksSelfTest,
  isFinishedSelfTest,
  isOpenSelfTest,
  publishBlockers,
  qaNumber,
  selfTestValidity,
  selfTestVerdict,
  SELF_TEST_FEE,
  type CheckFindings,
} from '@/lib/domain/self-test';

const rows = new Map<string, SourcePolicyRow>([
  ['mas.gov.sg', { domain: 'mas.gov.sg', rule: 'deny', creditNames: [], reason: 'No' }],
  ['sso.agc.gov.sg', { domain: 'sso.agc.gov.sg', rule: 'attribution', creditNames: ['Singapore Statutes Online', 'sso.agc.gov.sg'], reason: 'Credit' }],
  ['localhost', { domain: 'localhost', rule: 'allow', creditNames: [], reason: '' }],
]);

describe('the source policy', () => {
  it('matches a domain and its subdomains, on whole labels, without www', () => {
    expect(policyFor('mas.gov.sg', rows)?.rule).toBe('deny');
    expect(policyFor('www.mas.gov.sg', rows)?.rule).toBe('deny');
    expect(policyFor('a.b.MAS.gov.sg', rows)?.rule).toBe('deny');
    expect(policyFor('notmas.gov.sg', rows)).toBeNull();
    expect(policyFor('gov.sg', rows)).toBeNull();
    expect(policyFor('www.sso.agc.gov.sg', rows)?.rule).toBe('attribution');
    expect(policyFor('agc.gov.sg', rows)).toBeNull();
    expect(policyFor('www.mom.gov.sg', rows)).toBeNull();
    expect(policyFor('localhost', rows)?.rule).toBe('allow');
    /* A bare top-level label never matches a row of a longer domain. */
    expect(policyFor('sg', rows)).toBeNull();
  });

  it('reads the host as shown, and the table’s spelling of it', () => {
    expect(sourceHost('https://www.mom.gov.sg/employment-practices/leave')).toBe('www.mom.gov.sg');
    expect(sourceHost('https://SSO.agc.gov.sg./Act/EmA1968')).toBe('sso.agc.gov.sg');
    expect(sourceHost('not a url')).toBeNull();
    expect(sourceHost(null)).toBeNull();
    expect(policyDomain('WWW.Mom.gov.sg.')).toBe('mom.gov.sg');
  });

  it('reads one host from every spelling of an address', () => {
    expect(sourceHost('http://mas.gov.sg/a')).toBe('mas.gov.sg');
    expect(sourceHost('https://MAS.gov.sg:8443/a')).toBe('mas.gov.sg');
    expect(sourceHost('https://mas%2Egov.sg/a')).toBe('mas.gov.sg');
    expect(sourceHost('https://sso.agc.gov.sg../Act')).toBe('sso.agc.gov.sg');
    expect(sourceHost('https://bücher.example/')).toBe('xn--bcher-kva.example');
    expect(sourceHost('http://203.0.113.5/x')).toBe('203.0.113.5');
    expect(sourceHost('http://[2001:db8::1]:8080/')).toBe('[2001:db8::1]');
    for (const url of ['http://mas.gov.sg/a', 'https://MAS.gov.sg:8443/a', 'https://mas%2Egov.sg/a', 'https://www.mas.gov.sg./a']) expect(policyFor(sourceHost(url)!, rows)?.rule).toBe('deny');
  });

  it('takes every host a source was read from, once each', () => {
    expect(sourceHosts('https://short.example/x', ['https://www.mas.gov.sg', 'https://mas.gov.sg'])).toEqual(['short.example', 'www.mas.gov.sg']);
    expect(sourceHosts('https://www.mom.gov.sg/a', ['https://www.mom.gov.sg'])).toEqual(['www.mom.gov.sg']);
    expect(sourceHosts('not a url')).toEqual(['not a url']);
    expect(sourceHosts('not a url', ['https://a.example'])).toEqual(['a.example']);
    expect(sourceHosts(null)).toEqual([]);
  });

  it('judges a source by its strictest host', () => {
    /* A short link or redirect that landed on a denied site is denied. */
    const redirected = classifySource(['short.example', 'www.mas.gov.sg'], rows);
    expect(redirected.deny.map((entry) => entry.host)).toEqual(['www.mas.gov.sg']);
    expect(redirected.unverified).toEqual([]);
    expect(redirected.allowed).toBe(false);
    /* Otherwise each credited host is credited and each unknown one ticked. */
    const both = classifySource(['www.sso.agc.gov.sg', 'a.example'], rows);
    expect(both.attribution.map((entry) => entry.host)).toEqual(['www.sso.agc.gov.sg']);
    expect(both.unverified).toEqual(['a.example']);
    expect(classifySource(['localhost'], rows)).toEqual({ deny: [], attribution: [], unverified: [], allowed: true });
    expect(classifySource(['localhost', 'a.example'], rows).allowed).toBe(false);
    expect(classifySource([], rows).allowed).toBe(false);
    /* An archive or an IP address is judged as itself, not as the site behind it. */
    expect(classifySource([sourceHost('https://web.archive.org/web/2024/https://www.mas.gov.sg/')!], rows).unverified).toEqual(['web.archive.org']);
    expect(classifySource(['203.0.113.5'], rows).unverified).toEqual(['203.0.113.5']);
  });

  it('tells fetched sources from uploads', () => {
    expect(['page', 'site', 'github'].every(isFetchedKind)).toBe(true);
    expect(['document', 'audio', 'text'].some(isFetchedKind)).toBe(false);
  });

  it('counts the intro as crediting a source when any credit name appears, ignoring case', () => {
    const names = ['Singapore Statutes Online', 'sso.agc.gov.sg'];
    expect(credits('法规原文来自 Singapore Statutes Online。', names)).toBe(true);
    expect(credits('Source: SSO.AGC.GOV.SG', names)).toBe(true);
    expect(credits('Statutes of Singapore', names)).toBe(false);
    expect(credits('anything', [' ', ''])).toBe(false);
  });
});

describe('the self-test', () => {
  it('costs six test asks and grading: 220 credits', () => {
    expect(SELF_TEST_FEE).toBe(220);
  });

  it('is named QA- and at least four digits', () => {
    expect(qaNumber(412)).toBe('QA-0412');
    expect(qaNumber(12345)).toBe('QA-12345');
  });

  it('tells running tests from finished ones', () => {
    expect(['queued', 'generating', 'answering', 'grading'].every(isOpenSelfTest)).toBe(true);
    expect(['passed', 'failed', 'error', 'cancelled'].some(isOpenSelfTest)).toBe(false);
    expect(['passed', 'failed'].every(isFinishedSelfTest)).toBe(true);
    expect(['error', 'cancelled', 'grading'].some(isFinishedSelfTest)).toBe(false);
  });

  const items = (answers: (boolean | null)[], declines: (boolean | null)[]) => [
    ...answers.map((passed) => ({ kind: 'answer' as const, passed })),
    ...declines.map((passed) => ({ kind: 'decline' as const, passed })),
  ];

  it('passes with three of four answered and both declines', () => {
    expect(selfTestVerdict(items([true, true, true, true], [true, true]))).toEqual({ answerPassed: 4, declinePassed: 2, passedCount: 6, passed: true });
    expect(selfTestVerdict(items([true, true, true, false], [true, true])).passed).toBe(true);
    expect(selfTestVerdict(items([true, true, false, false], [true, true])).passed).toBe(false);
    expect(selfTestVerdict(items([true, true, true, false], [true, false]))).toEqual({ answerPassed: 3, declinePassed: 1, passedCount: 4, passed: false });
    /* Ungraded questions do not pass, and a test missing a decline cannot pass. */
    expect(selfTestVerdict(items([true, true, true, true], [true, null])).passed).toBe(false);
    expect(selfTestVerdict(items([true, true, true, true], [true])).passed).toBe(false);
  });

  const then = {
    systemPromptDigest: 'p1',
    knowledge: [
      { id: 'a', title: 'A', kind: 'page', updatedAt: '', chars: 1, digest: 'da' },
      { id: 'b', title: 'B', kind: 'page', updatedAt: '', chars: 1, digest: 'db' },
    ],
  };

  it('holds while the knowledge and persona are as they were', () => {
    const run = { status: 'passed', snapshot: then, citedByPassing: ['a'] };
    expect(selfTestValidity(run, then)).toBe('valid');
    /* Renamed: the title and time differ, the text does not. */
    expect(selfTestValidity(run, { ...then, knowledge: then.knowledge.map((s) => ({ ...s, title: 'X', updatedAt: 'later' })) })).toBe('valid');
    expect(selfTestValidity({ ...run, status: 'grading' }, then)).toBe('unfinished');
    expect(selfTestValidity({ ...run, status: 'error' }, then)).toBe('unfinished');
  });

  it('lapses when a source is added or rewritten, or the persona changes', () => {
    const run = { status: 'failed', snapshot: then, citedByPassing: [] };
    expect(selfTestValidity(run, { ...then, knowledge: [...then.knowledge, { id: 'c', title: 'C', kind: 'text', updatedAt: '', chars: 1, digest: 'dc' }] })).toBe('knowledge_changed');
    expect(selfTestValidity(run, { ...then, knowledge: [then.knowledge[0]!, { ...then.knowledge[1]!, digest: 'db2' }] })).toBe('knowledge_changed');
    expect(selfTestValidity(run, { ...then, systemPromptDigest: 'p2' })).toBe('prompt_changed');
  });

  it('survives removing a source no passing answer cited, not one that was cited', () => {
    expect(selfTestValidity({ status: 'passed', snapshot: then, citedByPassing: ['a'] }, { ...then, knowledge: [then.knowledge[0]!] })).toBe('valid');
    expect(selfTestValidity({ status: 'passed', snapshot: then, citedByPassing: ['b'] }, { ...then, knowledge: [then.knowledge[0]!] })).toBe('cited_removed');
  });
});

describe('what blocks a publish', () => {
  const clear: CheckFindings = { deniedSources: 0, uploads: 0, unverifiedDomains: [], uncredited: [], processing: 0, ready: 3, selfTest: 'passed' };

  it('is nothing once every source is ticked and the test passed or failed', () => {
    expect(publishBlockers(clear)).toEqual([]);
    expect(publishBlockers({ ...clear, selfTest: 'failed' })).toEqual([]);
    expect(publishBlockers({ ...clear, uploads: 4, unverifiedDomains: ['www.mom.gov.sg'] }, { uploads: true, domains: ['www.mom.gov.sg'] })).toEqual([]);
    /* A tick matches the domain with or without www. and a trailing dot. */
    expect(publishBlockers({ ...clear, unverifiedDomains: ['www.mom.gov.sg'] }, { domains: ['mom.gov.sg'] })).toEqual([]);
    expect(publishBlockers({ ...clear, unverifiedDomains: ['mom.gov.sg'] }, { domains: ['WWW.mom.gov.sg.'] })).toEqual([]);
    expect(publishBlockers({ ...clear, unverifiedDomains: ['mom.gov.sg'] }, { domains: ['gov.sg'] })).toEqual([{ code: 'domain_rights', domains: ['mom.gov.sg'] }]);
  });

  it('lists everything, in the order the footer names it', () => {
    const all = publishBlockers({ deniedSources: 1, uploads: 2, unverifiedDomains: ['a.example', 'b.example'], uncredited: ['Singapore Statutes Online'], processing: 2, ready: 0, selfTest: 'none' }, { domains: ['a.example'] });
    expect(all.map((blocker) => blocker.code)).toEqual(['denied_sources', 'upload_rights', 'domain_rights', 'attribution_missing', 'sources_processing', 'no_ready_sources', 'self_test_required']);
    expect(all[2]).toEqual({ code: 'domain_rights', domains: ['b.example'] });
    expect(publishBlockers({ ...clear, selfTest: 'running' })).toEqual([{ code: 'self_test_running' }]);
    expect(publishBlockers({ ...clear, selfTest: 'stale' })).toEqual([{ code: 'self_test_stale' }]);
  });

  it('keeps a self-test from starting only for what needs a knowledge change', () => {
    expect(blocksSelfTest(clear)).toBe(false);
    expect(blocksSelfTest({ ...clear, deniedSources: 1 })).toBe(true);
    expect(blocksSelfTest({ ...clear, processing: 1 })).toBe(true);
    expect(blocksSelfTest({ ...clear, ready: 0 })).toBe(true);
  });
});
