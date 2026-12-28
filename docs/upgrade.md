# Upgrading

Xenibase is versioned as one unit: server, agent, UI, and the bundle's
configuration ship together under one tag (`v1.2.3`). Within a major
version an upgrade is "check out the new tag and run the installer".

## Before you start

- Read the release notes in [CHANGELOG.md](../CHANGELOG.md) for the tag.
- Check the last nightly metadata self-backup succeeded (Settings → Backup
  checks). It is your way back if anything goes wrong.
- Keep your copy of `deploy/compose/.env` and the backup key at hand.

## Upgrade the bundle (the control node)

> **Recommended:** run `./upgrade.sh <tag>` rather than the commands in this
> block. It builds first, backs up the metadata database with nothing writing
> to it, checks the result, and rolls back by itself if the new version
> doesn't become healthy
> ([deploying](deploying.md)). The list after the block says what an upgrade
> does either way.

```sh
cd xenibase
git fetch --tags
git checkout v1.2.3            # the new release
cd deploy/compose
./install.sh                   # keeps .env; rebuilds images; restarts what changed
```

What happens:

1. The images are rebuilt from the new tag.
2. `docker compose up` replaces the containers whose image or configuration
   changed. xenibase-server runs the metadata migrations (goose) on start,
   before it serves anything; a migration that fails leaves the old schema
   in place and the server refuses to start. (A migration that succeeded
   can't be undone by starting the old version: see
   [rolling back](#rolling-back).)
3. The installer recreates the poolers so they read this version's
   configuration (their config files are bind-mounted, and a checkout
   replaces them, which compose doesn't notice). Connected clients
   reconnect (a second or two).
4. The bundled agent restarts with the new version. Running operations are
   resumed by the new server: every step is idempotent. The old server
   hands back the attempt it was running when it stops, so a restart does
   not use up an attempt (an operation on its last attempt runs again
   rather than failing). Only a server that crashes or is killed before it
   could hand back costs the operation an attempt; one killed on the last
   attempt gets one more run, which finds finished work done, before the
   operation gives up. An operation of a kind the new server no longer
   runs fails after a day, saying so.
5. Migrations may queue one-off `apply_settings` operations (for example,
   00018 gives older shared projects their `temp_file_limit`); they finish
   in the background and show on Operations. From 00063 a project has at
   most one exclusive operation queued or running, so a migration that
   queues one must skip projects that already have one.

Check afterwards: `docker compose exec xenibase-server
xenibase-server -version` shows the new version, Nodes shows every agent
healthy, and Operations shows nothing failed.

## Remote nodes

Agents on other nodes must run the same **major** version as xenibase-server
and a minor version at least as new: upgrade the agents first, then the
server. xenibase-server sends no work to an agent of another major version or
an older minor (an older agent doesn't know the new work) and shows it on
the Nodes page; a newer minor or any patch version is fine. Replace the agent binary (or image) on each node and restart it; its
state directory keeps its identity, so it needs no new registration.

Agents accept only the client certificate serials xenibase-server gives
them (the allow list, kept in `client-serials.json` in the state
directory) once a server has given them one. An agent never given a list
accepts any `xenibase-server` certificate of the agent CA, so an agent
upgraded before the server keeps working; and for 31 days after its first
list it still accepts a certificate from a server from before allow lists.
With several servers on one metadata database, upgrade them all within
that time.

## PostgreSQL minor versions

Each major's image is built from a pinned minor release:
`PG17_RELEASE` and `PG18_RELEASE` in `deploy/images/postgres/Dockerfile`
(17.11 and 18.6 in this release; a new Xenibase release raises them, or
pass `--build-arg PG18_RELEASE=18.7`). Rebuild the images (`./install.sh`
does it; on remote nodes `make pg-image`, or pull them). Each is tagged
twice: `xenibase-postgres:18-walg3.0.9`, which instances use, and
`xenibase-postgres:18.6-walg3.0.9`, which keeps the previous release on
the node after you rebuild onto a newer one. To go back after a bad minor
release, point the major tag at it again (`docker tag
xenibase-postgres:18.6-walg3.0.9 xenibase-postgres:18-walg3.0.9`) on each
node; instances move back at their next restart. Every node built from the
same checkout runs the same release. Each instance then shows "18.x
available" on its node's page, and Xenibase restarts the instances that are behind, one at a
time, in the weekly maintenance window (Admin → Nodes; default Sunday
02:00–06:00 UTC). The poolers hold clients for each restart. **Upgrade now**
on the same panel does one immediately. See [moves and Postgres
versions](moves.md#minor-upgrades-and-the-maintenance-window).

The shared cluster from `compose.yaml` has no agent, so it is not part of
the sweep. Recreate it yourself in a quiet moment; shared projects on it
are unavailable for the restart (usually under a minute):

```sh
docker compose pull shared-pg
docker compose up -d shared-pg
```

## PostgreSQL major versions

Xenibase offers the majors in `XENIBASE_PG_VERSIONS` (default 17 and 18).
Projects move to a newer one with a major upgrade (Project Settings →
Compute → Postgres version), a logical-replication move that pauses writes
for a few seconds. See [moves and Postgres versions](moves.md#major-upgrades).

## Moving from V2 (PGDock)

V4.1 renamed the product (PGDock became Xenibase) as a clean break, so an
install on `v2.0.0` or `v2.1.0` can't be upgraded in place. Install V4.1
on a new server and move the projects across one at a time:
[Moving from V2 to V4.1](upgrade-v2-to-v4.md) is the runbook. The sections
below say what each version changed.

## Upgrading to V3

- **Standby pooler and status page** (migrations 00020 and 00021): nothing
  changes until you add a second pooler host ([edge poolers](edge-poolers.md))
  or run `xenibase-status` ([status page](status-page.md)); the single
  pooler of the bundle carries on as before.
- **Shared clusters restart once.** Every Postgres instance now runs
  `wal_level=logical`, so moves can copy from it. Agent-run instances pick
  it up the next time they are recreated (a restart from the UI, or the
  maintenance window). Recreate the compose shared cluster after upgrading
  (`docker compose up -d shared-pg`) so that shared projects can move by
  logical replication. Until then they move by dump and restore.
- **pg_hba for moves.** The bundle's `shared-pg-hba.conf` gains one rule
  for move logins from its Docker network, and agents add a similar rule
  to every running instance when they start, and to each instance they
  start later (`XENIBASE_AGENT_MOVE_ALLOW`, default the private ranges).
  Upgrade and restart the agents on remote nodes before moving projects
  there. A move whose target can't log in fails at its first step and rolls
  back, changing nothing.
- **Moves pause webhooks and skip jobs.** While a project is moving or
  upgrading, webhook deliveries wait and scheduled job runs are skipped, as
  during a promotion in V2.
- New migrations 00022 (moves, the `moving` and `upgrading` statuses),
  00023 (Postgres releases, minor-upgrade history), 00024 and 00025 (HA:
  etcd members, HA members, failover history, SLA probes and
  availability).
- **HA** needs the new `xenibase-postgres` images (they now carry Patroni;
  `./install.sh` and `make pg-image` build them) on every node, the agents
  of V3, and the etcd cluster set up once (Admin → Nodes). Agents pull
  `gcr.io/etcd-development/etcd:v3.6.5` when asked to run a member; open
  ports 2379–2380 between the three etcd nodes. See [HA](ha.md).

- **Billing** (migration 00026) publishes a first price book with
  placeholder prices and gives every organisation a billing account on the
  Free plan. Nothing is invoiced for months before the upgrade, and
  invoices aren't issued until you turn on automatic issue (Admin →
  Billing → Settings), so you can set real prices and your company's
  details first. A **Pro** quota plan is added between Personal and Team
  (an existing quota plan named Pro is kept as it is). See
  [Billing](billing.md).
- **Payments** (migration 00027, reworked in V4.1) are off until you configure
  the wallet provider: `XENIBASE_ISWALLET_BASE_URL`, `XENIBASE_ISWALLET_API_KEY`,
  `XENIBASE_ISWALLET_WEBHOOK_SECRET` and `XENIBASE_ISWALLET_OWNER_PREFIX`. Set the
  provider's webhook to `https://<your Xenibase>/api/v1/payments/webhooks/iswallet`;
  it must be reachable from the internet. Dunning starts
  for invoices past their due date once the server runs, but nothing is
  deleted for non-payment unless you turn it on (Admin → Billing →
  Settings). See [Payments](payments.md) and [the wallet provider](iswallet.md).
- **The Free tier** (migration 00028): idle Free projects are paused after
  7 days without client connections (owners are warned a day before) and
  archived after 90 days paused. The activity clock of every existing
  project starts at the upgrade. The bundle sets `XENIBASE_WAKER_ADDR`, the
  waker that wakes paused projects; with pooler hosts elsewhere, point it
  at the server's private address. Archiving needs backup storage. Open
  signup can use Cloudflare Turnstile (`XENIBASE_TURNSTILE_SITE_KEY`,
  `XENIBASE_TURNSTILE_SECRET`) and caps accounts per IP a day
  (`XENIBASE_SIGNUPS_PER_IP`, default 3). See [The Free tier](free-tier.md).
- **Support, revenue and legal** (migration 00029):
  - It adds tickets, the `support` platform role, legal documents with
    acceptances, and daily MRR snapshots.
  - On first start, the server publishes template SLA and DPA documents
    as version 1, and the terms gain an acceptable use policy. Review and
    replace them before launch ([Legal documents](legal.md)).
  - Support email needs `XENIBASE_SUPPORT_EMAIL` and
    `XENIBASE_SUPPORT_INBOUND_SECRET`, with the provider's inbound webhook
    at `https://<your Xenibase>/api/v1/support/inbound/email`.
  - WhatsApp needs the `XENIBASE_WHATSAPP_*` variables and Meta's webhook
    at `https://<your Xenibase>/api/v1/support/whatsapp`.
  - See [Support](support.md).
- **Capacity and costs** (migration 00030):
  - Every existing node becomes `manual`, `active`, in the region named
    by `XENIBASE_REGION` (default `eu-central`), with no cost.
  - Enter what each node costs under Platform → Capacity → Cost, so cost
    attribution can divide it, and record an exchange rate (Costs &
    margins → Exchange rates).
  - Nothing is bought until you set `XENIBASE_CLOUD_PROVIDER=hetzner` (with
    its variables) and a monthly budget.
  - See [Capacity and costs](capacity.md).

- **Regions** (migration 00031):
  - A `regions` table is created from the nodes' regions plus
    `eu-central`; every project is placed in its node's region.
  - The pooler generation moves to a per-region table; pooler hosts in
    the home region carry on with the same generation.
  - Nothing changes for a single-region install. To add one, see
    [Regions and data residency](regions.md).
  - Upgrade the agents with the server: HA members get
    `XENIBASE_ADMIN_USER`, which base backups of HA projects need.

- **Query insights** (migration 00032):
  - New tables for statistics, texts, snapshots and slow queries. Insights
    start with a baseline at the first read after the upgrade.
  - Rebuild or pull the Xenibase Postgres image (it now includes hypopg);
    existing dedicated instances get it at their next recreation or minor
    upgrade.
  - Without billing, set `XENIBASE_INSIGHTS_PLANS=all` so shared projects
    get insights too. See [Query insights](query-insights.md).

- **Hardening (M27)** (no migration):
  - Existing HA clusters get Patroni's `failsafe_mode` from xenibase-server
    the first time it sees their leader after the upgrade; nothing to do.
  - `XENIBASE_WAKER_ADDR` must be reachable from xenibase-server itself as
    well as the poolers: the server checks it for the `waker_down` alert,
    and doesn't pause Free projects while it can't reach it.
  - Admins are asked to confirm refunds, manual payments, credit notes,
    event attribution, price book publishing and org billing terms with
    their password or code.
  - Before opening Lagos, work through [the Lagos launch](lagos-launch.md).

## Upgrading to V3.1

- **Failure domains** (migration 00033): nothing changes until you
  record domains. Then record each node's rack (Platform → Nodes → the
  node → Failure domain) and look for the banner on the Nodes page (or a
  `failure_domain` alert) listing HA pairs, etcd members or pooler hosts
  that share one. New Hetzner servers go into `xenibase-<region>` spread
  placement groups that Xenibase creates; the API token needs to be able to
  manage placement groups (a read-and-write token can). See
  [Failure domains](failure-domains.md).
- **etcd per region** (migration 00034): the existing etcd cluster becomes
  its nodes' region's cluster, and every HA instance is recorded as using
  it. Set up a cluster in each other region with HA projects (Platform →
  Nodes → etcd cluster for HA, pick the region), then use **Move to the
  region's etcd** on each of those projects' HA cards. Upgrade the agents
  with the server: member replacement uses a new agent endpoint.
- **Announced maintenance** (migration 00035): from this release the
  weekly window's minor upgrades **wait for an announcement** before
  switching over an HA project. Announce the next window (Admin →
  Incidents → Schedule maintenance) at least 72 hours ahead, or set
  `XENIBASE_MAINTENANCE_REQUIRE_ANNOUNCEMENT=false` to keep upgrading HA
  projects in every window, as V3 did. Announcements email organisation
  owners and admins, so check the SMTP settings first.

## Upgrading to V4

- **Backend services' foundation** (migration 00036): nothing changes for
  existing projects; backend services are off until a project turns them
  on. To serve them, set `XENIBASE_API_DOMAIN` and `XENIBASE_EDGE_SECRET` on
  xenibase-server, point a wildcard DNS record and certificate for
  `*.<domain>` at each region's xenibase-edge, and run xenibase-edge there with
  the same secret ([Backend services](backend-services.md)). Rotating the
  master key also re-seals the projects' signing keys.
- **Auth core** (migration 00037, project schema version 2): projects with
  backend services get the `xb_auth` tables within a minute of the upgrade
  (the reconciler applies them; nothing to run). Auth emails go through the
  platform SMTP at 30 an hour per project until a project sets its own; set
  up the platform SMTP first if it isn't. xenibase-edge needs this release too:
  upgrade xenibase-server first, then the edges.
- **Auth: phone, OAuth, MFA, hooks** (migration 00038, project schema
  version 3): the auth email queue is renamed and widened to SMS and
  WhatsApp, and projects with backend services get a `<db>_auth_hook` role
  and the OAuth and MFA tables within a minute (nothing to run). To offer
  phone sign-in on the platform's accounts, set the Termii and WhatsApp
  template variables ([Backend services](backend-services.md#platform-sms-and-whatsapp-operators));
  without them only projects with their own provider can use it. Upgrade
  xenibase-server first, then the edges.
- **Request roles become logins** (migration 00039): each project's
  `<db>_anon`, `<db>_user`, `<db>_service` and `<db>_auth_hook` get
  passwords and pooler entries, and the edge login loses its memberships of
  them, within a minute of the upgrade. Edges still on the previous release
  switch roles from the edge login, which is no longer allowed: their data
  API and hook requests fail until they are upgraded. Upgrade the edges in
  the same window as xenibase-server (a new edge works with an older
  xenibase-server, so upgrading the edges first avoids the gap).
- **Storage** (migration 00040, project schema version 4): projects with
  backend services get the `xb_storage` schema within a minute (nothing to
  run). Files are kept in each region's backup storage target, so the
  region needs one (the in-country one for data-residency projects), and
  xenibase-edge needs network access to it, as do browsers and apps for large
  uploads (presigned URLs point at the store). Plans gain the limits
  `file_storage_mb`, `storage_egress_mb_per_month`,
  `image_transforms_per_month` and `upload_max_mb`. To purge a Cloudflare
  CDN when a bucket goes private, set `XENIBASE_CDN_CLOUDFLARE_ZONE_ID` and
  `XENIBASE_CDN_CLOUDFLARE_TOKEN` on xenibase-server. Upgrade xenibase-server
  first, then the edges.
- **Realtime** (migration 00041, project schema version 5): projects with
  backend services get the `xb_realtime` tables and functions within a
  minute (nothing to run). xenibase-edge needs to reach each region's
  session-mode pooler for realtime's `LISTEN` connections (the feed sends
  its address; `XENIBASE_EDGE_SESSION_ADDR` overrides it); without one it
  polls the outbox every second and broadcasts stay within one edge
  process. If a load balancer sits in front of the edges, let WebSocket
  upgrades through and give it an idle timeout over 25 seconds (the
  clients' heartbeat). Upgrade xenibase-server first, then the edges.
- **Read replicas** (migration 00042): nothing changes until a dedicated
  project adds one. HA standbys' billing stops counting members that were
  removed.
- **Spend caps for backend services** (migration 00043): an organisation
  at its spend cap gets slower backend services instead of none; nothing
  to do.

## Upgrading to V4.1

- **Plan limits for backend services** (migration 00044): plans gain
  monthly data API requests and monthly active users (Personal: 500,000
  and 10,000), and ceilings on statement timeout, rate limits and daily
  SMS codes. On an upgraded install the monthly limits start with the
  first full month after the upgrade. Review them under Admin → Plans
  ([quotas](operations.md#quotas-storage-locks-and-usage)) before turning
  backend services on for customers.
- **Billing add-ons** (migration 00045): longer point-in-time recovery and
  backup retention, and per-region premiums. Price books published before
  the upgrade have no add-on prices: publish a new book with them before
  selling the add-ons.
- **Postgres version lifecycle** (migration 00046): every major in
  `XENIBASE_PG_VERSIONS` starts as supported; nothing changes until you
  deprecate one (Admin → Platform → Postgres versions).
- **Status subscribers** (migration 00047): with `xenibase-status` running,
  paying organisations' owners and billing contacts are subscribed to
  their components' incidents within the hour. Upgrade xenibase-status with
  xenibase-server and add the **billing** and per-region **backend services**
  components to `status.toml` (see `deploy/status/status.example.toml`).
- **Proposed maintenance** (migration 00048): HA minor upgrades waiting for
  an announced window now get a drafted announcement to confirm under
  Admin → Incidents → Scheduled maintenance. Nothing is sent until you
  confirm it.
- **Costs of backend services** (migration 00049): new cost categories
  edge, files and messages. Nodes can have the role `edge`. Set the share
  of shared nodes that edges use (**Edges' share of shared nodes** in the
  cost settings, [capacity](capacity.md)) if edges run
  on shared nodes.
- **Integrations** (migration 00050, project schema version 6): webhooks
  gain a description, metadata and overlapping secret rotation, every
  event carries `project_id` and `primary_key`, and the data API takes
  `Idempotency-Key`. The reconciler applies schema version 6 to projects
  with backend services within a minute; until it has, a write with an
  `Idempotency-Key` answers `503 idempotency_unavailable`. Receivers that
  parse `Xenibase-Signature` must accept several `v1=` values
  ([webhooks](webhooks.md#verifying-the-signature)) before anyone uses an
  overlapping rotation.
- **Settings the compose bundle passes on**: from this release the
  bundle's `compose.yaml` passes the optional settings these docs describe
  (payments, the Free tier's clocks,
  `XENIBASE_MAINTENANCE_REQUIRE_ANNOUNCEMENT`, the status page, the CDN purge,
  `XENIBASE_MASTER_KEY_PREVIOUS`, `XENIBASE_PG_VERSIONS`) from `.env` to
  xenibase-server. Before, setting them in `.env` had no effect.
- Upgrade xenibase-edge with xenibase-server: the cache, render workers and
  heartbeats need this release on both.

## Upgrading to 4.2.4

- **Old and new servers side by side**: a xenibase-server that finds the
  metadata database migrated by a newer release while it runs (checked
  every 30 seconds) logs `schema check: no longer taking operations`, stops
  claiming operations and answers `/readyz` with 503 until it is replaced.
  With more than one control-plane server, put `/readyz` in the load
  balancer's health check, and upgrade them one after another.

- **Projects' children keep their organisation** (migrations 00068 and
  00069): the tables that carry a project's `org_id` (members, their
  logins, saved queries, reaped sessions, editor preferences, dedicated
  requests) get a foreign key to `projects (id, org_id)` that follows a
  transfer. Rows an earlier transfer left under the old organisation are
  moved to the project's first. 00068 adds the keys without scanning;
  00069 checks the existing rows without blocking writes. Both are quick at
  the sizes these tables have. An older server still running during the
  upgrade can't transfer a project (the transfer fails and changes nothing)
  until it is replaced.
- **Retention** (migration 00070, two indexes built concurrently): reaped
  statements are removed after 30 days and with their project, and finished
  operations lose their parameters and step logs after 90 days, keeping the
  row as a summary ([what is kept](operations.md#what-is-kept)). On an
  install with years of operations the sweep prunes 500 every 5 minutes
  until it has caught up; the metadata backup taken before the upgrade
  keeps the full history.
- **Deleted projects' backups expire** (migration 00075): the nightly and
  archive backups of projects deleted before the upgrade, on platform
  targets, get their final backup's expiry, and at least a week from the
  upgrade; the hourly expiry then deletes them. Restore anything you still
  want from them into a new project before then. Backups in organisations'
  own buckets are not touched.
- **Backend services' grants** (project schema version 7, applied to
  every enabled project by the reconciler within seconds): the request
  roles lose `EXECUTE` on functions an extension installed, and the data
  API stops serving those. anon and user keep privileges only on what
  row-level security protects, and `SELECT` on the public tables: their
  grants on tables without it, materialized views and views that run as
  their owner are taken back and recorded in `xb_auth.withheld`, and come
  back by themselves once a table has row-level security. Before
  upgrading, run the security advisor on projects whose apps read through
  views or functions: a table it reports as `rls_disabled` that such a view
  or function reads with the publishable key will answer `403`. Enable
  row-level security on it, or list it as public.
- **Edge credentials** (migration 00061): the platform-wide
  `XENIBASE_EDGE_SECRET` now serves only the regions without their own API
  domain. **Before upgrading**, give every edge of a region with its own API
  domain its own credential: after the upgrade, run
  `xenibase-server -issue-edge-credential <edge name> -edge-region <region>`
  for each and put the printed value in that edge's `XENIBASE_EDGE_SECRET`
  ([Running xenibase-edge](backend-services.md#running-xenibase-edge)).
  Until you do, such an edge gets `403` for its region's feed and serves
  nothing; to keep the old behaviour while you switch, set
  `XENIBASE_EDGE_SECRET_ALL_REGIONS=true` on xenibase-server (deprecated).
  Edge nodes created before the upgrade carry the platform-wide secret in
  their cloud-init: issue them credentials too, and if any of them served
  a region with its own domain, rotate `XENIBASE_EDGE_SECRET` afterwards.
- **Pooler hosts no longer assign the floating IP.** xenibase-server's
  arbiter now moves it to the host keepalived makes MASTER, so make sure
  xenibase-server has `XENIBASE_FLOATING_IP_ID` and a Hetzner token
  ([edge poolers](edge-poolers.md)) before upgrading the pooler hosts. Then
  remove `XENIBASE_AGENT_HETZNER_TOKEN` and `XENIBASE_AGENT_FLOATING_IP_ID`
  from each host's `.env` (an agent that still has them logs a warning and
  ignores them) and revoke that token in Hetzner if nothing else uses it. To
  keep agent-side assignment, which also fails over while xenibase-server is
  down, set `XENIBASE_AGENT_ASSIGN_FLOATING_IP=true` instead.
- **Give each region with backend services a files target** (migration
  00082). Until now every edge held the credentials of its region's backup
  target, which can delete the region's backups. Nothing changes at the
  upgrade: files stay in the backup target, the server logs a warning and
  the `files_share_backups` alert fires. Then, per region: create a bucket
  for files (or credentials limited to `files/`), add it as a platform
  storage target, copy `files/` into it, set it as the region's **Files
  target**, and copy again ([regions](regions.md#files-target) has the
  steps). After that the feed carries only the files target's credentials.
- **Signed upload URLs made before the upgrade stop working**: a signed
  upload is now written as its signer and used once, which needs the
  token's row in the project's `xb_storage.upload_tokens` (project schema
  version 8, applied within minutes of the upgrade). Apps sign a new URL.
- **A project with stored files can't be moved to another region**; delete
  its files first ([regions](regions.md#projects-and-regions)).

## Upgrading from 4.2.4 to 4.2.5

Nothing to do first: 4.2.5 has no migrations and no new settings. Upgrade
as [above](#upgrade-the-bundle-the-control-node). [Remote
nodes](#remote-nodes) can follow in any order, before or after: a patch
version works with either server.

## Rolling back

Take the metadata self-backup before every upgrade; it is the way back.

Before the new server has started, check out the previous tag and run
`./install.sh` again. Once it has run a migration, do **not** just check out
the old tag: a release before V4.1 starts on a database a newer release
migrated without noticing, and runs on tables it doesn't know, which can
write wrong data without any error. Stop xenibase-server, restore the metadata
database from the self-backup (see [disaster recovery](disaster-recovery.md),
step 2), then check out the previous tag and run `./install.sh`. From V4.1
on, a server refuses to start on a database a newer release migrated, and
says to restore the backup.
