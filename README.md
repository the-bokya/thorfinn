<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/shield-dark.svg">
    <img src="docs/brand/shield-light.svg" width="220" alt="A round shield with the rune thurs, and the name Thorfinn in runes around it">
  </picture>
</p>

<h1 align="center">Thorfinn</h1>

<p align="center">
  <b>Sandboxes, a shared memory and an orchestrator for AI agents, on your own server.</b><br>
  <a href="#what-it-does">What it does</a> · <a href="#screens">Screens</a> · <a href="#how-it-works">How it works</a> · <a href="#setup">Setup</a> · <a href="#security">Security</a>
</p>

<p align="center"><sub>Work in progress. It is still being built, and things change without notice.</sub></p>

<br>

![The live view: agents at work, a command that waits for approval, and the path they found](docs/screenshots/01-live.png)

Every agent gets a small virtual machine of its own that you can throw away. Fork a running one with its memory, let an orchestrator hand out the work, and collect what the agents learn in one place. It is built with red teaming in mind.

## What it does

- **Sandboxes.** Firecracker virtual machines with Ubuntu. Create, pause, hibernate, snapshot and restore them. A fork copies the disk and the memory, so running programs carry on in the copy.
- **Agents.** Each sandbox runs [opencode](https://opencode.ai). Its own web interface is in the panel, next to a terminal.
- **Orchestration.** Orchestrators are agents that start sandboxes, give out tasks and read the results. Risky steps wait for your approval, unless you turn on auto-approve.
- **Live view.** A page about the current work, drawn by the orchestrator's model from real controls: message an agent, approve a command, stop it.
- **Knowledge base.** Agents record facts, notes and state with a small command, `kb`. Entries have tags and boxes. Steps that led to one another form a chain, drawn as a graph.
- **Network rules.** Allow or deny by domain, IP address and port, for all sandboxes or one. Public addresses and single ports can be attached to a sandbox.
- **Model providers.** Add as many as you like, hosted or on your own server, and pick a model from any of them for each sandbox.
- **Private GitHub repos.** Save a read-only token in Settings, and your sandboxes can clone and fetch them, and read their issues and pull requests. No sandbox sees the token.
- **Chat on Telegram.** Link your account to your bot, and write to your orchestrator from your phone. It answers at once, also in the middle of a long step, and tells you when work is done.
- **Users and roles.** Everybody has their own sandboxes, orchestrators, knowledge, model providers, GitHub token, Telegram bot and settings, and does not see those of others. Admins manage the users and the server, and can view the panel as any user.

## Screens

The live view is at the top. The data in all pictures is made up.

### Chain

How one step led to the next, with one lane per system.

![Chain](docs/screenshots/02-chain.png)

### Agent

opencode, running inside the sandbox.

![Agent](docs/screenshots/03-agent.png)

### Drawn view

A question to the knowledge base, answered as a page.

![Drawn view](docs/screenshots/04-view.png)

<table>
<tr>
<td width="50%" valign="top"><b>Sandboxes</b><br>All sandboxes and their forks as a tree.<br><br><a href="docs/screenshots/05-sandboxes.png"><img src="docs/screenshots/05-sandboxes.png" alt="Sandboxes"></a></td>
<td width="50%" valign="top"><b>Terminal</b><br>A shell in the sandbox.<br><br><a href="docs/screenshots/06-terminal.png"><img src="docs/screenshots/06-terminal.png" alt="Terminal"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>Orchestrator</b><br>The agent that gives out the work.<br><br><a href="docs/screenshots/07-orchestrator.png"><img src="docs/screenshots/07-orchestrator.png" alt="Orchestrator"></a></td>
<td width="50%" valign="top"><b>Knowledge</b><br>Entries, with boxes, tags and filters.<br><br><a href="docs/screenshots/08-knowledge.png"><img src="docs/screenshots/08-knowledge.png" alt="Knowledge"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>Network</b><br>Public addresses, open ports and rules for all sandboxes.<br><br><a href="docs/screenshots/09-network.png"><img src="docs/screenshots/09-network.png" alt="Network"></a></td>
<td width="50%" valign="top"><b>Users</b><br>Roles, limits, SSH keys, and viewing the panel as a user.<br><br><a href="docs/screenshots/10-users.png"><img src="docs/screenshots/10-users.png" alt="Users"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>Network of a sandbox</b><br>What one sandbox may reach.<br><br><a href="docs/screenshots/11-sandbox-network.png"><img src="docs/screenshots/11-sandbox-network.png" alt="Network of a sandbox"></a></td>
<td width="50%" valign="top"><b>Snapshots</b><br>States to go back to, or to fork from.<br><br><a href="docs/screenshots/12-snapshots.png"><img src="docs/screenshots/12-snapshots.png" alt="Snapshots"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>Prompt and keys</b><br>System prompt, variables and model of one sandbox.<br><br><a href="docs/screenshots/13-prompt.png"><img src="docs/screenshots/13-prompt.png" alt="Prompt and keys"></a></td>
<td width="50%" valign="top"><b>History</b><br>What happened to a sandbox.<br><br><a href="docs/screenshots/14-history.png"><img src="docs/screenshots/14-history.png" alt="History"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>New sandbox</b><br>Size, template and limits.<br><br><a href="docs/screenshots/15-new-sandbox.png"><img src="docs/screenshots/15-new-sandbox.png" alt="New sandbox"></a></td>
<td width="50%" valign="top"><b>Command palette</b><br>Every action from the keyboard.<br><br><a href="docs/screenshots/16-command-palette.png"><img src="docs/screenshots/16-command-palette.png" alt="Command palette"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>Activity</b><br>Who did what, over all sandboxes.<br><br><a href="docs/screenshots/17-activity.png"><img src="docs/screenshots/17-activity.png" alt="Activity"></a></td>
<td width="50%" valign="top"><b>Settings</b><br>Model, prompt and checks for everyone.<br><br><a href="docs/screenshots/18-settings.png"><img src="docs/screenshots/18-settings.png" alt="Settings"></a></td>
</tr>
<tr>
<td width="50%" valign="top"><b>Account</b><br>Your share of the server, password and sign-ins.<br><br><a href="docs/screenshots/19-account.png"><img src="docs/screenshots/19-account.png" alt="Account"></a></td>
<td width="50%" valign="top"><b>Sign in</b><br>The door.<br><br><a href="docs/screenshots/20-sign-in.png"><img src="docs/screenshots/20-sign-in.png" alt="Sign in"></a></td>
</tr>
</table>

## How it works

| Part | What it is |
|---|---|
| `backend/` | The panel (FastAPI, SQLite) and the gateway, a separate process that does DNS and web filtering for the sandboxes |
| `web/` | The interface (React, Tailwind, shadcn/ui, OpenUI) |
| `guest/` | The Ubuntu image: opencode, `kb`, and a small agent that takes commands from the server |
| `laya/` | An optional local classifier that decides which agent actions are allowed, asked about or denied |
| `deploy/` | Install script and systemd units |

The panel starts Firecracker through its jailer, and talks to the guest over vsock, not over the network. Prompts, variables and model settings reach a sandbox through a metadata service and can change while it runs. Sandboxes reach one address on the server: the gateway, which also serves the knowledge base and the orchestrator's tools.

## Setup

You need:

- an x86-64 server with `/dev/kvm`, Docker (only to build the guest image) and Python 3. It is developed on Ubuntu 26.04. The install script uses `apt` and systemd
- SSH access to it with passwordless `sudo`, and `rsync` on both sides
- Node.js and npm on your own computer, to build the interface
- an API key for a model with an OpenAI-compatible API

```sh
cd web && npm ci && cd ..
deploy/push.sh you@your-server
```

The script copies everything to `/opt/sandbox-panel` and installs it there. It downloads Firecracker, a kernel and the classifier model, and builds the guest image, so the first run takes a while. It makes a sparse 600 GB disk file in `/var/lib/sandboxes`. It is safe to run again, and running sandboxes keep running.

Then open a tunnel and sign in as `admin` with the password the script made:

```sh
ssh you@your-server sudo cat /etc/sandbox-panel/password
ssh -N -L 8700:127.0.0.1:8700 you@your-server
```

Open <http://localhost:8700>. You are asked to choose your own password, and the file with the first one is then deleted. Add a model provider in Settings and choose a model.

To let somebody else in, add them under Users, along with their public SSH key. That key opens a tunnel to the panel as the system user `thorfinn`, without a shell:

```sh
ssh -N -L 8700:127.0.0.1:8700 thorfinn@your-server
```

If you lock yourself out: `cd /opt/sandbox-panel/backend && sudo ../venv/bin/python -m panel.users reset admin`

## Security

- The panel listens on 127.0.0.1 only, so SSH is the way in. Do not put it on the internet.
- Each sandbox is a virtual machine with its own kernel, network namespace and jail. Sandboxes cannot reach each other or the server's own ports, apart from the gateway.
- opencode's interface comes from inside the sandbox, so it is not trusted. It gets its own web origin and cannot call the panel.
- Every request is checked for the user's role and for who owns the sandbox, for admins too. Routes without a rule are for admins only.
- An admin sees the things of somebody else only by viewing the panel as that user. A bar shows it all the time, and Activity records it for both, with both names.
- Users cannot point the server at itself or at private networks when they add a model provider.
- No sandbox gets the key of a model provider from Settings, not even one of an admin. An admin can let a user use the admins' providers, without showing the keys. Model calls go through the server, which adds it.
- The GitHub token works the same way: git in a sandbox fetches through the server, which adds the token. Only clone, fetch, and reading issues and pull requests go through, so nothing can be pushed or changed with it, and the sandbox's network rules for github.com and api.github.com still hold. Every sandbox of that user can read the repos the token covers, so give it only the ones you need.
- Password hashes, provider keys, variables, the GitHub token and the Telegram token are encrypted in the database with AES-256-GCM. The key is in `/etc/sandbox-panel/key`, for root only. Back it up apart from the database: one is useless without the other.
- The Telegram bot obeys only the account that was linked with a one-time link, and only in a direct message. Whoever can use that Telegram account can tell your orchestrator what to do.
- Passwords are hashed with scrypt. Sign-ins can be ended, and guessing is slowed down.

Limits to know about:

- **User accounts are new.** Their tests in `tests/users.py` pass, but they have seen little real use. Start with people you trust.
- The panel runs as root, because it manages virtual machines and networks.
- An agent has root inside its sandbox. The classifier and approvals are a help, not a wall. For hard limits use network rules.
- Admins can get to everything, including other people's sandboxes, by viewing the panel as them. Agents can read the variables of their sandbox, and a model key set for that sandbox alone.
- What agents write in the knowledge base is their claim, not a fact. Other agents read it too, so one that was tricked can mislead the rest.
- Nobody outside the project has audited it.

## Tests

They run on the server, against the real panel, with temporary sandboxes that they delete.

```sh
cd /opt/sandbox-panel
sudo venv/bin/python tests/e2e.py          # sandboxes, network, files, knowledge. Or only some: e2e.py net know
sudo venv/bin/python tests/users.py        # accounts, and what one user can reach of another
sudo venv/bin/python tests/github.py       # private GitHub repos, against a stand-in for GitHub. Runs anywhere
sudo venv/bin/python tests/chat.py         # Telegram chat, against a pretend Telegram. Runs anywhere
sudo venv/bin/python tests/alerts.py       # when alerts go out. Runs anywhere
sudo venv/bin/python tests/agents.py       # agents and approvals, with a scripted model
sudo venv/bin/python tests/events.py       # events between agents, with a real model
```

`tests/ips.py` checks public addresses from outside. How to run it is at its top.

## Use

Red team only systems that you own or have written permission to test.
