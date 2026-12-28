---
title: "GitHub Charges $19 per Committer a Month to Block Custom Keywords, So I Built a Gate on My Mac"
description: "Personal accounts cannot buy GitHub's custom keyword blocking, and local hooks can be skipped. gitGator keeps the GitHub write token in a separate macOS system user and checks secret formats and custom keywords before forwarding each push."
date: 2026-12-16 12:00:00 +0800
pin: true
lang: en
page_id: gitgator-unbypassable-push-gateway
permalink: /posts/general/gitgator-unbypassable-push-gateway/
categories: [Tools]
tags: [gitgator, git, github, security, agent, macos, push-protection]
image:
  path: /assets/img/gitgator-unbypassable-push-gateway/cover.webp
  alt: A crocodile guards the only door between a Mac and GitHub, holding the only key, while a file with a problem is stopped at the door
toc: true
---

All I wanted to block was a few words, such as an intranet domain like `intranet.example.com`. On GitHub, custom blocking rules are part of Secret Protection, and the [official price](https://github.com/security/plans) is **$19 per active committer per month**. On top of that, it only applies to organization repositories on Team or Enterprise. A personal account cannot buy it at any price.

GitHub's free [push protection](https://docs.github.com/en/code-security/concepts/secret-security/push-protection) blocks secrets it recognizes, such as supported AWS credentials, when you push to a public repository. The check runs on GitHub's servers, so skipping a local hook does not get around it; false positives go through GitHub's own bypass process. You only need to buy [GitHub Secret Protection](https://docs.github.com/en/code-security/how-tos/secure-your-secrets/customize-leak-detection/defining-custom-patterns-for-secret-scanning) when you want it to check patterns you define yourself.

By day I write code for my company; in the evening I maintain my own blog and open-source tools. Both happen on the same computer, in the same editor, with the same AI agent doing the work. If that agent accidentally pushes a config file containing an intranet domain to my blog repository, GitHub will not treat the domain as a secret and will not block it.

So I built [gitGator](https://github.com/cognirail/gitgator), a push gateway that runs on my own machine. It creates a separate system account on the Mac, and that account holds the token that can write to GitHub (the "write credential" below). Every push is checked first; only after the check passes does the gateway forward it to GitHub.

**Once the GitHub write credentials usable from my everyday account are revoked, both I and any agent running under that account have to go through the gateway to push.** The gate only covers GitHub pushes from this Mac. It does not cover web sign-ins, other devices, or CI.

gitGator is published on [npm as `gitgator`](https://www.npmjs.com/package/gitgator). If you want to try it, start with [Before you install](#before-you-install).

## Why local hooks are not enough

The first tools that come to mind for blocking keywords are local ones: gitleaks, pre-commit, or a hand-written pre-push hook. I used Gitleaks in my post on [syncing dotfiles with chezmoi](/posts/general/chezmoi-secure-dotfiles-guide/). They all support custom rules, and they are all free.

The problem is that the check and the GitHub write credential live in the same account. An agent does not need to bypass the check on purpose: after a push fails, it may simply retry with `--no-verify`. Even if the client runs the hook every time, as long as GitHub CLI (`gh`) still has write access, it can write through the API without going through Git at all.

**As long as the write credential sits in your account, any check running in your account is only a suggestion.**

## Move the check somewhere else: you no longer hold the credential

GitHub runs its check on its servers; gitGator runs it in another local account. Pulls and pushes take different paths: **pulls go straight to GitHub; pushes to allowed GitHub repositories are checked by the gateway first, which then forwards them with its own write token.**

![Pulls use a read-only token from Keychain and go straight to GitHub. Pushes are rewritten globally and routed by host: GitHub repositories go through the gateway and are forwarded only if the check passes; pass hosts are pushed as is; everything else is refused. Local paths are not rewritten.](/assets/img/gitgator-unbypassable-push-gateway/push-gateway-flow-en.webp)
_Flow diagram: drawn in SVG._

1. **The everyday account gives up its write credentials.** The installer creates a hidden `gitgator` system user whose login shell is `/usr/bin/false`. The GitHub personal access token (PAT) lives in that user's home directory with permissions `700`, so the everyday account cannot read it. You revoke the GitHub authorization tied to this machine's SSH public key and any other write tokens, and the installer also logs out of GitHub CLI on this machine. It then confirms that direct writes over SSH, HTTPS and the API are all refused.
2. **Global config rewrites only the push URL, not `origin`.** Git uses `pushInsteadOf` to rewrite push URLs to `gitgator::<original URL>`, and `git-remote-gitgator` routes them by host. There is no per-repository setup, and newly cloned repositories follow the same rules. Only pushes to GitHub enter the gateway (GitLab hosts listed in `gitlab_hosts` also go through it; this post covers GitHub only); other hosts are pushed as is, without a scan, only if they are listed in `pass_hosts`, and are refused otherwise. Local paths are not rewritten.
3. **The password-free entry is the gateway, not the whole account.** sudoers (the sudo authorization table) allows only `receive` (push), `check` (self-test) and `visibility` (repository visibility lookup) without a password; there is no pull entry. The gateway drops the environment variables the caller brings along and checks that the target matches `github.com/<owner>/<repo>` and that `<owner>` is in `owners` (the accounts or organizations allowed to be written through the gateway). Anything that fails these checks is refused.
4. **The everyday account cannot directly change the code and rules that are in effect.** Both are managed by root. For an update, you first confirm the version and commit to install; the CLI then activates it with `sudo -k`, so a cached sudo session is not reused. Root recomputes the hash of the file manifest to confirm that the files being activated are the version just prepared; this step only checks that the files were not swapped, not whether that version's code is trustworthy.

With the check moved into the gateway, what can the everyday account still do?

| Bypass attempt | Result |
| --- | --- |
| Skip or replace the client hook | The check is not on the client; the gateway still runs it |
| Change local config so pushes no longer go to the gateway | If the install passed its checks and no write credential has been brought back, a direct push still fails; `gitgator doctor` checks whether that config has been changed |
| Skip the gateway and push to GitHub with this machine's SSH credential | Refused: the GitHub authorization for this machine's public key has been revoked |
| Call the write API directly with a local credential | The installer logs out of local `gh` and verifies that direct writes are refused; do not leave a write token on this machine afterwards |
| Read gitgator's PAT | Not possible: a normal account cannot enter its home directory |
| Change the gateway code or the keyword list | Not possible: owned by root |
| Modify a file the gateway runs or reads | Before a push or a visibility lookup, the gateway verifies those files and their parent directories; if that fails, it refuses the push instead of running on with the write credential |

## What it blocks

| Rule | Public repo | Private repo |
| --- | --- | --- |
| Secret formats: private keys, plus several hundred others, including AWS, Google, Azure, GitHub, GitLab, OpenAI, Anthropic, Slack, Stripe, and npm | Block | Block |
| Your keyword list | Block | List not checked |
| Identity on new commits (author and committer) | Verify | Verify |

The identity check catches new commits that use the wrong name or email. In a fork, commits the gateway already recognizes as coming from upstream skip this check.

The scan only recognizes the secret formats the tool supports and the keywords you put in your list; it cannot guarantee that it finds every sensitive item. **When you turn a private repository public, gitGator does not go back and check its history.** Review it separately before making it public. If a real secret has already leaked, revoke and rotate it first; deleting the commit is not enough.

A few details decide whether it is annoying to live with:

- **It focuses on what this push newly sends to GitHub.** Commit messages, commit identities, file names, file contents, annotated tags and ref names (the names of branches and tags) are all checked. When scanning file contents and names, the gateway skips lines that already exist in the old version of the same path at the destination; if the path changed or there is no old version, it checks the content as new. The gateway reads the raw bytes of binary files and also checks the files behind Git LFS pointers. If it cannot read an LFS file, it refuses the push.
- **Every push asks GitHub for the repository's visibility instead of trusting a local list.** The gateway calls `GET /repos/<owner>/<repo>` with its own token and reads the `private` field. If the lookup fails, it retries after 1, 2 and 4 seconds, four attempts in total including the first. If visibility still cannot be confirmed, it scans the push as public and does not skip the keyword check.
- **The gateway ignores allow markers written in files.** The gateway ignores all inline allow markers, and it also ignores environment variables passed by the caller. A false positive in file contents can be registered as an exception by repository, path and rule; activating that exception still requires `sudo -k` authentication.

Below is an example of a block, written with a placeholder domain:

```text
[gitgator] refused: blocked: content pushed to github.com/me/blog matched 1 sensitive rules
  repo visibility: public
  _config.yml (3f2a91c0):12  kw:intranet.example.com  intranet.example.com

  If this is a false positive: run the command below in your gitgator checkout (it shows the diff and the activate command); or change the content and push again
    gitgator allow add github.com/me/blog _config.yml kw:intranet.example.com
```

When you investigate, look at where it matched first, and do not paste full output containing real internal words into a public issue. The registration command in the output is only a lead; do not copy and run it before checking. Once you are sure it is a false positive, check the repository, file path and rule, then register it with `gitgator allow add` and activate it as prompted. You get one registration command per matched file and rule, with at most 5 listed at a time (the example has only one match, so only one command); matches in commit messages, file names or ref names cannot be allowed this way.

To see how your own pushes would be handled before installing anything, open the [gitGator online lab](/labs/gitgator/): guess the outcome first, then push in the browser terminal and see whether the gateway lets it through or blocks it. The lab's verdict logic, rules and refusal messages come from the gitGator source code.

## When in doubt, refuse

The gateway sits between you and GitHub. The worst failure is not a wrong block but the two sides disagreeing: your machine reports success while GitHub has nothing, or the other way round.

So forwarding happens inside pre-receive, with GitHub as the single source of truth:

1. When a push reaches the gateway, it first refreshes its cache from GitHub. Then `pre-receive` (the hook Git runs before updating refs) reads a snapshot of GitHub's refs and compares the old value of each ref being updated with GitHub's current value. If someone updated the branch after the cache refresh, the snapshot and the old value disagree, and the gateway refuses the push; if the snapshot cannot be read, nothing is forwarded either. If your branch is behind, run `git pull --rebase` in your working repository, resolve any conflicts, and push again; that pull goes straight to GitHub, not through the gateway.
2. It forwards with `git push --atomic --force-with-lease`, using that snapshot as the lease value. When several branches are pushed together and GitHub rejects one, none of them is updated.
3. If GitHub explicitly rejects the push, the whole push fails, and the pending refs are not written to the gateway's cache. What step 1 refreshed into the cache from GitHub is kept.
4. If the network times out or there is no clear result, the gateway reads GitHub again to check: the push counts as successful only if every ref it was meant to update or delete is in the expected state. Otherwise it reports "result unknown": fetch and check those branches or tags first, and **do not simply push again**. If you were pushing a deletion, confirm whether the ref still exists on GitHub; a ref left in your local repository is not evidence.

The gateway cannot update its own branches first and forward afterwards. [Git does not use the exit code of `post-receive` to change the push result](https://git-scm.com/docs/githooks#post-receive): it can pass messages back to the client, but when forwarding fails, your machine may still report success.

## What it costs to install

- **It is slower.** Before every push, the gateway refreshes its cache from GitHub, then checks and forwards the push. On December 16 I pushed 4 times with 0.2.1 (later versions added several hundred secret rules, and I have not measured again), each with 1 to 2 commits, and the gateway log recorded 6 to 10 seconds for checking and forwarding. That excludes the cache refresh before the push and is not the duration of the whole `git push`.
- **If the gateway breaks, you cannot push to the GitHub repositories under `owners`.** Use `gitgator doctor` to self-check; `--fix` asks before fixing each item. To investigate a specific push, use `gitgator log` to see the routing and gateway records. Before uninstalling, run `gitgator uninstall --dry-run` to see which settings it will touch. A real uninstall prompts you to delete the gateway write token on the web and continues only after confirming the token no longer works; uninstalling does not restore the write authorizations you revoked earlier.
- **Your account no longer has a `gh` login with write access.** Creating repositories, changing settings and merging pull requests move to the web. `fetch`, `pull` and `clone` still go straight to GitHub: the credential helper takes a read-only Contents token from Keychain per owner, and `gh-read` uses the same token to read the GitHub API. The read-only token cannot push code, but it can read the private repositories it was granted; it is not a sandbox that keeps private code from being read.

The browser is outside this gate: once you are signed in, you can still edit files directly on GitHub's website. Adding an SSH public key or issuing a token usually requires re-authenticating in [GitHub sudo mode](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/sudo-mode); after that, you will not be asked again for 2 hours. My own practice is to give the agent a separate browser profile that is not signed in to GitHub. That is a working convention, not isolation enforced by gitGator.

Two more boundaries are outside gitGator's reach: **an administrator on this Mac can change the gateway, and the GitHub account owner can issue new write credentials.**

## Install from npm

### Before you install

You need macOS (Apple silicon or Intel), Command Line Tools, Node.js 24.22.2 or later, and a GitHub account. Before running the install command below, set up pnpm's global bin directory. The installer creates a private repository `gitgator-canary` under each account or organization in `owners` (using `-2`, `-3` and so on if the name is taken) to test the gateway. Uninstalling does not delete it; if you want it gone, delete it yourself on GitHub's website.

The first activation runs the install code with administrator privileges, so you have to trust the downloaded package and the Node.js on this machine. Pinning a version and checking a hash tells you which file you installed; it does not prove the code is safe. If this Mac still has scripts that must push directly to GitHub, plan their migration before installing.

The gateway write token is a [classic PAT](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-personal-access-token-classic) with the `repo` and `workflow` scopes. **`owners` limits which pushes the gateway accepts. Which repositories the token can reach is still decided by GitHub and your organizations' permission settings.** If your organization does not allow classic PATs, or your account can reach repositories you do not want this token to touch, do not install it. Enter the token only in your own terminal when the installer asks for it; do not paste it into a chat, a script or a public issue.

### Install and verify

The example below installs `0.4.1` from npm; you can check [the GitHub release for the same version](https://github.com/cognirail/gitgator/releases/tag/v0.4.1) first. The latest version, manual and changelog are collected on the [gitGator project page](/projects/gitgator/). Run it in your own terminal as your everyday account, and do not prefix the commands with `sudo`; the CLI will prompt when it needs administrator confirmation.

```sh
pnpm add -g gitgator@0.4.1
gitgator install
```

The installer creates the private test repository (the canary) and verifies that the gateway can write to it and also blocks a sample test secret. It then issues a read-only token for each owner and walks you through revoking **this machine's** write authorizations on the web, keeping credentials that other devices or CI still use. Only after confirming that direct writes over SSH, HTTPS and the API are refused, and that the gateway can still write, does it turn on the global push rewrite and run a real push through a freshly cloned test repository.

If it is interrupted, run `gitgator install` again to resume. For step-by-step installation, revoking access and uninstalling, see [the manual for that version](https://github.com/cognirail/gitgator/blob/v0.4.1/docs/manual.en.md).

The installer prints "Step N" as it goes. Wait until it reports "Step 7 done: the global push rewrite is on" before letting an agent work in your repositories. The global rewrite alone is not enough: if old write credentials have not been revoked, the gateway is not the only way out.

The keyword list lives in `~/.config/gitgator/keywords`; do not commit it to a repository. To add words day to day, use `gitgator keywords add` and activate as prompted; saving the local file alone does not change the rules the gateway enforces.

Once it is installed, day-to-day work is still a plain `git push`. I do not need to give the agent an extra "remember to check first" instruction: it and I both use the same ordinary account, and the write credential is not in that account.
