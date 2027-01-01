# infoserver-node

The HTTP server of [Infoserver](https://github.com/FranzVater/infoserver-base), a community
portal framework built with Node.js and PostgreSQL. Developed by Franz Vater since 2010.
Licensed under Apache 2.0.

One server process serves exactly one instance (one portal with its own content and database).

## Install on a new server

You do not need to clone this repo by hand: `setup_server.sh` sets up a fresh Ubuntu 26.04 server
completely, see
[Install on a new server](https://github.com/FranzVater/infoserver-instance-template#install-on-a-new-server).

## How it fits together

| Repo | Purpose |
|---|---|
| [`infoserver-base`](https://github.com/FranzVater/infoserver-base) | Libraries, processors, routes, administration pages and manuals, database schema |
| `infoserver-node` *(this repo)* | Server entry point (`server.js`), incoming mail router, npm dependencies |
| `infoserver-mod-*` | Optional modules (e.g. accounting, events, library, members) |
| Instance directory | Content (`works/`), configuration (`siteadmin/config/`), logs |

This repo contains only `server.js`, `mailer-router.js` and the npm dependencies. The
directories `lib/`, `ct/`, `processors/` and `routes/` are symlinks to `../infoserver-base/`;
the code there belongs to infoserver-base. Modules link their processors, libraries and route
files into infoserver-base with their `install.sh`; `server.js` registers module routes from
`lib/routes/` at start.

Because of these symlinks the server always runs with `--preserve-symlinks`, so that module
files resolve `../lib/…` inside infoserver-base and `node_modules` from this directory.

## Requirements

- Node.js 20 or later
- PostgreSQL 14 or later
- Apache 2 with `mod_proxy` as reverse proxy (production); the server listens on
  `127.0.0.1:3001` only
- Optional: Playwright/Chromium for PDF export

## Setup

Clone both repos side by side (the symlinks expect `../infoserver-base`) and install the
dependencies:

```sh
git clone https://github.com/FranzVater/infoserver-base.git
git clone https://github.com/FranzVater/infoserver-node.git
cd infoserver-node
npm install
```

Create the instance directory and its database with `new_instance.sh` from
[infoserver-instance-template](https://github.com/FranzVater/infoserver-instance-template) (see the
[infoserver-base README](https://github.com/FranzVater/infoserver-base#readme)). The instance
needs at least:

| File | Content |
|---|---|
| `siteadmin/config/instance` | `PWSalt` (password salt, `openssl rand -hex 8`), `ThisDomain`, `AdminAccounts` |
| `siteadmin/config/server.ini` | `[PortalDatabase]` connection, mail server, optional `[Auth] SuperPass=on` |
| `works/content/de/` | Pages and skin (`skin.site`), from [infoserver-instance-template](https://github.com/FranzVater/infoserver-instance-template) |

The server creates `siteadmin/config/server_secret` (key for signed image URLs and share links)
on its first start. None of these files belong in version control.

Tell the server which instance to serve, either in `instance.conf` next to `server.js`
(not in git) or in the environment:

```sh
echo "INSTANCE_DIR=/home/portal/my-instance" > instance.conf
```

Without `INSTANCE_DIR` the server does not start.

## Running

Manually, as the portal user (never as root):

```sh
cd infoserver-node
node --preserve-symlinks server.js
```

As a systemd service:

```ini
[Unit]
Description=Infoserver Node.js (port 3001)
After=network.target postgresql.service

[Service]
Type=simple
User=portal
WorkingDirectory=/home/portal/infoserver-node
ExecStart=/usr/bin/node --preserve-symlinks server.js
Restart=on-failure
RestartSec=5
StandardOutput=append:/home/portal/my-instance/log/instance.my-instance_msg
StandardError=append:/home/portal/my-instance/log/instance.my-instance_err

[Install]
WantedBy=multi-user.target
```

Restart the server after code changes; processors are cached per run.

Logging in needs HTTPS: the session cookie is marked `Secure`, so browsers do not send it back
over plain `http://…:3001`. Test through the reverse proxy (or another HTTPS front end); public
pages work without it.

## Incoming mail

`mailer-router.js` replaces the old procmail/Tcl mailer: it reads a mail from stdin, looks up the
routing in `is_mailer` / `is_queries`, checks the sender and forwards the mail. Example
`.procmailrc`:

```
:0
| INSTANCE_DIR=/home/portal/my-instance node /home/portal/infoserver-node/mailer-router.js
```

## Tools

General tools (search crawler, CalDAV import, orphaned pages, …) live in
`../infoserver-base/tools/` and run from this directory, so that they find `node_modules` and
`instance.conf`:

```sh
node --preserve-symlinks ../infoserver-base/tools/crawler.js
```

`tools/` here holds only symlinks that modules create (e.g. the publishing scripts of
infoserver-mod-events); it is not part of the repo.

## Documentation

The administrator manual ships with infoserver-base as pages of the portal
(`manual.admin.infoserver.book`), including setup, configuration, modules and the list of all
processors and routes.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
Copyright 2010 Franz Vater <FranzVater@videt.de>
