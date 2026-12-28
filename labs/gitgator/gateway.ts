// lab 自写的最小编排：helper 分流 → 网关（租约、身份、扫描）→ 转推。每一步的判据与文案都调 vendor/ 里 gitGator 的真实代码；
// 编排本身对照 src/app/pre-receive.ts 的 decide/checkIdentity/scan 重写（那一层依赖 Node 端口，不搬）。
import * as git from 'isomorphic-git';
import { classifyRemote } from './vendor/domain/routing.mjs';
import { parseConfig } from './vendor/domain/config.mjs';
import { formatIdentity } from './vendor/domain/identity.mjs';
import { findIdentityMismatches, IDENTITY_FIELD_SEPARATOR, parseRefSnapshot, planForward, isZeroOid } from './vendor/domain/receive.mjs';
import { parseKeywords } from './vendor/domain/gator-rules/index.mjs';
import { selectRules, maskSecrets } from './vendor/domain/scan/rules.mjs';
import { parseAllowList } from './vendor/domain/scan/allow-list.mjs';
import { fromByteText, utf8ToByteText } from './vendor/domain/scan/byte-text.mjs';
import { PushScanner } from './vendor/app/push-scanner.mjs';
import { selectCatalog } from './vendor/i18n/catalog.mjs';
import type { GatewayNotice } from './vendor/domain/gateway-notice.mjs';
import { IsoObjectSource, walkCommits, ZERO, type RepoAt } from './git.ts';

export interface Policy {
  config: string;
  keywords: string;
  allow: string;
}

export interface GithubRepo {
  repo: RepoAt;
  /** owner/repo 原大小写 */
  name: string;
  visibility: 'private' | 'public';
}

export interface PushRequest {
  local: RepoAt;
  url: string;
  siblingUrls: readonly string[];
  branch: string;
  policy: Policy;
  /** 按 owner/repo 找虚拟 GitHub 上的仓；没有返回 undefined */
  findGithub: (slug: string) => Promise<GithubRepo | undefined>;
  now: () => number;
}

export type PushResult =
  | { kind: 'refused'; text: string; route: Record<string, unknown> }
  | { kind: 'denied'; text: string; route: Record<string, unknown>; audit: Record<string, unknown> }
  | { kind: 'allowed'; route: Record<string, unknown>; audit: Record<string, unknown>; github: GithubRepo; old: string; new: string };

/** helper 分流：真实 classifyRemote；只认 GitHub（虚拟 GitHub 之外没有别的主机） */
export function route(url: string, policy: Policy, siblingUrls: readonly string[]) {
  const parsed = parseConfig(policy.config);
  if (!parsed.ok) throw new Error(`gitgator config: ${parsed.issues.map((i: { code: string }) => i.code).join(', ')}`);
  const config = parsed.config;
  const decision = classifyRemote(
    url,
    { owners: config.owners, passHosts: config.passHosts ?? [], gitlabHosts: config.gitlabHosts, refuseRemoteHosts: config.refuseRemoteHosts },
    siblingUrls,
  );
  return { config, decision, catalog: selectCatalog(config.language) };
}

export async function push(request: PushRequest): Promise<PushResult> {
  const { config, decision, catalog } = route(request.url, request.policy, request.siblingUrls);
  const host = safeHost(request.url);
  const routeRecord: Record<string, unknown> = { route: decision.kind === 'gateway' ? 'gateway' : decision.kind, host, repo: repoPath(request.url) };
  if (decision.kind === 'refuse') {
    const reason = catalog.refuseReason(decision.reason);
    return { kind: 'refused', text: catalog.refusalText(reason), route: { ...routeRecord, reason } };
  }
  if (decision.kind !== 'gateway') {
    return { kind: 'refused', text: catalog.refusalText(`${host}: not simulated in this lab`), route: routeRecord };
  }
  const slug = decision.target.slice('github.com/'.length);
  const started = request.now();
  const ref = `refs/heads/${request.branch}`;
  const audit: Record<string, unknown> = { route: 'gateway', repo: slug, verdict: 'deny', stage: 'snapshot', commits: 0, forward: '', ref: [maskSecrets(ref)] };
  const deny = (notice: GatewayNotice) => {
    audit.secs = Math.round((request.now() - started) / 1000);
    return { kind: 'denied' as const, text: catalog.refusal(notice), route: routeRecord, audit };
  };
  const github = await request.findGithub(slug);
  if (github === undefined) return deny({ code: 'refreshFailed', slug: slug.toLowerCase(), upstream: 'GitHub' });

  // a 快照与租约：网关缓存刚从 GitHub 刷新，old 就是 GitHub 当前值
  const remoteRefs = await git.listBranches({ ...github.repo });
  const snapshotLines = await Promise.all(remoteRefs.map(async (b: string) => `${await git.resolveRef({ ...github.repo, ref: b })}\trefs/heads/${b}`));
  const snapshot = parseRefSnapshot(snapshotLines.join('\n'));
  const newOid = await git.resolveRef({ ...request.local, ref: request.branch });
  const oldOid = snapshot.get(ref) ?? ZERO;
  const updates = [{ oldOid, newOid, ref }];
  const lease = planForward(updates, snapshot);
  if (!lease.ok) return deny({ code: 'lease', issue: lease.issue, upstream: 'GitHub' });
  const knownOids = [...snapshot.values()];

  // b 提交身份：git log --format=%h%x1f%an <%ae>%x1f%cn <%ce> 的同格式文本交给真实 findIdentityMismatches
  audit.stage = 'identity';
  const wanted = formatIdentity(config.identity);
  if (!isZeroOid(newOid)) {
    const known = await new IsoObjectSource(request.local).filterExistingCommits(knownOids);
    const stop = new Set((await walkCommits(request.local, known)).map((c) => c.oid));
    const fresh = await walkCommits(request.local, [newOid], stop);
    const sep = IDENTITY_FIELD_SEPARATOR;
    const log = fresh
      .map(({ oid, commit }) => `${oid.slice(0, 7)}${sep}${commit.author.name} <${commit.author.email}>${sep}${commit.committer.name} <${commit.committer.email}>`)
      .join('\n');
    audit.commits = fresh.length;
    const lines = findIdentityMismatches(log, wanted);
    if (lines.length > 0) return deny({ code: 'identityMismatch', ref, wanted, lines });
  }

  // c 内容扫描：真实 PushScanner + 规则 + allow；报告的整理对照 pre-receive.ts 的 scan()
  audit.stage = 'scan';
  const keywords = parseKeywords(utf8ToByteText(request.policy.keywords));
  if (!keywords.ok) return deny({ code: 'keywordEmpty', line: keywords.emptyWordLine });
  const repositoryId = `github.com/${slug.toLowerCase()}`;
  const allow = parseAllowList(utf8ToByteText(request.policy.allow), repositoryId);
  if (!allow.ok) return deny({ code: 'allowColumns', line: allow.badLine });
  audit.vis = github.visibility;
  const report = await new PushScanner(new IsoObjectSource(request.local)).scan(updates, knownOids, {
    rules: selectRules(keywords.rules, github.visibility === 'private'),
    allowEntries: allow.entries,
  });
  if (report.hits.length > 0) {
    audit.hit = report.hits.map((hit: any) => maskSecrets(`${hit.ruleId.startsWith('kw:') ? 'keyword' : hit.ruleId} ${hit.location}:${String(hit.line)}`));
    const suggestions = new Set<string>();
    for (const hit of report.hits) {
      if (hit.filePath !== undefined && !/\s/.test(hit.filePath)) suggestions.add(maskSecrets(`${hit.filePath} ${hit.ruleId}`));
    }
    return deny({
      code: 'scanBlocked',
      verdict: {
        repository: maskSecrets(`github.com/${slug}`),
        visibility: github.visibility,
        hits: report.hits.map((hit: any) => ({ location: maskSecrets(hit.location), line: hit.line, ruleId: hit.ruleId, match: maskSecrets(fromByteText(hit.match)) })),
        unreadableLfs: [],
        suggestions: [...suggestions],
      },
    });
  }

  // d 转推：调用方把对象写进虚拟 GitHub 后算完成
  audit.stage = 'done';
  audit.verdict = 'allow';
  audit.forward = 'ok';
  audit.secs = Math.round((request.now() - started) / 1000);
  return { kind: 'allowed', route: routeRecord, audit, github, old: oldOid, new: newOid };
}

function safeHost(url: string): string {
  return /^[a-z]+:\/\/(?:[^@/]*@)?([^/:]+)/i.exec(url)?.[1] ?? /^[^@]+@([^:]+):/.exec(url)?.[1] ?? '';
}

function repoPath(url: string): string {
  return url.replace(/^[a-z]+:\/\/(?:[^@/]*@)?[^/]+\//i, '').replace(/^[^@]+@[^:]+:/, '').replace(/\.git$/, '');
}
