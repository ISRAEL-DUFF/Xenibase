# Changelog

Xenibase follows semantic versioning; server, agent, UI, and the install
bundle share one version (spec §11.5).

## Unreleased

## v4.2.5

### Added
- **Unlock a locked account.** A platform admin can clear the lock from too
  many failed sign-ins (Admin → Users → **Unlock**, or `POST
  /api/v1/admin/users/{user}/unlock`, audited as `admin.user.unlock`);
  locked accounts are marked, and `AdminUser` has `locked_until`. Before,
  a user whose reset email didn't arrive had to wait out the lock, up to 24
  hours. The sign-in error now says how long is left and that a password
  reset unlocks the account at once.
- **Why a login isn't synced, without a sync first.** `GET
  /api/v1/projects/{id}/manage-roles` reads the instance: `skipped` lists
  each of the owner's logins the poolers don't accept, and why (misnamed,
  no SCRAM password, role management off), and the new `owner_createrole`
  says whether the owner really has `CREATEROLE`. The Database roles panel
  shows both, and warns when the role disagrees with the switch.
- **Copy progress in moves and promotions.** While Postgres copies the
  tables, the replicate step logs the target's size against the source's
  every 30 seconds, so a long copy of one big table no longer looks stuck.
- Docs: reaching the metadata database (`docker compose exec metadata-db
  psql -U xenibase -d xenibase`), locked accounts, and renaming a login so
  the poolers accept it.
- Docs: [Changing a server's domain](docs/changing-domain.md), a runbook
  for moving a server to a new name and handing the old one to another
  server, without downtime for customers who switch in time.

### Security
- **Built with Go 1.26.12 and golang.org/x/net 0.64.** They fix five flaws
  the servers' HTTP code can reach: excessive CPU or memory from crafted
  trailers, hostnames, media types and multipart headers, and a proxied
  HTTP/2 connection pooled under the wrong host (GO-2026-7037, 7039, 7049,
  7051, 7052).
- Vite 8.4.6 for building the web UI and the JS SDK's tests
  (GHSA-p4f5-76q4-ffq7, critical). The flaw is in Vite's development
  server, which no Xenibase release runs.

### Fixed
- **A project promoted to dedicated while storage-locked stayed locked.**
  The promotion kept the shared tier's storage state, which enforcement
  never revisits for dedicated projects: the console kept saying
  "read-only: storage limit reached", and a project promoted while
  hard-locked kept its logins off. The next enforcement pass now releases
  dedicated projects: the state, the read-only default and the login lock.
- Docs: the upgrade guide's "Upgrading from 4.2.4" was about moving *to*
  4.2.4, and says so now.

### Upgrading
- Nothing to do first: no migrations and no new settings.

## v4.2.4

### Added
- **Xenibase and another app on one server, behind one Caddy.** Only one
  program can hold ports 80 and 443, so a second app (Taskiem) on the same
  server is now served by Xenibase's Caddy. `COMPOSE_FILE=compose.yaml:compose.cohost.yaml`
  in `deploy/compose/.env` turns it on for every `docker compose` call
  there, `install.sh`, `upgrade.sh` and its rollback included:
  `compose.cohost.yaml` joins `caddy` to an external network,
  `XENIBASE_COHOST_NETWORK` (default `cohost`, created by `install.sh` when
  missing), where the other app's containers are reached by name. The app
  writes its sites to `caddy.d/<app>.caddy` and its global options (such as
  `on_demand_tls`) to `caddy.d/<app>.global`, which the Caddyfile now
  imports inside its global block, and reloads Caddy with
  `docker exec xenibase-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`.
  Xenibase never touches those files. With co-hosting, port 80 redirects a
  host without a site to HTTPS on its own name rather than to the web UI
  (`CADDY_HTTP_REDIRECT`). The new guide `docs/cohosting.md` goes from a
  fresh server to Xenibase and Taskiem both running, with Taskiem's database
  a dedicated project, and doubles as the script for a rehearsal.
- **HTTP/3.** The bundle's Caddy publishes UDP 443 as well, so browsers
  can use the HTTP/3 Caddy already offers (open `443/udp` in the
  firewall; without it they stay on HTTP/2).
- **The shared cluster's memory and connections are settings.**
  `SHARED_PG_MAX_CONNECTIONS` (500), `SHARED_PG_WORK_MEM` (8MB),
  `SHARED_PG_MAINTENANCE_WORK_MEM` (256MB) and
  `SHARED_PG_AUTOVACUUM_MAX_WORKERS` (5) join `SHARED_PG_SHARED_BUFFERS` and
  `SHARED_PG_EFFECTIVE_CACHE_SIZE` in `.env`; `docs/cohosting.md` has
  profiles for a 32 GB server shared with Taskiem and for a 12 GB one.
  `preflight.sh` warns when the server has less RAM than the configured
  services need, a co-hosted app's share (`XENIBASE_COHOST_RESERVE_MB`,
  default 8192) included; it never fails on it.
- **A leaked project signing key can be revoked at once.** Rotation was the
  only control, and it keeps the old key verifying for a day, so tokens
  forged with a leaked key (after an edge compromise, say) stayed valid
  that long. `POST /api/v1/projects/{id}/auth/signing-keys/{keyId}/revoke`
  (project admins), or **Revoke** under Authentication → Signing keys,
  retires the key now: it leaves the JWKS and the edges with their next
  feed read, and every token it signed is refused. Revoking the active key
  makes a new one, which signs every user out.
- **Connections grow with a dedicated instance's memory.** `max_connections`
  was 100 for every size; it is now 50 per GB, from 100 (2 GB or less) to 500
  (10 GB or more): 200 on a 4 GB instance, 400 on 8 GB. A dedicated project's
  connection limit can go up to that less 10 that Xenibase keeps for its own
  connections (190 on 4 GB); more is refused with the ceiling named, which the
  Connections and timeouts panel and `instance.connection_limit_max` show. A resize changes
  `max_connections` with the restart, in Patroni's cluster configuration for HA
  and replica clusters, and lowers the project's limit when the new size holds
  fewer. A point-in-time restore or a detached replica never gets fewer than
  its source, which Postgres needs to replay the source's WAL. See
  `docs/user-guide.md` ("Connections").
- **An alert when a dedicated project's WAL archiving fails or falls
  behind.** Nothing watched archiving: a failing `wal-push` (rotated
  credentials, a full bucket) let WAL pile up until the volume filled,
  while base backups still succeeded, and recovery past it was impossible.
  The metrics collector now samples each dedicated instance's archiver
  (`wal_archive_*` on `/metrics`), and the critical `wal_archive` alert
  fires when archiving failed in the last 15 minutes or a finished segment
  has waited longer; it turns the status page's Backups component to
  degraded. And every other week the restore test recovers a random
  dedicated project's base backup and WAL to the present into a scratch
  instance on its node, reads every table and removes it (no project is
  created); a restore test run for a dedicated project does the same.
- **A region's own API domain.** Platform → Regions → **API domain**
  (`api_domain` on `PUT /api/v1/admin/regions/{id}`) gives a region's projects
  `https://<ref>.<api-domain>` for their backend services, served by an edge in
  the region (`XENIBASE_EDGE_DOMAIN` set to it, `XENIBASE_EDGE_REGION` to the
  region), so a Lagos project's API traffic stays in Lagos instead of crossing
  to the home region. Edge nodes Xenibase adds in the region get it in their
  cloud-init. See `docs/regions.md`.
- **Role management on dedicated projects.** An organisation owner can let a
  dedicated project's owner role create roles (`CREATEROLE`, Project Settings →
  Compute → Database roles, or `PUT /api/v1/projects/{id}/manage-roles`), for
  applications whose migrations create their own roles. Postgres 16+ limits it
  to the roles the owner creates. Logins it creates named `<database>_<name>`
  connect through the poolers within 30 seconds (`POST …/manage-roles/sync` for
  at once), with the project's connection limit; moves and major upgrades take
  the roles along. See `docs/database-roles.md`.
- **An IP allowlist per project.** Project Settings → Network access (or
  `PUT /api/v1/projects/{id}/network` with `allowed_cidrs`, up to 50 addresses
  or CIDR ranges) makes the poolers accept the project's logins only from
  those addresses; Xenibase's own services (backend services, the dashboard's
  SQL editor, probes) still connect. `GET` returns the caller's address and
  whether it is allowed. Enforced by PgBouncer HBA rules in each region's
  pooler configuration. See `docs/network-access.md`.
- **Early access to hidden regions.** A hidden region takes new projects from
  the organisations in its **Early-access organisations** list
  (`early_access_org_ids`), for rehearsals before it opens or a first customer;
  `GET /api/v1/regions` lists it to their members. Before, a hidden region
  refused every project, so the Lagos launch rehearsals could not run until it
  was open.
- **Standby settings per read replica.** Hot standby feedback (off by
  default) and how long replay waits for a conflicting query before cancelling
  it (30 s by default, 0 to 900; `max_standby_streaming_delay` and
  `max_standby_archive_delay`), set when a replica is added
  (`hot_standby_feedback`, `max_standby_delay_seconds` on
  `POST /api/v1/projects/{id}/replicas`) or changed later
  (`PATCH /api/v1/projects/{id}/replicas/{replica_id}`, the replica's
  **Settings…** in the dashboard, `xenibase replicas set`). A change applies to
  that replica alone with a reload, without a restart; the primary and HA
  standbys keep Postgres's defaults. See `docs/read-replicas.md`.

### Security
- Built with Go 1.26.10, which distrusts compromised intermediate certificates
  in `crypto/x509` (GO-2026-6809); the agent's TLS connections reached it.

### Fixed
- **A wallet debit still waiting for the provider can't be paid twice.**
  The hourly re-query (and the next debit attempt for the invoice) resolved
  every pending debit by looking its key up at the provider, including one
  whose attempt was still in flight. Before the transfer reached the
  provider, the lookup found nothing and closed the debit as "nothing was
  posted", which freed the invoice for a second debit (a deposit, the daily
  run or "Pay from wallet") while the first went through: the wallet was
  debited twice. Just after it posted, the lookup booked it under the
  transfer's id and its attempt booked it again under the transaction's,
  leaving the invoice's amount as credit and the books short of the wallet.
  An attempt now holds its debit's row lock while it waits for the
  provider, and a resolver skips a locked debit. The re-query also no
  longer treats a listed wallet debit as money received (it failed
  verification and was retried for 30 days).
- **The backup key's README says what to do when gpg reports "Bad secret
  key".** libgcrypt 1.12.0, which Ubuntu 26.04 ships, rejects valid
  Curve25519 secret keys at random once imported (its T8094, fixed in
  1.12.1); keys GnuPG exports itself fail the same way, and Xenibase's keys
  and backups are unaffected. The README in a downloaded project key and
  the disaster-recovery guide name the bug and the way round it (a gpg with
  another libgcrypt). The gpg test reports this case as a skip rather than
  a failure, and a new test checks every derived key's secret packets
  (clamped big-endian cv25519 scalar matching its point, canonical MPIs,
  checksums) without gpg.
- **Built with Go 1.26.11.** Go 1.26.10's `net/http` server can crash on
  a race between `MaxBytesReader` and the request headers (GO-2026-6859);
  every Xenibase binary serves HTTP, so `go.mod` now asks for 1.26.11.
  Images built from the Dockerfiles already take the newest 1.26 release.
- **Caddy reads the new Caddyfile after an upgrade.** The Caddyfile is a
  single bind-mounted file, and a checkout replaces it with a new inode, so
  a running Caddy kept the old one until something recreated it, and a
  `caddy reload` read the old one too. `install.sh` (so `upgrade.sh`) now
  recreates Caddy when the Caddyfile it reads isn't the checkout's.
- **`upgrade.sh` refuses a tag that lacks a compose file `COMPOSE_FILE`
  names**, before changing anything. Compose would otherwise stop at the
  missing file right after the checkout, rollback included.
- **The security review no longer overstates sign-out.** `docs/security-review.md`
  (ASVS 3.3.1) said an ended session's access tokens are refused at once.
  That holds for `/auth/v1` only: the data API, storage and realtime accept
  an access token until it expires (an hour by default, up to a day). The
  review now says so and lists it under Accepted. Stale text elsewhere is
  corrected too: the branch sweep runs every 10 minutes, not hourly
  (`docs/operations.md` and a comment), and `docs/load-test.md` describes
  the realtime load test it pointed to.
- **A copied server certificate can be withdrawn, and lasts a day.** Every
  xenibase-server presented the same kind of client certificate to agents,
  `CN=xenibase-server`, valid 30 days, and agents accepted any the agent CA
  signed with that name, so a copy of one server's certificate and key
  commanded every agent (root on each node, with the Docker socket) until
  it expired, with no way to withdraw it. Each server now issues itself a
  certificate with its own key, valid 24 hours and renewed at half-life,
  that names the server (the subject's OU and a
  `xenibase://server/<host>` URI) and keeps the `xenibase-server` subject.
  Its serial is recorded in the metadata database (migration 00101), and
  the live serials of every server sharing it (unexpired, unrevoked) are
  the allow list each agent is given, signed by the agent CA, over the
  agent API (`PUT /v1/client-serials`) before the server's first call with
  a new certificate. An agent with a list checks every request against
  it, so a revoked serial is refused even on a connection it already has
  open, and keeps the list in its state directory across restarts. `POST
  /api/v1/admin/agent-client-certs/revoke` (platform admins, audited as
  `node.client_cert_revoke`) revokes a serial or every live certificate of
  a server and pushes the new list to every agent at once; the revoked
  server issues itself a new certificate and keeps its agents. `GET
  /api/v1/admin/agent-client-certs` lists them. The `agent_client_cert`
  alert now fires with under 6 hours left, renewal having failed for 6.
- **A status page push is bound to its endpoint.** The push signature
  covered the timestamp and body only, so a signed heartbeat replayed to
  `PUT /api/v1/subscribers/managed` decoded as an empty list and deleted
  every managed subscriber, and to `/api/v1/sla/targets` removed every SLA
  target; a heartbeat replayed within five minutes also overwrote a newer
  one. xenibase-server now adds `v2` to `Xenibase-Signature`, an HMAC of
  `<t>.<METHOD> <path>\n<body>`, which xenibase-status requires, and the
  status page refuses (409) a heartbeat sent before the newest it accepted.
  Customer webhook signatures are unchanged.
- **The public status page no longer quotes probe errors.** An automatic
  incident and a degraded component's line showed the probes' error text,
  and a postgres probe's names the probe's user, database and the address
  it reached. The page now says only the class (connection refused,
  timeout, authentication failed, query failed, HTTP 503, …); the full
  error is in xenibase-status's log.
- **One broken alert channel no longer resends to the working one.** A
  failure on either the webhook or SMTP retried the whole notification on
  both, so with email misconfigured the webhook got each firing again every
  30 minutes for 7 days (about 340 times). Delivery is now recorded per
  channel, and only the failing one is retried, with its own backoff.
- **An alert that resolves before its first delivery is announced.** While
  delivery failed, an alert shorter than the backoff vanished unsent; it is
  now sent as `alert.resolved` (with `started_at` and `resolved_at`) on
  each channel that never got its firing. A long-running alert's resolution
  is retried for 7 days from when it resolved, not from when it fired.
- **Alerts have hysteresis and survive several servers.** One good
  evaluation resolved an alert, so a disk hovering at its threshold fired
  and resolved at every crossing, and with several servers the grace
  clocks (pooler, waker, pooler hosts, split brain) were per process, so
  one server resolved what another fired. An alert now resolves after 3
  clear evaluations in a row, counted in the database; the grace clocks
  are shared there too; and resolved alerts are deleted after 90 days.
- **One failing source no longer silences every alert.** When any
  condition query failed, nothing fired or resolved. What was read now
  fires; nothing resolves that round.
- **A failed restore test of a deleted project no longer alerts for
  good.** It fired `restore_test_failed` forever and kept the public status
  page's Backups component degraded; only live projects' on-demand tests
  count now.
- **Announced maintenance ends without a status page.** Without
  `XENIBASE_STATUS_URL` the incidents loop never ran, so a maintenance
  window was never resolved and an unconfirmed draft never lapsed: every
  covered organisation's dashboard showed finished maintenance as in
  progress. The loop now always runs.
- **The empty-node sweep no longer deletes a server something was just
  placed on.** It read what was on each node once, then deleted the
  server, retired its clusters and removed the node, while placement still
  offered the node (an empty one first, as the emptiest), so a project
  created in between lost its database. Now the sweep first takes the
  node out of placement (lifecycle **retiring**, under the node's row
  lock, which a new project's placement also takes), and on a sweep at
  least 10 minutes later counts again under the lock: if anything is
  there, or the node was marked keep, it goes back into service;
  otherwise its clusters are retired, then its server deleted (retried by
  the next sweep if that fails), then the node removed.
- **The capacity budget is a ceiling across proposals.** The budget check
  added a proposal's server to the nodes' monthly cost only, and a started
  proposal has no node until its operation runs, so one evaluation over
  several regions and tiers, or dedicated creations finding no host at
  the same time, all saw the same headroom and all started: with nodes at
  1,500 a month and a budget of 3,000, four servers of 1,000 made 5,500.
  The check now counts approved and provisioning proposals without a node
  yet, in the same statement as the nodes, and holds a lock across the
  check and the start, so only what fits starts and the rest wait for
  approval.
- **A Free project whose organisation upgrades is no longer paused or
  archived on the way.** A pause or archive operation queued by the sweep
  re-checked only the project's activity when it ran, so an organisation
  that moved to a paid plan (or was suspended) in between had the project
  paused, or archived and its database dropped, and then woken or restored
  by the next sweep. Both now check that the organisation is still active,
  on the Free plan and not on the Unlimited quota plan, and skip
  otherwise; the archive checks again after its backup, before the
  database is dropped, and a pause retried after an earlier attempt paused
  the project wakes it again. The sweep no longer archives the projects of
  a suspended organisation either.
- **An archive retry no longer drops a Free project's database on an
  unverified backup.** The archive backup was marked succeeded before its
  restore test ran, and deleted only if the test failed and the delete
  worked. When the server stopped during the test (a deploy, a crash), or
  the delete failed, the next attempt found the backup and dropped the
  database on it unverified. A backup now records when its restore test
  passed (`backups.verified_at`), the archive drops the database only on a
  verified one, and a retry that finds an unverified backup tests it again
  first; if that fails the database stays and the project stays paused.
- **OAuth consent narrows scopes on the server, not just the page.** The
  consent page's answer was checked only against the scopes the app may
  ever ask for, so the narrowing to what this request asked for (decision
  OAuth #4) was the page's alone. `GET /api/v1/oauth/authorize` now also
  returns `consent`, the validated request sealed for the user (30
  minutes); approving must send it back, and a scope beyond what the app
  asked for is refused (`400 invalid`). A consent page left open across the
  upgrade must be reloaded.
- **A billing member stays billing.** Accepting an invitation, or a
  project transfer, turned a billing member into a plain member, so an
  admin could invite a billing member's address with a project and take
  their billing access while giving them the project, which only owners
  may do. An existing member now keeps their role unless the new one is
  higher (owner, then admin); inviting someone who is already a member is
  refused (`409 conflict`: change their role or add them to a project
  instead); and a project transferred into an organisation where one of
  its members is billing leaves that member, with their database login on
  it.
- **A read-scoped token can no longer cut its user off.** Leaving an
  organisation (`POST /orgs/{org}/leave`) and revoking a token
  (`DELETE /tokens/{token_id}`) took only the `read` scope, so a leaked
  read-only CI token or a read-only connected app could make its user
  leave, losing every token and database login there, or revoke their
  admin tokens. Both now need `write` from a token (`403
  insufficient_scope`); any token may still revoke itself, as
  `xenibase logout` does.
- **Disconnecting an app no longer leaves tokens it made for itself.** An
  OAuth app's token with `write` could create a token of its own, which
  carried no record of the app, so **Disconnect** and disabling the app left
  it working for up to a year. A token created by a token now records its
  parent, and revoking a token, however it is revoked, revokes the tokens
  it made and theirs; and an OAuth app's token can't create tokens at all
  (`403 token_not_allowed`).
- **Taking an account back now revokes its API tokens, and a session mints
  them only after a step-up.** A password reset, a password change and a
  two-factor reset ended sessions but left every API token working, though
  the reset email promised to sign you out everywhere; and creating a token
  or approving a CLI login needed no step-up, so a stolen session cookie
  could mint a 365-day admin token that outlived the owner's reset, and a
  `/device?code=…` link was one click from a 90-day token. A password reset
  and a two-factor reset now revoke every token the user has (the emails
  say so); a password change does too unless **Also revoke my API tokens**
  is unticked (`revoke_tokens: false`). `POST /api/v1/tokens` from a
  session, and approving a device login, now need a step-up in the last
  10 minutes (`403 reauth_required`; the web UI asks); denying one doesn't.
- **Invitations are no longer an unlimited mail relay with linked names.**
  Nothing counted invitations, every account owns an organisation, and the
  organisation's and inviter's names were linkified in the email, so anyone
  with an account could send Xenibase-branded email to any address with a
  link of their choosing beside the real button. An organisation may now
  send 100 invitations in any 24 hours and an inviter 50 across their
  organisations (`XENIBASE_INVITES_PER_ORG_DAY`,
  `XENIBASE_INVITES_PER_USER_DAY`; 0 turns a cap off); past either,
  inviting answers `429 rate_limited` with `Retry-After`. Names someone
  chose (the organisation's, the inviter's, a token's, the first name in a
  greeting) go into email through the new `mail.Inert`, which keeps a web
  address in them from becoming a link, here or in most mail clients.
- **The sign-in lockout no longer reveals accounts, grows, and tells the
  owner.** Five wrong passwords for a registered address answered
  `429 locked` while an unknown address only ever answered `401`, so five
  requests told anyone whether an address had an account; the lock was a
  fixed 15 minutes that reset the count, so someone with the password could
  try about 480 TOTP codes a day; and the owner was never told. An address
  without an enabled account is now counted and locked exactly as an
  account is; each failure after the fifth locks for twice as long as the
  last, up to a day (`429 locked` now carries `Retry-After`); and the owner
  is emailed when a lock starts, at most once an hour. Signup in approval
  and open mode now hashes the password and sends one email for an
  existing address as for a new one, so it takes as long either way.
- **Break-glass can no longer become permanent membership.** Under
  break-glass a platform admin acts as an org admin, and could invite their
  own address as admin and accept it, keeping the access after the session
  expired or an owner ended it, with nothing after that flagged
  `break_glass`. Invitations (to the organisation or a project), role
  changes and ownership transfers made under break-glass now answer 403
  `break_glass`; everything else it allows is unchanged. Nobody can invite
  their own address, and an invitation sent by the account accepting it is
  refused, so one sent before this release can't be used either.
- **A new delivering server no longer starts with a full webhook rate.**
  The per-organisation delivery rate was a token bucket in the delivering
  server's memory, so a server that took over after a failover or a restart
  gave every organisation a fresh minute's allowance on top of what had just
  been sent. A new bucket now starts with the last minute's attempts from
  the delivery log already spent.
- **Scheduled jobs keep to their time across daylight saving.** A job's
  next run was found by stepping through wall-clock hours, which went wrong
  at both changes. When the clocks went back, a once-a-day job in the
  repeated hour (`30 1 * * *` in New York on 1 November) ran at 01:30 EDT
  and again an hour later at 01:30 EST. When they went forward, a job in a
  zone behind UTC whose time fell in the skipped hour (`30 2 * * *` in New
  York) sent the search backwards in a loop that never ended, which hung
  the scheduler and any request that saved the job; in London or Berlin
  the run was dropped for the day. The schedule is now matched
  one offset period at a time: a fixed time (minute and hour both given)
  runs once on the day an hour repeats, and a fixed time the clocks skip
  runs at the first minute after the gap, as in cronie; schedules with `*`
  in the minute or hour run by the clock through both. No run is ever less
  than a minute after the one before. See `docs/webhooks.md` ("Scheduled
  jobs").
- **"Run now" no longer runs a job twice.** The overlap check read the
  job's active runs and then inserted a running one with nothing to stop
  another server doing the same, and "Run now" is served by any API
  server, not only the scheduler's. A manual run that met the scheduled
  one, or two manual runs, could both start, so an `overlap: skip` job ran
  alongside itself. The check and the insert now hold the job's row lock,
  as does starting a queued run when the one before ends (a run queued at
  that moment could otherwise wait until the next scheduler restart failed
  it), and the database allows one running and one queued run per job;
  migration 00086 fails any duplicates the race left before adding that
  rule.
- **The HTTP job runs per hour limit holds across servers.** It was a
  token bucket in the memory of the server that dispatched the run, so a
  new scheduler leader after a failover started with a full hour's
  allowance, and so did every API server serving "Run now". The limit is
  now counted from the organisation's HTTP job runs in the last hour, under
  a per-organisation lock, when each run is dispatched.
- **The Personal plan's monthly realtime messages now stop connections
  already open.** Using them up (or the month's API requests) only refused
  new connections, so clients that stayed connected kept sending and
  receiving for the rest of the month. The edge now closes the project's
  open connections when either limit is reached (WebSocket code 1008) and
  refuses HTTP broadcasts with `429 realtime_quota_exceeded`.
- **Revoking a key, suspending an organisation or turning services off now
  closes open realtime connections.** They were checked only when they
  opened: a connection made with a since-revoked secret key kept receiving
  every change and could join private channels, a suspended organisation's
  clients carried on, and turning services off left broadcasts and the
  edge's database connection running. The edge now closes such connections
  (WebSocket code 1008, with the reason) as soon as the change reaches it,
  within 10 seconds at most, and stops listening to a project whose
  services are off. A spend cap still leaves open connections alone.
- **Realtime channels follow their user's token and the channel policies
  while open.** A private channel's policies were asked only at join, so a
  member removed from a room kept hearing it, and a new `access_token`
  switched user without asking them; an expired token closed a channel only
  at its table's next change, never for broadcast or presence, and never on
  a connection opened with a bearer token. Now a channel is closed within
  10 seconds of its token expiring (at once if a message is due to it or
  it sends one), a connection's bearer token expires its channels too, a new
  token is checked against the policies, and private channels are checked
  again every minute.
- **A realtime connection's memory is bounded.** A join could bind any
  number of database-change subscriptions, each remembering up to 10,000
  rows for deletes, so one client with the publishable key could make the
  edge hold gigabytes; and a client that stopped reading could have 64 MB
  queued for it. A channel now binds at most **20** subscriptions and a
  connection **100** (refused in the join's reply), a connection's
  subscriptions remember 20,000 rows between them, a frame is at most
  **64 KB** (256 KB before; the connection is closed with 1009), and a
  client with 4 MB waiting is disconnected as too slow.
- **Realtime broadcasts can no longer fill the project's database.** With
  the publishable key, a client could send 600 broadcasts of 256 KB a
  minute, and with a second edge process listening each one over 7,800
  bytes was written to `xb_realtime.relay` (about 150 MB a minute per
  connection through the shared cluster's WAL), and to `broadcast_history`
  on a persisted topic. A broadcast or presence message is now at most
  **32 KB** (from clients and over HTTP; 256 KB before), a project's
  clients may send at most 1 MB of them a second through each edge
  process, and a persisted topic keeps at most 256 KB a minute per process;
  past these the sender gets `too_large` or `rate_limited` (`413` or `429`
  over HTTP). Large messages now cross between edge processes as several
  `NOTIFY`s, with no table row.
- **Realtime subscriptions no longer outlive their table's row-level
  security.** It was checked only when a client subscribed, so after the
  owner turned it off (a migration that does so for a moment was enough)
  every anon and user subscriber received every row until they
  disconnected. Each batch of changes now checks it again; when it is off,
  and the table isn't listed as public, those subscriptions are closed
  with a `system` error and the channel stays joined.
- **A private channel's broadcast history is no longer readable with the
  publishable key.** History was kept by topic name alone and checked the
  read policy only when asked for `private=true`, so
  `GET /realtime/v1/history/<topic>` without it returned a private
  channel's messages and senders to anyone. Each kept broadcast now records
  which channel it was sent on: the plain request reads the public
  channel's, `private=true` the private channel's, after its read policy.
  Broadcasts kept before this release don't say, so they are treated as
  private until they expire. The secret key can now read a private
  channel's history (it got 403).
- **Heartbeats are no longer billed as realtime messages.** Every frame a
  client sent and every message queued to it counted, heartbeats and their
  replies included, so an idle connection cost about 207,000 messages a
  month and five idle browser tabs used up a Personal organisation's
  million. Only broadcasts, presence and database changes count now;
  heartbeats, joins, leaves, token updates, replies and status messages
  are free, so `realtime_messages` drops for most projects.
- **The publishable key could reset `pg_stat_statements` for the whole
  instance.** Backend services granted the request roles `EXECUTE` on every
  function in `public` and each exposed schema, including extensions'
  functions locked from `PUBLIC`; with `pg_stat_statements` installed, anon
  could call `POST /data/v1/rpc/pg_stat_statements_reset` and empty every
  tenant's Query Insights on a shared cluster. Functions are now granted one
  by one, leaving out any an extension owns (the owner's later functions
  still get `EXECUTE` from the default privileges), schema version 7 takes
  back the grants already made, and the data API, type generation and the
  advisor leave extensions' functions out (`404 unknown_function`).
- **A table without row-level security could be read through a view or a
  function.** The edge refused such a table only when a URL named it, while
  anon and user held every privilege on it, so a `security_invoker` view over
  it, or any function running as the caller, returned every row to the
  publishable key. Now anon and user lose their privileges on a relation
  nothing protects (a table without row-level security, a materialized view,
  a view running as its owner; a public table keeps `SELECT`) as soon as an
  edge sees it, through the new `xb_auth.sync_grants`, and get back exactly
  what was taken once it has row-level security (`xb_auth.withheld` records
  it). The edge also refuses an invoker view that reads such a relation, and
  any invoker function while the caller's role still reaches one (`403
  rls_required`, naming it). Running version 1 again after a move or restore
  no longer re-grants a table the owner narrowed. The advisor's
  `rls_disabled` message says what is now true, and `view_reads_unprotected`
  names an invoker view over such a table.
- **The documented way to hide a column did nothing.** The guide and the
  advisor's `secret_column` fix said `REVOKE SELECT (email) ON profiles FROM
  "<db>_anon"`, which Postgres ignores while anon holds `SELECT` on the whole
  table, as it does from the request roles' grants. Both now give
  `REVOKE SELECT ON profiles FROM …; GRANT SELECT (id, name, …) ON profiles
  TO …` (the advisor lists the table's other columns, or gives the column
  `REVOKE` when anon has only column grants), and re-applying the grants
  after a move or restore no longer undoes it.
- **The data API's cost guard could be bypassed with a cheap value
  first.** It planned each SQL text once and kept the estimate, and filter
  values are parameters, so a request for a common value admitted a later one
  that scans the whole table (about 100 times the cost), and a plan made for
  the service role admitted anon. Every read is now planned with its own
  values as its own role (planning costs a small fraction of the read).
  Set-returning functions now go through the guard too, and an exact count
  over the limit is not run (`count: null`, as when it times out).
- **Generated types could carry code from a column's name.** `xenibase gen
  types` wrote table and column names into the Go, TypeScript and Dart files
  as they were, in identifiers, tags, comments and strings, so whoever could
  create a column could, with a 37-byte name, add `init` functions to every
  program built with the generated Go package, and a `$` or `'` broke the
  Dart file. Names now appear only escaped, identifiers are made from their
  letters and digits (numbered when two clash, kept off reserved words), and
  Go generation refuses, with a `400` naming it, a column its JSON tags can't
  carry.
- **Closing a policy didn't empty the anonymous-read cache.** The schema
  fingerprint behind the cache key left out policies, and a cache hit never
  checked it, so after `DROP POLICY`, `ALTER POLICY` or a `REVOKE` a popular
  cached URL kept serving the rows for up to its TTL (an hour). The
  fingerprint now covers policies, grants and row-level security, a hit
  waits for the catalog check every 2 seconds, and a changed fingerprint
  drops the project's cached answers.
- **`return=minimal` writes needed a `SELECT` policy.** Every data API
  write asked for its rows back (`RETURNING *`) even with `return=minimal`,
  and Postgres checks returned rows against the table's `SELECT` policies, so
  a table anon may insert into but not read (a contact form, a waitlist)
  refused every insert with `403 permission_denied`. Minimal inserts,
  updates and deletes now leave `RETURNING` out and count from the command
  tag. (An upsert still needs `SELECT`, which Postgres requires.)
- **Only project admins see the auth hook signing secret.** The auth
  settings (`GET …/auth/config`) are readable by developers and `read`
  tokens, and they carried the `whsec_` secret in full, so anyone with
  them could forge hook events the project's servers trust. The secret is
  now included only for callers who may change the settings
  (`project.services`); everyone else gets the new `hook_secret_set`, and
  Authentication → Hooks shows "Set".
- **Email codes are capped per address.** Beyond one a minute an address
  could be sent codes without limit, so with the project's own SMTP a
  chosen user's sign-in code could take 7,200 guesses a day. An address
  now gets at most five codes an hour and twenty a day, every kind
  together (`429 over_email_send_rate_limit` with `Retry-After`), counted
  on requests whether or not it has a user, as phone numbers have five an
  hour.
- **The one-code-a-minute limit no longer tells which addresses have
  users.** It counted codes sent, and only a real user is sent one, so two
  `POST /recover` calls in a minute answered 200 then 429 for an address
  with an account and 200 twice for one without; `signin/otp` without user
  creation did the same for addresses and phone numbers. Requests for
  codes are now recorded (as hashes of the address or number, kept a day,
  in `xb_auth.code_requests`, project schema version 10) before the user
  is looked up, and the limit counts requests, so every address gets 200
  then 429.
- **A project's own SMTP server and SMS provider go through the outbound
  rules.** Webhooks could reach only public addresses, but a project
  admin could point the project's SMTP host at a private address (say
  `10.0.0.5:5432`) and read the dial error from **Send test** to map the
  control plane's network, or set a provider `base_url` that made the
  worker POST to an internal service. Both are now checked like webhooks
  (public addresses only unless the platform admin allows the host, never
  link-local or metadata) and connected to at the address checked, with no
  redirects followed. The SMTP test answers 400 for a refused address and
  otherwise a generic 502, with the reason in the server's log.
- **TOTP codes can no longer be guessed at the request rate.** Five wrong
  codes used up a challenge, but a new one could be had at once, and the
  `/factors`, `/mfa/*`, `/user` and sign-out routes had no auth rate
  limit, so only the gateway's per-key limit bounded guesses (one in
  under an hour). Those routes now have per-IP groups (`mfa` 30 a minute,
  `user` 60), and five wrong codes in a row on a factor, across
  challenges, lock it for a minute, doubling with each further one up to
  a day: its challenges and codes answer `429 mfa_factor_locked` with
  `Retry-After`, and a right code clears the count (project schema
  version 10 adds `failed_attempts` and `locked_until` to
  `xb_auth.mfa_factors`).
- **A password alone no longer reaches `aal2`.** A session at `aal1`
  could enrol a TOTP factor of its own and verify it, which raised the
  session to `aal2`, past `mfa_required` and policies on `xb_auth.aal()`;
  it could also change the password or email. Once a user has a verified
  factor, an `aal1` session is now refused enrolment (`403
  insufficient_aal`), password and email changes (`401
  insufficient_aal`), and verifying a factor enrolled before the user's
  first was verified, as GoTrue does. The check reads the session's level
  from the database, not the token; a user's first factor still raises the
  session that verifies it.
- **Wildcard redirect URLs no longer allow other hosts.** A pattern was
  matched against the whole URL as text, so `*` also matched `?` and `#`:
  with `https://*.example.com/**`, `https://evil.test?.example.com/` was
  allowed, and a magic link or reset requested with it sent the session to
  `evil.test`. Redirects are now parsed and matched part by part: the
  scheme exactly, the host label by label (`*` stands for one label or
  part of one), the port exactly or `:*`, and the path with `*` and `**`.
  A query or fragment needs a pattern whose path ends in `**`. URLs with a
  user part are still refused, and a page under the site URL must be the
  site's path or below it (`/app` no longer allows `/application`).
- **A squatter's password no longer survives the owner's sign-up.**
  Someone who signed up first with another person's address kept their
  password: when the owner signed up too, the unconfirmed row was only
  sent a new code, the owner's password was dropped, and confirming kept
  the squatter's, who could then sign in. The same held for an admin-API
  invitation of a squatted address and for phone sign-up. Signing up again
  before confirming (by email or phone, or a sign-up link from the admin
  API) now replaces the password and ends the row's sessions, and each
  code records the password its request set (project schema version 10
  adds `xb_auth.one_time_codes.password_sha`). A `signup`, `invite` or
  `phone_signup` code that first proves the address or number clears any
  other password and ends the sessions; `/resend` keeps the password of
  the sign-up it repeats.
- **A branch reset no longer copies a parent the caller has lost.** Reset
  checked only the branch, so someone removed from the parent could keep
  refilling a branch with its current data, and a full-data branch of a
  parent marked sensitive afterwards kept refilling for any developer. A
  reset now needs `project.branch` on the parent too, and its admin role
  for a full copy of sensitive data (403 otherwise); a token restricted to
  the parent still covers its branches. Removing someone from a project
  also removes them from its live branches and drops their logins there.
- **A transfer can no longer split a branch from its parent's
  organisation.** Transferring a branch, or a project with live branches,
  is refused with a 409; before, the other organisation's admins could
  reset a moved branch and keep receiving the parent's data. A branch whose
  parent is in another organisation is no longer filled or reset (detach
  or delete it), and a parent's branch count only counts its own
  organisation's branches.
- **Detaching a branch now gets a new project's checks.** It needed only
  the developer role on the branch, so create-then-detach went past the
  projects quota, and a developer could own a project in an organisation
  whose members may not create them. Detach now needs `org.create_project`
  and room in the projects quota (409 `quota_exceeded`), and runs under the
  branch's lock: it is refused (409) while a reset or anything else is in
  progress, or the branch isn't active.
- **A branch's file copy no longer succeeds with files left out.** Every
  copy error (throttling, the network, the operation's deadline) counted
  as "not found in the parent". Only a file the parent no longer has
  counts as missing now; other failures fail the attempt once the rest were
  tried, and the retry copies only what is left.
- **A branch reset now copies files again and removes the ones it
  orphaned.** A reset of a branch made with `copy_files` brought the
  parent's file rows but not their files, and the files already under the
  branch's prefix (earlier copies, its own uploads) were left unbilled with
  no row naming them. Branches now remember `copy_files` (**migration
  00077** adds `projects.branch_copy_files`, filled from the create
  operation while that is kept); after every reset the background
  `copy_branch_files` puts the files no refilled row names on the garbage
  list for the storage sweep, then copies the parent's files again.
- **The branch expiry sweep no longer deletes a branch saved at the last
  minute.** It deleted from a list read at the start of the pass, so a
  branch extended or detached in between was deleted anyway, without the
  final backup turned on meanwhile. Each delete now checks the locked row
  is still an expired branch, and takes the final-backup choice from it.
- **Branch resets count against operations in flight.** They were counted
  but never checked, so every branch could be reset at once, each a full
  dump of the parent with a live source. A reset beyond the plan's limit
  is refused with 409 `quota_exceeded`, as a new branch is.
- **A branch create that failed after it went live no longer drops it.**
  Backend services were turned on after the branch was published, so a
  failure there retried the whole create, dropping the live database under
  its clients, and a second failure left an active branch whose API keys
  never worked. They are now turned on before the branch is published, and
  a retry that finds the branch active only queues its file copy.
- **A Postgres version notice whose email failed was never resent:** its
  record was written before the send. It is now kept only when the mail
  goes, still once across servers, so the next hourly check sends it
  again; the deprecation notice is retried too, until the first reminder.
- **The instance image did not pin the Postgres minor release:** it was
  built from the moving `postgres:<major>` tag, so nodes ran whatever
  release they last pulled, and a rebuild left the previous release
  untagged. Each major is now built from a pinned release (17.11 and 18.6,
  `PG17_RELEASE`/`PG18_RELEASE` in `deploy/images/postgres/Dockerfile`)
  and tagged with it as well (`xenibase-postgres:18.6-walg3.0.9`); the
  `{major}` tag the agent uses is unchanged. `make pg-image` and
  `install.sh` build through `deploy/images/postgres/build.sh`. See
  `docs/upgrade.md` ("PostgreSQL minor versions").
- **A point-in-time recovery to before a major upgrade could not start:**
  it used the project's new major on data from the old one. The restore now
  starts on the major of the instance that took the base backup, so an
  owner whose app breaks on the new major can go back to before the
  upgrade (writes made since are not in it). See `docs/moves.md` ("Major
  upgrades").
- **A project on a retired or preview Postgres major could not be restored
  to a point in time, branched, or have a replica detached:** each made its
  new project as a new project would, which those majors refuse. They now
  take any major the server has an image for, so a retired project keeps
  its safety net.
- **Minor upgrades took no lock, weren't operations, and weren't
  crash-safe.** Two servers could restart the same instance twice, an
  owner could queue `ha_disable` or a resize during an HA upgrade, and a
  server stopped between pause and resume left PgBouncer paused. Each
  minor upgrade is now a `minor_upgrade` operation, exclusive with the
  project's other operations (a shared cluster's keeps its projects'
  exclusive operations off until it ends); its OnFail resumes the poolers,
  a crashed attempt is retried once and resumes them first, and the sweep
  runs on one server at a time under an advisory lock and finishes any run
  an older server left unfinished. **Upgrade now** queues the same
  operation and waits for it.
- **A failed minor upgrade left the instance down and then looked done.**
  The agent removed the old container before creating the new one, so a
  release that would not start left nothing running, the sweep retried the
  same instance every 5 minutes, and the next release check read the
  missing or crash-looping container as upgraded. The agent now keeps the
  old container, stopped, until the new one is ready and starts it again
  otherwise; a release is reported only for a running container. The
  failure is recorded, a **Minor upgrade failed** alert fires, and the
  sweep moves on to other instances, trying that one again only for a
  newer release or **Upgrade now**. See `docs/moves.md` ("Minor upgrades
  and the maintenance window").
- **The HA watcher paused healthy projects when xenibase-server lost sight
  of their primary,** and ran on every server without a lock. It now pauses
  the poolers only when the members that answer agree there is no running
  leader, and leaves them alone when none answers. One server at a time
  watches, under a Postgres advisory lock; a server that loses it resumes
  the poolers it paused, and the next one resumes any left paused. A
  switchover marks its instance (**migration 00073**) so the watcher on
  another server leaves it alone instead of recording a failover. See
  `docs/ha.md` ("Failover").
- **A read-only member could read as the project owner in the SQL console.**
  Read-only sessions, read-scope tokens and the table browser's raw filter
  now log in as `<db>_console_ro`, granted only `<db>_ro`. Existing projects
  get the login on their first read-only session.
- **Imports could connect to any address,** including the clusters and nodes
  that trust Xenibase's own addresses, which bypassed IP allowlists. Sources
  now pass the outbound rules (public addresses, or hosts the platform admin
  allow-listed for the organisation; never loopback or a node), pinned to
  the checked address for the agent's copy.
- Tenants on a shared cluster could read each other's activity counters
  (`pg_stat_database` and the `pg_stat_get_db_*`/`pg_stat_get_backend_*`
  functions). They are revoked; **migration 00066 queues `apply_settings`
  for every active shared project** to apply this to existing databases.
- Narrowing an IP allowlist now drops the project's pooled clients from
  addresses no longer on it; PgBouncer's admin console is limited to private
  networks (`XENIBASE_POOLER_ADMIN_ALLOW`); a pooler host whose PgBouncer is
  not on `auth_type = hba` is marked not ready; the waker admits only the
  poolers (`XENIBASE_WAKER_ALLOW`), and the edge wakes a paused project only
  for a request with one of its keys; one invalid route or node address is
  skipped and alerted (`pooler_config_skipped`) instead of blocking every
  region's pooler sync.
- **Master-key rotation re-encrypts everything sealed.** It skipped
  per-project backup keys, Patroni secrets, webhook secrets and headers,
  scheduled jobs, projects' auth SMTP settings and queued messages, device
  sign-in tokens and the etcd CA key, and still reported success. If you
  rotated before, run the rotation again with the old key in
  `XENIBASE_MASTER_KEY_PREVIOUS` (`docs/operations.md`, "Secrets").
- **xenibase-server renews its certificate for agents.** It was issued at
  start for 30 days and never renewed, so a server that ran longer lost
  every agent. It is now reissued with 7 days left, and the new
  `agent_client_cert` alert fires if under 3 days remain.
- **The agent bootstrap token registers the local node once.**
  `XENIBASE_AGENT_BOOTSTRAP_TOKEN` could claim any node without an agent by
  name, including one just added and a removed one. It now registers only
  the bundle's local node (`XENIBASE_SHARED_NODE_NAME`), never a removed
  node, and only once; afterwards use a token from Nodes → Re-register.
- **Each edge can have its own credential, bound to a region.** One
  platform-wide `XENIBASE_EDGE_SECRET` authenticated every edge, and the edge
  chose its region, so any edge (and every edge node's cloud-init) could
  read every region's projects. `xenibase-server -issue-edge-credential
  <name> -edge-region <region>` issues a credential the server binds to its
  region; edge nodes Xenibase creates get one. The platform-wide secret now
  serves only regions without their own API domain
  (`XENIBASE_EDGE_SECRET_ALL_REGIONS=true` restores the old scope,
  deprecated). See `docs/upgrade.md` before upgrading an install with a
  region API domain.
- **A region's pooler hostname gets its own certificate.** Pooler hosts of a
  region with its own hostname were sent the home region's certificate,
  which doesn't name theirs. xenibase-server now keeps one per region, in the
  `XENIBASE_POOLER_TLS` mode, in the region's directory. In `files` mode
  the certificate must name every region's hostname (`docs/regions.md`).
- **No Hetzner token on pooler hosts.** The agent on each internet-facing
  pooler host held a full-access Hetzner token to assign the floating IP.
  xenibase-server's arbiter now moves it to keepalived's MASTER and the
  agent only reports its state; `XENIBASE_AGENT_ASSIGN_FLOATING_IP=true`
  keeps agent-side assignment (faster failover while the control plane is
  down). See `docs/upgrade.md`.
- **Password rotations no longer keep SCRAM verifiers.** A rotation kept the
  owner's new and previous verifiers in its parameters forever (a credential
  switch the new owner's), and the API returned them to anyone who could
  view the project. They now travel with the operation's secrets, removed
  when it ends; migration 00062 removes those already stored.
- `TestHASwitchoverAndFailover` asked for a switchover before Patroni reported
  the new standby streaming, and failed on a busy host; it now waits.
- An audit row the metadata database refused was only logged. It is now
  retried until written (in order, with the request's time), and `/metrics`
  counts failures, the backlog and rows given up on, which are logged in full
  (`docs/operations.md`, "The audit log").
- The audit log's append-only triggers were said to hold "even against
  xenibase-server itself"; the server owns the table and could disable them.
  The migration's comment and `docs/security-review.md` now say what they
  guarantee.
- The tenant lint's table list missed every backend services table and more,
  and any mention of `org_id` passed. It now reads the tables from the
  migrations and requires a real `org_id` predicate.
- Transferring a project left its reaped sessions, editor preferences and
  dedicated requests under the old organisation. Every child that carries the
  project's `org_id` now follows it by a foreign key.
- Reaped statements (with the tenant's statement text) and finished
  operations' parameters and step logs were kept forever. Reaped statements
  now go after 30 days and with their project, and operations keep a summary
  after 90 days (`docs/operations.md`, "What is kept").
- A server already running when a newer release migrated the database kept
  taking operations. It now stops, and answers `/readyz` with 503, within 30
  seconds. `docs/migrations.md` sets the expand-then-contract rule.
- Each call to a node's agent opened a new TLS connection; calls now reuse one
  per node.
- **The orphan reaper could destroy a move's, promotion's or major
  upgrade's target mid-copy.** They insert the target when they are queued
  and the project points at it only at the cutover, so after five minutes
  the reaper took it for a failed create's leftover. It now skips an
  instance a queued or running operation names as its target, and an
  upgrade preflight's scratch instance in its first hour, and checks each
  instance again just before destroying it. A retry no longer starts a new
  container under an instance already marked deleted.
- **A move's rollback that could not reach the source left the project
  frozen for good.** It returned before resuming the poolers, and the
  project stayed `moving` (or `promoting`, `demoting`, `upgrading`) with
  its logins `NOLOGIN` until someone repaired it by hand. The poolers now
  resume whatever happens, and a sweep every minute gives the logins back
  and sets such a project active once its instance answers; one still
  frozen after 10 minutes raises a `project_stuck` alert.
- **A retry after a move's freeze copied everything again with the source
  still frozen.** An error, crash or deploy between the freeze and the
  cutover started the second attempt with the logins `NOLOGIN` and the
  poolers paused, so a dump-mode move or promotion was down for a second
  whole copy. A move, promotion, demotion or major upgrade now opens writes
  again at the start of any attempt after the first that finds the project
  not yet cut over.
- **A resized project could not be restored to a point in time or have a
  read replica detached.** Both copied the source's profile name, `custom`
  after a resize to a size no profile has, and the create refused it as an
  unknown profile. They now pass the source's CPUs and memory as the size,
  as a node move does; a node move's capacity check is now of the real size
  too.
- **A dedicated project's major upgrade skipped the capacity check and
  dropped the PITR add-on.** Its new instance went onto the project's node
  whether or not there was room for a second one, and with 7 days of
  point-in-time recovery (and billing) whatever the project paid for. The
  preflight and the upgrade now refuse a node without room for it, and the
  new instance keeps the project's window.
- **A region move left the project's WAL archive in the old region.** The
  new instance's archive was placed from the project before the cutover,
  so it went to the old region's storage. It now goes by the region of the
  new instance's node.
- **Replication objects a move's cleanup could not remove stayed for
  ever.** A slot with no consumer kept WAL until the disk filled (on a
  shared cluster, for every tenant there), and the DDL block kept refusing
  the tenant's schema changes. An hourly sweep now removes the
  `xenibase_move_*` subscriptions, publications, inactive slots, logins
  and DDL blocks in project databases that no queued or running operation
  owns, and instances cap slot WAL (`max_slot_wal_keep_size`: a quarter of
  a dedicated volume, 10 GB on an agent-run shared cluster) from their next
  restart.
- **A deleted project's nightly backups were kept forever.** Only its final
  backup was given an expiry, so up to 11 earlier backups (82 with the long
  add-on) stayed on platform storage, listed and restorable. A delete now
  dates its nightly and archive backups with the final backup (30 days), as
  does an organisation's deletion, and the hourly expiry removes them with
  their cross-region copies; backups in an organisation's own bucket are
  left alone. **Migration 00075** dates those of projects already deleted,
  at least a week from the upgrade.
- **Copying backups between two targets at one place deleted them.** Two
  storage targets could name the same endpoint, bucket and prefix
  (`backups` and `backups/` included); a switch between them with "delete
  the originals" copied each object onto itself and then deleted it, and
  turning on data residency could delete a backup as its own cross-region
  copy. Such a target is now refused, and copies, and deletes of an
  original or a copy, between two existing ones are refused too. If two of
  your targets already share a place, send new backups to one of them;
  don't change either's prefix, which leaves the backups on it unreachable.
- **One failed WAL-G listing forgot every base backup.** The agent read a
  failed `wal-g backup-list` as an empty archive, and the base backup that
  followed it marked all of the project's base backups deleted, so its
  point-in-time window restarted at the next night's backup. A failed
  listing is now an error, and a listing without the backup just taken
  forgets nothing.
- **A storage or key switch cut a paid 14- or 30-day recovery window to
  7.** The archive a switch retires (enabling or rotating a project key is
  one) expired after 7 days, so a dedicated project paying for 14 or 30
  could recover only to the switch from day 8. It now stays for the
  project's window.
- "Backup overdue" fired for projects the nightly schedule skips on
  purpose (paused and archived Free projects, branches without backups,
  suspended organisations), and kept the public status page's Backups
  component degraded. It now leaves out what the schedule leaves out.
- **With more than one server, imports and Supabase migration steps failed
  at random.** The source's connection string (and S3 key) was kept in the
  memory of the server that took the request, so a step another server
  claimed failed with "xenibase-server restarted?" and the import rolled
  back, as did any retry. They now travel with the operation, encrypted
  with the master key, and are removed when it ends.
- Nothing pinned the OpenPGP keys derived from the backup key and project
  keys, which are never stored: a crypto library update that derived them
  differently would have left every WAL-G archive and project-key backup
  unreadable, unnoticed until a restore. A test now fixes them.
- An import's verification counted the rows of every table in the source,
  so a source login allowed to read only the imported schemas failed it
  with "permission denied" and the import rolled back after the copy. It
  now reads only the chosen schemas.
- **A Supabase migration's source could be in the platform's private
  network.** Its address check, unlike an import's, did not refuse the
  cloud private network or `XENIBASE_OUTBOUND_BLOCK` for a host the
  platform admin allow-listed for the organisation, so a tenant who
  controls that host's DNS could point it at platform services. It now
  uses the import's check.
- **A backup download that failed part-way looked complete.** Once the
  first bytes were sent, a decryption error ended the response normally,
  so the browser or `curl` saved a truncated archive as a finished
  download. The connection is now cut instead, and the download fails. The
  disaster-recovery runbook decrypted the metadata backup through standard
  output and restored the result even after a failure; it now uses
  `--out`, which leaves no file on failure, and `&&`
  (`docs/disaster-recovery.md`).
- **A signed thumbnail URL opened the original.** A signed URL with a
  transform carried an ordinary download token, so changing `render/sign`
  to `object/sign` in it downloaded the full-size file. A token with a
  transform now serves only that render (`400 invalid_signature` on the
  download route).
- **A signed upload URL skipped the storage policies on what it wrote, and
  could be used again and again.** The upload's row was written with the
  edge's own login, so a policy on the type, size or metadata never
  applied, and an upsert URL could overwrite its path as often as its
  holder liked, for up to 7 days. A signed upload is now written as the
  user who signed it (their role and claims are kept with the URL in the
  new `xb_storage.upload_tokens`, project schema version 8), the URL
  uploads once (only an upload that commits uses it up, on any edge), and
  it lasts 2 hours at most, as documented.
- **A large upload's parts were neither bounded nor counted.** A part's
  presigned URL signed no length, so each took up to the store's part limit
  (5 GiB) whatever the upload declared, and uploads in progress were not in
  the quota check: a 50 MB upload could hold about 20 GB for a day, and
  uploads started together each passed against the same total. Each part's
  URL now signs its exact length, uploads in progress hold their declared
  size against the quota (direct and dashboard uploads count them too, and
  starting one takes its turn on the project's usage row), and a project
  may have 100 open at once (`429 too_many_uploads`).
- **A CDN purge was tried once, and only when a bucket went private.** A
  purge Cloudflare refused was only logged, so the CDN could keep serving
  the now-private files for the bucket's cache time (up to a year), and
  deleting, replacing or moving a public bucket's file, or deleting or
  emptying the bucket, purged nothing. Every such change now purges the
  files' URLs (and their image renders'), and a purge waits in the new
  `cdn_purges` table until Cloudflare takes it: the storage sweep retries
  it from every minute to every hour.
- **Some stored files were never billed, and the storage reconciler could
  never run.** File storage (`storage_gb_hours`) was metered only for
  projects with backend services on, so turning them off, which keeps the
  files, stopped the metering; cached image renders were never measured.
  Every live project holding files is now metered each hour from its last
  measurement, and the nightly reconciler measures the renders, which are
  metered with the files. The reconciler's last run was kept in memory and
  it waited a day from each start, so servers deployed more often never
  ran it; the last run is now kept in the metadata database and one server
  runs it each day.
- **A move to another region left every stored file behind.** The move
  copied the database and switched the project's region, but its files
  stayed in the old region's object store, so every file answered "the
  object's data is missing" afterwards and the old bytes were never
  removed or billed. A region move is now refused (409) while the project
  has files or an upload in progress, when it is asked for and again once
  writes are frozen for the cutover; delete the files first, or move within
  the region (`docs/regions.md`).
- **Every edge held credentials that could delete its region's backups.**
  Files were kept in the region's backup target, so the edge, the process
  that faces the internet and parses uploads and images, was handed the
  access key and secret of the bucket holding the region's backups, WAL-G
  archives and metadata backups. A region can now have a **files target**
  of its own (Platform → Regions; a bucket for files, or credentials
  limited to `files/`), which the edges and the storage sweep use instead;
  it can't be any region's backup or copy target or the default, and can't
  be deleted while it holds files. A region without one keeps working as
  before, with a warning in the server's log, a launch-check warning and
  the new `files_share_backups` alert.
- **A wallet debit that failed is no longer booked as paid.** When a
  transfer's answer was lost, Xenibase looked its key up at the wallet
  provider and settled the invoice as soon as the provider called the
  request finished, without reading how it finished: a transfer that ended
  `failed` marked the invoice paid with no money moved, and only the
  nightly balance reconciliation showed it. A debit is now booked only when
  the provider says it completed. One that ended failed (or was declined,
  cancelled, expired or reversed) is a declined attempt: nothing is posted
  and dunning starts as for a wallet that is short. A finished request in
  a status nobody has written down is neither booked nor retried: it stays
  pending, with an error in the log, for a person to look at. See
  `docs/iswallet.md`.
- **A wallet is no longer debited twice for one invoice.** A debit attempt
  read what the invoice owed before recording itself, and the one pending
  debit allowed per invoice only kept out an attempt that overlapped while
  the other was still pending. An attempt that was slow (reading the
  wallet's balance, say) while another debited and settled the invoice
  then recorded its own and debited again, and the second amount became
  credit that could not be refunded to the wallet. The triggers can meet: a
  deposit, **Pay from wallet** and the daily dunning on every server. The
  amount is now read again under the invoice's lock in the transaction
  that records the attempt, and only what is still owed is debited.
- **A month's invoices that fail to issue are tried again.** The monthly
  run marked a month done whatever happened, so a draft refused for a
  stale exchange rate, a provider outage or a database error stayed a
  draft until the admin issued it by hand, and nothing was collected
  meanwhile; an organisation whose rating failed got no draft at all. A
  month is now done only once every organisation's draft is made, and
  every billing run (every 10 minutes) issues the drafts of past months
  that aren't held, stopping at the first stale rate or outage rather than
  asking the provider for each. Turning automatic issue on therefore
  issues earlier months' unheld drafts too: hold any you mean to issue by
  hand first. The status page's "Last month's invoices are late" now counts
  earlier months as well. See `docs/billing.md`.
- **A deposit whose processing failed is processed again.** A payment
  event that failed (the provider's verify call timed out, the database
  refused) was answered 500 so the provider would retry, but the event was
  already stored, so the retry was answered as a duplicate; the hourly
  re-query had one try of its own, then skipped it too. A deposit could
  stay unbooked, with the books short of the wallet. A stored event that
  failed, or whose processing was cut off, is now processed again when the
  provider redelivers it, when a re-query lists it, and by every hourly
  re-query for 30 days; a deposit is still booked only once. A deposit the
  provider reports as still pending is retried rather than rejected, and
  an event that couldn't be stored at all is answered 500 rather than 200.
  Migration 00091 adds `attempts` and `claimed_at` to `payment_events`.
- **Wallets are no longer debited under superseded debit terms.** The
  version of the debit terms an owner agreed to is stored so that a change
  of wording asks again, and the Billing page did ask, but automatic debits
  only checked that some consent existed and went on under the old
  wording. They now need a consent to the current version; with an older
  one an organisation is treated as without consent until an owner agrees
  again. **Pay from wallet** still works, and each invoice's email says the
  invoice won't be debited and where to agree.
- **Rotating the master key no longer takes backend services offline.**
  The edge and request roles' passwords, the console logins' passwords,
  the keys that sign file URLs and the pooler admin's salt were derived
  from the primary master key, so after `-rotate-master-key` the edge was
  handed new passwords while the poolers and the instances still held the
  verifiers made from the old ones, and every data API, auth, storage and
  realtime request failed until the stored verifiers were cleared by hand;
  signed file URLs stopped verifying too. They are now derived from a
  derive seed, 32 bytes sealed under the master key in the `derive_seed`
  settings row, which a rotation re-seals like every other secret, so they
  do not change. `rotate.Verify` opens the seed and fails when projects
  exist without one.
- **The statement reaper ends a statement that catches its cancel.**
  PL/pgSQL can trap `query_canceled`, so a block that caught it kept
  running the same statement after the reaper's cancel: every 15 seconds
  the reaper cancelled it again and logged another row, and a tenant could
  keep a heavy statement running on a shared cluster indefinitely. The
  reaper now records the backend and the statement's start with each
  cancel, and on a later pass terminates a backend still running a
  statement it cancelled. The project's reaped log shows it as
  `statement_terminated` ("statement ended").
- **The isolation check now audits the backend services' logins and every
  database grant.** It looked at the owner, console and members' logins
  only, so one of the five backend-service logins tenant SQL runs as on
  the shared tier (`<db>_edge`, `_anon`, `_user`, `_service`,
  `_auth_hook`) could keep `LOGIN` while its organisation was suspended,
  lack its connection limit or `temp_file_limit`, gain an attribute or
  join a predefined role, and the check passed; and it asked only whether
  `PUBLIC` could connect, so `CONNECT` on one project's database granted
  to another project's role passed too. The check now covers the five
  logins (which must hold no role), requires every holder of `CONNECT` or
  `TEMPORARY` on a project database to be one of that project's roles,
  and, as V2 §10.4 asks, reports `SECURITY DEFINER` functions owned by
  roles other than the tenant's, apart from Xenibase's own in the `xb_*`
  and `xenibase` schemas with a pinned `search_path`. The live probes also
  try a cross-project grant.
- **One tenant can no longer fill a shared node's disk between size
  samples.** Storage enforcement used only the 5-minute size sample, and
  the soft lock lets a tenant write in a read-write transaction, so a
  tenant at 99% could insert at disk speed for up to six minutes before
  the hard lock, tens of gigabytes past its limit. Projects at the warning
  or the soft lock are now measured with `pg_database_size` on every
  enforcement pass (each minute); one that reaches 120%, or grows by 5% of
  its limit while soft-locked, is hard-locked at once. A hard lock now
  lifts only when the project is back under its limit (it used to drop to
  the soft lock under 120%, letting the tenant write again).
- **Shared-cluster tenants can no longer see each other's locks.**
  `pg_locks` (over `pg_lock_status()`) stayed readable by `PUBLIC` after
  the activity views were hidden, and lists every lock in the cluster with
  its database, relation and backend, so a tenant could tell which other
  projects were active, with how many sessions, and what they touched.
  `SELECT` on `pg_locks` and `pg_prepared_xacts` and `EXECUTE` on
  `pg_lock_status`, `pg_blocking_pids`, `pg_safe_snapshot_blocking_pids`,
  `pg_isolation_test_session_is_blocked` and `pg_prepared_xact` are now
  revoked from `PUBLIC` in every shared project database, and the
  isolation check reports any of them readable. Query insights' locks view
  is unchanged.
- **Creates sent at once no longer go past the projects and branches
  quotas or the dedicated allowance.** The quota was counted before the
  create, outside the transaction that recorded it, so N requests sent
  together each saw the same count and all succeeded: a Personal
  organisation limited to 10 projects could hold 10 + N, and the same went
  for branches, detached branches, dedicated projects, promotions and read
  replicas. Each of these now counts again in the transaction that records
  it, holding the organisation's row (`SELECT … FOR UPDATE`), and a create
  past the limit answers `409 quota_exceeded`. Read replicas, and a queued
  promotion's target instance, now count towards the dedicated allowance
  (a replica as an instance the size of its primary); they were not
  counted, so replicas could be added whatever the allowance.
- **Suspension and hard locks now switch off the logins a dedicated
  project's owner created.** With role management on, the owner's own
  logins (an app login, say, recorded in `project_owned_logins`) were left
  out of the logins a suspension or a hard storage lock switches off, so
  they could still log in at the instance from the private network, and
  sessions opened before kept running. They are now switched off and their
  sessions ended with the project's other logins, and switched back on
  with them; the role sync keeps them recorded meanwhile.
- **Container logs are rotated.** No service in the compose files set
  `logging:`, so Docker's default `json-file` driver kept every line (one
  per API request, and the text of every slow tenant statement) until the
  disk filled. Every service in `deploy/compose`, the status page's and the
  pooler hosts' compose files now uses `json-file` with `max-size: 50m` and
  `max-file: 5`, at most 250 MB per container. Existing containers pick it
  up when they are next recreated (`./install.sh` does it).
- **An upgrade's rollback no longer loses what was written while the images
  built.** `upgrade.sh` took its metadata backup before `git checkout` and
  `install.sh`, whose image build takes minutes while the old server keeps
  writing, so a rollback after a migration restored a backup that missed
  everything done in that time (projects created or deleted, password
  changes, payment webhooks), besides what the new server wrote during the
  checks. It now checks out the tag and builds its images first
  (`install.sh --build-only`, new) while the old version serves, then stops
  xenibase-server and the agent, takes and verifies the backup, and starts
  the new version (`install.sh --no-build`, new). A failed build rolls back
  with the old version still serving and nothing restored; a failed backup
  starts the old version again. What the new version writes before a
  failed check is still lost when the rollback restores; `docs/deploying.md`
  ("What a rollback keeps") says what that means. A tag whose `install.sh`
  lacks `--build-only` is upgraded the old way, backup first. Exit statuses,
  the `.meta` file and `deploy-ssh.sh` are unchanged, except that a failed
  backup is now exit 2 (rolled back) rather than 1, since the tag is
  checked out and built by then.
- **Upgrade backups and `.env` are readable by their owner only.**
  `upgrade.sh` created its dump (password hashes, every sealed secret) under
  the shell's umask, usually 644, in a 755 folder, and `chmod 600`ed it only
  after `pg_dump` finished; its `.meta` file and log stayed 644. It now
  creates each file mode 600 before writing to it and makes
  `upgrade-backups/` mode 700 (`deploy-ssh.sh` creates it so too), without
  changing the umask of what `git checkout` writes. An `.env` copied by hand
  from `.env.example` kept the copy's mode; `install.sh` now sets an
  existing `.env` to 600 on every run and warns when it had to.

- **Another organisation can no longer capture a customer's support
  tickets.** Billing contacts and WhatsApp numbers were whatever an
  organisation's owners and admins typed, and a billing contact ranked
  first when routing inbound email: an organisation that added
  `victim@b.example` as a billing contact got every ticket the victim
  emailed, its owners and admins read them and the replies, and its
  members could reply into them by email; a WhatsApp number did the same,
  and its real owner's organisation could no longer register it. Now an
  address or number routes tickets only once verified. A billing contact
  is verified at once when it is the verified address of one of the
  organisation's members; any other address is emailed a confirmation
  link (`POST /api/v1/billing/contacts/confirm`, the `/confirm-contact`
  page) and gets billing email meanwhile, as before. A WhatsApp number
  stays pending until the code the dashboard shows (`XB-12345678`) is sent
  from it to the support number; pending registrations don't route and
  don't stop another organisation registering the number, and the one
  that verifies drops the others. An inbound email joins a ticket only
  from its requester or a member of the ticket's organisation whose
  address is verified, never from a billing contact alone. The API's
  `BillingContact` gains `verified`, and `SupportPhone` gains `verified`,
  `code` and `code_expires_at`.
- **An inbound email's sender is no longer taken on trust.** The
  inbound webhook read `From` and ignored the provider's verdicts, so mail
  forged as an owner opened a ticket under the owner's organisation, or
  joined the owner's thread with its `[T-n]`. The sender is now trusted
  only on a DMARC pass, or DKIM and SPF passes aligned with `From`'s
  domain, from Postmark's `Received-SPF` and `X-Spam-Tests` headers,
  `Authentication-Results` naming `XENIBASE_SUPPORT_AUTHSERV_ID`, or the
  plain body's new `authentication_results`. Other mail still opens a
  ticket, with no organisation or user, flagged `unverified_sender`
  (a badge and a warning in the support console); it never joins a
  thread, and its acknowledgement says only the ticket's reference.

- **The CLI no longer sends a context's token to another server.**
  `--server` and `XENIBASE_SERVER` replaced only the server of the selected
  context, so `xenibase whoami --server https://staging.example` sent the
  production token to staging, as would a CI job setting `XENIBASE_SERVER`
  on a machine with a logged-in context. When the server named differs from
  the context's (by scheme, host and port), the context's token, `token_cmd`
  and CA file are now left out: the token comes from `XENIBASE_TOKEN`, or the
  one saved context for that server, or the command stops with exit code 2.
  `--context` with a different `--server` is refused unless `XENIBASE_TOKEN`
  is set. And `login` accepted `http://` for any host, so a token could travel
  and be saved for a plain-HTTP server: `http://` is now accepted only for
  `localhost`, `127.0.0.0/8` and `::1`, and a saved token is not sent over
  `http://` to any other host. See `docs/cli.md` ("Which server and token a
  command uses").
- **A release is published only after CI passed on its tag.** The release
  workflow started on the same tag push as CI and did not wait for it, so a
  tag whose tests then failed still got a public GitHub release. Publishing
  is now the `release` job of `ci.yml`, which needs `ci`, `e2e`,
  `docs-install`, `audit` and `upgrade` to pass first; it alone can write to
  the repository, and `release.yml` is gone. See `docs/deploying.md` ("Where
  a release comes from").
- **Tests that never ran in CI now run, and skips are counted.**
  `TestDumpRestoreCopy` (the agent's real `pg_dump` and `pg_restore`) and
  `docker.TestAgainstDaemon` skipped in every run because nothing set
  `XENIBASE_TEST_PG_BIN` or `XENIBASE_TEST_DOCKER`; the `ci` job now installs
  the Postgres 18 client tools and sets both, and `TestAgainstDaemon` fails
  rather than skips when it is asked to run without a daemon or image. The
  second half of `TestDedicatedResize` (a size its node can't hold moves the
  project) skipped on a runner with fewer than three CPUs; it now fills the
  node by memory, so it runs on any runner. `make test-go` and
  `make test-integration` pipe `go test -json` through
  `internal/tools/testsummary`, which prints each package's result, the
  output of failing tests, the counts, and every skipped test with its
  reason, and fails when a test named in `XENIBASE_TEST_MUST_RUN` skipped;
  CI names the tests its environment is there for.
- **Caddy is pinned, the images are scanned, and dependency updates are
  proposed.** Caddy ran from the floating `caddy:2`, so two installs of one
  release could run different Caddy, and the DNS plugins were built at
  whatever version was latest. Caddy is now `caddy:2.10.0` in the bundle,
  the status page and the DNS-plugin build (`xcaddy build v2.10.0`, the
  version `test/acmedns` checks), and the cloudflare (v0.2.4) and desec
  (v1.0.1) plugins are pinned to versions built for it. A weekly
  `image-scan` job (and on demand) builds the images the install runs, pulls
  Caddy and PgBouncer, and scans each with Trivy, failing on a fixed CRITICAL
  or HIGH vulnerability. And `.github/dependabot.yml` proposes weekly,
  grouped updates for the Go modules, the npm trees, the Dockerfiles and
  compose images, and the workflows' actions.
- **The upgrade rehearsal starts from the latest release.** `make
  test-upgrade` installed v4.1.0, which its comment called the previous
  release four releases later. It now finds the newest `vX.Y.Z` tag
  reachable from the commit (not one on the commit itself, so CI on a
  release tag upgrades from the release before), falling back to v4.1.0;
  `UPGRADE_FROM` still overrides it.
- **Interactive operations no longer wait behind moves and backups.** The
  queue took the oldest runnable operation, 4 at a time per server, so two
  48-hour moves and the nightly backups (all queued between 02:00 and
  04:00 UTC) could hold every slot while a create, restore or delete
  waited. Each operation kind now has a class: interactive (create,
  delete, restore, rotate, settings, pause and resume, branches, the
  default), long (moves, major upgrades, promotion and demotion, HA
  enable, replicas, resizes, imports, Supabase user and storage copies,
  branch file copies, Move all) or scheduled (backups, base backups,
  restore tests, the metadata backup, storage switches, isolation checks,
  minor upgrades, the Free tier's pause and archive, the V1 renames and
  credential expiry). A server claims interactive operations first, and
  lets long ones hold at most half its slots and long and scheduled ones
  together all but one, so with the default 4 slots at most 2 long and 3
  scheduled operations run at once and one slot is always free for
  interactive work. The claim keeps `SKIP LOCKED`, the lease, the one
  exclusive operation per project and the per-organisation limit. A new
  `queue_age` alert fires when the oldest runnable operation of a class
  has waited longer than 15 minutes (interactive, critical) or an hour
  (long and scheduled, warning).
- **Every stuck project raises `project_stuck`.** The alert covered
  projects left `moving`, `promoting`, `demoting` or `upgrading` only. It
  now covers a live project in any status but `active` (paused and
  archived projects are `active`) with no queued or running operation 10
  minutes after its last one ended: also `provisioning`, `restoring` and
  `deleting` (critical: nothing repairs them, see `docs/operations.md`)
  and `error` (warning: delete the project once the cause is fixed). The
  repair loop still thaws only the move-like statuses, the ones with a
  safe automatic repair.
- **One server collects metrics.** Every xenibase-server, every minute,
  listed every active project, opened a fresh admin connection to every
  instance, read every PgBouncer and upserted `metric_points`, so each
  added server repeated the work and multiplied the instance connections.
  Now one server collects at a time, under an advisory lock held on a
  connection of its own, and another takes over on its next round when
  it stops. It keeps one admin connection per instance between rounds,
  opened again after the instance closes it or its address or
  credentials change, and closed when idle or when the instance has no
  active project left. Each server still reads its own local PgBouncers,
  which only it reaches, and leaves the counts in `pooler_readings` for
  the collecting server, so `pooler_clients`, `pooler_waiting` and the
  Free tier's activity cover every server's poolers. Every server still
  serves `/metrics` from the stored points.
- **Webhook `LISTEN` connections are capped and released when idle.** The
  delivering server held a direct admin connection, outside the poolers,
  for every project with webhooks, and nothing counted them against the
  cluster's `max_connections` (500 in the bundle). Now an instance gets at
  most `XENIBASE_WEBHOOK_LISTEN_MAX` (50) of them, a project gives its own
  back once its outbox has had nothing to send for
  `XENIBASE_WEBHOOK_IDLE_AFTER` (10 minutes), and the other projects are
  polled every `XENIBASE_WEBHOOK_IDLE_POLL` (30 seconds), every 5 seconds
  while events are going out, taking a connection again when one is free.
  Order and at-least-once delivery are unchanged. `/metrics` shows the
  number held as `xenibase_instance_webhook_listen_connections`, labelled
  by instance, kind and node.
- **Importing a database through a PgBouncer failed.** The import (and the Supabase migration) opened its connection to the source with `default_transaction_read_only=on` as a startup parameter. A PgBouncer in front of the source, such as the pooler of a Xenibase V2 instance, refuses any startup parameter it doesn't ignore, so the preflight stopped with "FATAL: unsupported startup parameter: default_transaction_read_only". Both now connect plainly and make the session read-only with `SET` once connected, which works through a pooler in session mode and straight to Postgres. The copy itself is made by `pg_dump`, which reads in its own read-only snapshot. Tests run the connection against a fake pooler that refuses the parameter.
- **A source that doesn't answer is explained, not an "internal error".** When the import's preflight (or the import itself) can't read the source in time, for example because a pooler in front of it has no free connection for that login, or a query is refused, the answer is now a clear request error naming the likely cause (the password is redacted). It was a 500 after the preflight's one-minute limit.

### Upgrading
- Caddy is recreated once by this upgrade (its Caddyfile changed): the web
  UI and API drop for a second or two; certificates are kept in its volume.
  Port 80's redirect for hosts without a site is now `CADDY_HTTP_REDIRECT`,
  set by `compose.yaml` to the web UI as before, and a 308 rather than a
  302; if you run the bundle's Caddyfile some other way, set it. Caddy now
  also publishes UDP 443 (HTTP/3): `sudo ufw allow 443/udp`. Co-hosting is off until you add
  `COMPOSE_FILE=compose.yaml:compose.cohost.yaml` to `.env` and run
  `./install.sh --no-build` (`docs/cohosting.md`). Once it is on, an
  upgrade or rollback to a release from before co-hosting is refused.
- Migration 00102 adds `pooler_readings`, where each server leaves its
  local PgBouncers' counts for the server collecting metrics. Nothing to
  set. With several servers, the first to start after the upgrade
  collects; points from older servers still running the previous release
  are upserted alongside until they are upgraded.
- New settings, passed through by the bundle's `compose.yaml`:
  `XENIBASE_WEBHOOK_LISTEN_MAX` (default 50; `0` polls every project),
  `XENIBASE_WEBHOOK_IDLE_AFTER` (10m) and `XENIBASE_WEBHOOK_IDLE_POLL`
  (30s). A project with webhooks that has been quiet for 10 minutes, or
  past the cap on its instance, can now take up to 30 seconds to send its
  first event; lower `XENIBASE_WEBHOOK_IDLE_POLL` or raise the cap if that
  matters more than the connections. An instance with more than 50 busy
  webhook projects has the rest polled; leave room in its
  `max_connections` before raising the cap.
- Migration 00101 adds `agent_client_certs` and `agent_client_cert_state`.
  Agents of this release accept any `xenibase-server` certificate, as
  before, until a server of this release gives them a list; from then on
  only the listed serials, plus, for 31 days after an agent's first list,
  certificates that name no server (issued by an older server, which
  registers none). So an older agent works with a newer server (it never
  asks for a list), and a newer agent with an older server (no list is
  pushed). With several servers on one metadata database, finish
  upgrading all of them within those 31 days: an older server still
  running after that is refused by every agent that has a list. A server
  needs its host name to be unique among them to revoke one by name
  (revoking by serial works either way). `client-serials.json` in an
  agent's state directory holds its list; an agent restarted without it
  accepts by subject again until a server's next health check (30
  seconds) gives it a new one.
- Caddy changes from `caddy:2` to `caddy:2.10.0` on the next `docker compose
  up`. An install with backend services on keeps the Caddy image
  `enable-services.sh` built until it is run again, which rebuilds it pinned.
- A CLI context saved for an `http://` server other than this machine stops
  working: log in again with `https://`, or, on a network you trust
  without TLS, set `XENIBASE_ALLOW_HTTP=1` (each command warns). A script that sets `XENIBASE_SERVER`
  to a server other than its current context's needs `XENIBASE_TOKEN`, or a
  context for that server.
- Migration 00097 adds billing contacts' `verified_at` and confirmation
  token, and lets several organisations hold a WhatsApp number pending
  (`org_support_phones` is keyed by organisation and number, with
  `verified_at` and a `code`). Billing contacts that are a member's
  verified address count as verified. The others keep getting invoices,
  billing and status page email, but their email to support opens tickets
  without an organisation until they are confirmed: **Send the link
  again** under Billing → Billing contacts emails each one the link. Every WhatsApp
  number registered before the upgrade is pending, with a code good for
  30 days shown under Organisation → Support; its messages get the "how to
  reach support" reply until the code is sent from it.
- Migration 00098 adds `tickets.unverified_sender`. Inbound email that
  isn't authenticated no longer threads or reaches an organisation. With
  Postmark nothing needs setting. With another provider, have it pass its
  verdict in `authentication_results`, or set
  `XENIBASE_SUPPORT_AUTHSERV_ID` to the authserv-id of the
  `Authentication-Results` header it adds; otherwise every inbound email
  is unverified (`docs/support.md`, "Inbound email").
- **Upgrade xenibase-server before xenibase-status.** A status page of this
  release requires the `v2` push signature and refuses (401, logged as "no
  v2 signature") heartbeats, incidents, SLA and subscriber pushes from an
  older server. A new server still sends `v1` too, so an older status page
  keeps working with it until upgraded. Something else that pushes to the
  status page must sign with `statusapi.SignPush`.
- Migration 00095 adds `alert_deliveries` (each alert event's delivery per
  channel), `alert_grace` (the grace clocks), and `alerts.clear_count` and
  `cleared_since`. Alerts now resolve about a minute later (3 clear
  evaluations). Resolved alerts older than 90 days, and their deliveries,
  are deleted within an hour of the upgrade. Resolved alerts of the last 7
  days whose firing was never delivered are sent as `alert.resolved` once
  a channel works. Monitoring that keys on the status page's probe error
  text gets the class only; the full error is in xenibase-status's log.
- Migration 00094 adds the node lifecycle `retiring`, with
  `nodes.retiring_at` and `nodes.retiring_from`: an empty node out of
  placement whose server the next sweep deletes. The API's node
  `lifecycle` can now be `retiring`.
- Migration 00093 adds `backups.verified_at`, when a backup's restore test
  passed. Earlier backups have none; an archive in progress at the upgrade
  tests its backup again before dropping the database.
- Migration 00088 adds `api_tokens.parent_id` and a trigger that revokes a
  token's descendants with it. Tokens created by other tokens before the
  upgrade have no recorded parent: to find any an OAuth app made for
  itself, look under Organisation → API tokens for tokens created via
  `api` by a user with a connected app, and revoke them.
- A password reset, a two-factor reset, and (by default) a password change
  now revoke every API token the user has, including the CLI's and
  connected apps': CI jobs using a revoked token fail with
  `401 invalid_token` until given a new one. A password change keeps them
  with `"revoke_tokens": false` (or by unticking the box under Account →
  Security). Creating a token from a browser session, or approving
  `xenibase login`, asks for the password and code when the last step-up is
  more than 10 minutes old; scripts that create tokens with a session
  cookie call `POST /api/v1/auth/reauth` first.
- Organisation invitations are capped at 100 per organisation and 50 per
  inviter in any 24 hours. An installation that onboards more people a
  day raises `XENIBASE_INVITES_PER_ORG_DAY` and
  `XENIBASE_INVITES_PER_USER_DAY` (0 turns a cap off).
- Migration 00087 adds `users.lockout_notified_at` and the
  `login_address_failures` table. Sign-in locks now double with each
  further failure up to a day instead of staying at 15 minutes, and their
  owners are emailed.
- Backend services' schema version 7 runs on every enabled project with its
  next reconcile (within seconds of the upgrade). It revokes the request
  roles' `EXECUTE` on functions an extension installed; the data API no
  longer serves them, so wrap one in a function of your own if an app calls
  it.
  The same version adds `xb_auth.sync_grants`, which the control plane
  runs straight after: anon and user lose their privileges on tables without
  row-level security (except `SELECT` on public tables), materialized views
  and views that run as their owner, in every schema of the project's,
  exposed or not, including grants made by hand. A view or function that
  read such a table with the publishable key now answers `403 rls_required`
  (or `403 permission_denied`): enable row-level security on the table, or
  list it as public if anyone may read it. See `docs/upgrade.md`
  ("Upgrading to 4.2.4").
- Migration 00060 adds `instances.max_connections`. Existing instances keep
  100 until they are resized.
- Migrations 00068 and 00069 move children an earlier transfer left behind to
  their project's organisation and add the keys; 00070 builds two indexes
  concurrently for the retention sweep (`docs/upgrade.md`, "Upgrading to
  4.2.4").
- Migration 00061 adds `edge_credentials`; migration 00062 removes SCRAM
  verifiers from finished password rotations and credential switches.
- Migration 00075 gives the nightly and archive backups of projects deleted
  before the upgrade, on platform targets, their final backup's expiry, and
  at least seven days: they are deleted from a week after the upgrade.
- Signed upload URLs made before the upgrade stop working (`400
  invalid_signature`): they have no row in `xb_storage.upload_tokens`, so
  they can't be used once. Apps sign a new URL; they last 2 hours at most.
  A project's signed uploads fail until its schema reaches version 8, which
  the backend services reconciler applies within minutes of the upgrade.
- Migration 00083 adds `cdn_purges`, the CDN purges the storage sweep
  retries; `project_storage.transform_bytes`, the cached renders' size; and
  `storage_reconciler`, the reconciler's last run. The first server to
  start runs the reconciler straight away. Projects whose backend services
  are off have their files metered from the next sweep.
- Migration 00082 adds `regions.files_target_id`. Existing regions have
  none, so their files stay in the backup target and the
  `files_share_backups` alert fires for each region with backend services:
  give each a files target, copying `files/` across around the switch
  (`docs/regions.md`, "Files target"; `docs/upgrade.md`).
- The first server to start makes the derive seed. On an install with
  projects it is the current master key, so every derived password and URL
  key stays as it is; a new install gets random bytes. Upgrade before you
  rotate the master key. A rotation run before any server of this release
  started makes the seed from the old key itself, and refuses when
  `XENIBASE_MASTER_KEY_PREVIOUS` lists more than one key, since it cannot
  tell which one the servers used (`docs/operations.md`, "Secrets").
- Migration 00089 adds `reaped_sessions.pid` and `started_at` and the
  `statement_terminated` kind, which `GET /api/v1/projects/{id}/reaped`
  can now return. A statement cancelled before the upgrade has no `pid`
  recorded, so if it caught the cancel it is cancelled once more, then
  ended on the following pass.
- The isolation check audits more (the backend-service logins, every
  grantee of `CONNECT` and `TEMPORARY`, `SECURITY DEFINER` functions), so
  the first check after the upgrade can fail on something earlier checks
  missed, such as a grant made by hand, and raise `isolation_check_failed`.
  Its log names each finding.
- Migration 00090 queues `apply_settings` for each active shared project,
  which revokes `pg_locks` and the lock functions from `PUBLIC` in its
  database (a project with an exclusive operation pending gets it from its
  next `apply_settings`). Tenant SQL, including the SQL console, that
  reads `pg_locks` or calls `pg_blocking_pids` on the shared tier now
  answers "permission denied"; the project's Query insights → Locks view
  shows its blocking chains instead.
- Read replicas now count towards an organisation's dedicated allowance,
  so the Usage & quotas page shows more in use where there are replicas,
  and an organisation already at its allowance gets new replicas and
  dedicated projects refused (or a promotion turned into a request) until
  the allowance is raised.
- The operations queue has classes (no migration). With the default 4
  workers a server runs at most 2 long operations (moves, upgrades, HA,
  replicas, resizes, imports) and 3 scheduled ones (backups and other
  timetabled work) at once, where it used to run 4 of either: a night with
  many projects to back up takes longer, and `queue_age` warns if a
  scheduled operation waits over an hour. Raise `XENIBASE_WORKERS` for
  more of both; with `XENIBASE_WORKERS=1` nothing is kept back. Servers of
  an older release sharing the metadata database still claim oldest first
  until upgraded.
- `project_stuck` now also fires for projects left `provisioning`,
  `restoring`, `deleting` or `error` with no operation, so an install may
  see it for such projects at the first evaluation after the upgrade.
  Delete a project in `error`; the others need repair by hand
  (`docs/operations.md`, "Projects stuck in a status").
- Migration 00056 adds `regions.api_domain` and `region_early_access`. Nothing
  changes until a region is given a domain or an early-access list.
- Migration 00057 adds `projects.manage_roles` and `project_owned_logins`.
  Nothing changes until an owner turns role management on.
- Migration 00058 adds `projects.allowed_cidrs`. The poolers now use
  `auth_type = hba` with an `hba.conf` xenibase-server writes next to
  `databases.ini` and `userlist.txt`. **Upgrade the pooler hosts first**
  (agent and PgBouncer configuration, `xenibase-pooler-host` image), then
  xenibase-server: an older pooler-host agent refuses bundles that carry
  `hba.conf`. A compose install with the poolers in the bundle gets both
  together from `./upgrade.sh`; for a dev checkout, run `make pooler-seed` and
  recreate the poolers.
- Migration 00059 adds the settings to `read_replicas`. Existing replicas keep
  Postgres's defaults (feedback off, 30 s), which they already ran with.

## v4.2.3

- **Upgrades rebuild the edge.** `install.sh` built the server and agent images but not the edge, so a deployment with backend services on kept running the old edge after `upgrade.sh` (v4.2.2's browser preflight fix never reached it). The edge is rebuilt on every install and upgrade while the `services` profile is on. If you upgraded to v4.2.2 and use backend services, upgrade again.
- **Two-factor sign-in is off by default for ordinary accounts.** New accounts sign in with a password and turn on a TOTP second factor themselves, under Account → Security (password, QR code, first code, then recovery codes; turning it off asks for a password and a code, and both changes are emailed). Platform admins and support staff still must have it and cannot turn it off. Accounts that already enrolled keep it. Step-up confirmations (deleting a project, spending money) ask for the password alone when two-factor is off. A reset by an administrator now leaves an ordinary account on password sign-in instead of making it enrol again. API: `POST /auth/login` returns the session itself for an account without two-factor (`challenge_id` is then absent), `POST /auth/reauth` takes the code only when it is on, and `GET /me/totp`, `POST /me/totp/setup`, `/enable` and `/disable` are new.
- **Backups to S3 and R2 work again.** The agent and Postgres images, built on the official `postgres` image, had no CA certificates, so every upload failed with "x509: certificate signed by unknown authority" (it also affected WAL-G archiving from dedicated instances). Both images now install `ca-certificates`, and the build fails if they are missing. `./upgrade.sh` rebuilds them; recreate dedicated instances' containers to pick up the new Postgres image.
- The storefront guide says how a webhook behaves across environments (one public URL each, where the secret goes).

### Added
- **OAuth for third-party apps.** An app registered by a platform admin
  (`POST /api/v1/admin/oauth/clients`) can send a user to `/oauth/authorize`,
  where they consent per organisation: narrow the scopes, restrict projects,
  choose the expiry, approve or deny. The app exchanges the single-use code
  (10 minutes, PKCE S256 required of every client) at `POST /api/v1/oauth/token`
  for an ordinary API token, and can give it back at `POST /api/v1/oauth/revoke`.
  Tokens issued this way show under **Account → Connected apps** with the app's
  name (`oauth_client_name`, `created_via: oauth`) and **Disconnect** revokes
  them; a second use of a code revokes the token it issued; disabling the app
  revokes everything it holds. Consents, issues and revocations are audited.
  Taskiem is the first such app. See `docs/oauth-apps.md`.
- **Integrator roles on dedicated instances.** `POST /api/v1/admin/projects/{project_id}/roles`
  (platform admin, step-up auth) creates the named `NOLOGIN` roles on a
  dedicated project's instance and grants them to the owner role
  `WITH ADMIN OPTION`, for integrators whose migrations expect them (Taskiem's
  `taskiem_app` and `taskiem_dispatch`). The roles are recorded on the project,
  recreated by moves, named by the demotion check and expected by the
  isolation audit. Shared projects answer `409 conflict`.

## v4.2.2

### Fixed
- **Browser apps couldn't call the API with Xenibase's own clients.** Every client sends
  `X-Client-Info`, and the edge's answer to a browser's preflight didn't allow it, so
  the first request of every browser app (and the Next.js guide's sample) was blocked by
  CORS. For an allowed origin the edge now allows the request headers the browser lists
  in its preflight. A test sends a real preflight with the headers the clients send.
- Backend services through the install bundle didn't work at all: the edge exited at
  once (its trusted-proxy setting was a bare address, and the edge wants a network range),
  and Caddy couldn't get the wildcard certificate with acme-dns (the plugin only
  expands `{env.…}` in the password, but the script used it for the username, subdomain
  and server URL as well). `enable-services.sh` now writes those three out and reloads
  Caddy, the compose file uses `172.31.250.10/32`, and tests check both: the script's
  output for each provider, and the real plugin against a fake acme-dns server
  (`make test-deploy`, `make test-acmedns`).
- With acme-dns, Caddy no longer waits on its own check of the acme-dns nameserver
  (`propagation_timeout -1`): from the first real server that UDP lookup timed out and
  failed a certificate acme-dns had served correctly. The health check in the docs
  (`/healthz` through the public address) couldn't work behind the wildcard site; it
  now says how to check from inside, and what an unknown name answers.
- The app's text and layout were about 12% smaller than intended (the page's
  root font size was 14px, and Tailwind sizes are in rem): text-xs rendered at
  10.5px and text-sm at 12.25px. The root is the browser default now.
- The wallet's bank account is shown as bank details: the account number large,
  then the bank and the account name, each with a copy button, and *Copy all
  details*. The account name no longer carries the provider's instruction
  ("Please make a bank transfer to …"). The API's wallet lists every account
  (`accounts`), and the page shows each, though a wallet has one today.
- An upload through xenibase-edge whose object store failed (unreachable,
  bad credential) was answered `400 incomplete_body` ("the upload ended
  before its length"), blaming the client and logging nothing. Only a body
  that really ended early is now `incomplete_body`; a store failure is
  `503 storage_unavailable` and the edge logs the cause.

### SDK
- `@xenibase/client` 0.1.0 is on npm (`npm install @xenibase/client`), under the
  Apache-2.0 licence.
- `@xenibase/client` 0.1.1: a CommonJS build as well as ES modules (a `require` from a
  script or `tsx` in a package without `"type": "module"` used to fail with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`), and a network failure says why (`fetch failed <-
  ECONNRESET: …`, on `error.cause` too). `X-Client-Info` now follows the package version.
  Publish it with `npm publish` from `sdk/js`.

### Docs
- The admin auth API in full: creating users (`email_confirm`), and `generate-link`
  (which types need an existing user, that `redirect_to` must be an allowed redirect URL,
  the answer's fields, and how to get a session from a code in a test).
- The team guide: policies written with `current_database()` so one migration works on
  every project, how to make fewer round trips (embedded reads, `Promise.all`, a function
  that returns a whole page's data), testing sign-in without an inbox, where the linked pages
  are when the guide is shared as one file, and the distance to the project's region.
- [Enabling backend services](docs/enabling-backend-services.md): the full method for
  a compose install, with the routes that were tried (Cloudflare, NS delegation,
  deSEC, a registrar's reseller API, acme-dns) and why production uses acme-dns.
- [Building on Xenibase: a team guide](docs/guides/storefront.md): a domain
  storefront from nothing to a safe backend, for people new to backend services
  (the model, keys, row-level security, auth, orders through a webhook, files,
  live updates, a launch checklist, how to report problems).


## v4.2.1

### Backend services in the install bundle
- `deploy/compose/enable-services.sh <api-domain>` turns on backend services
  on a compose install: it runs `xenibase-edge` behind Caddy, with the
  wildcard certificate for `*.<api-domain>` obtained and renewed through a
  DNS challenge (Cloudflare, deSEC, or acme-dns for a DNS host with no API; a CNAME can
  delegate just the challenge). Existing installs are unchanged until it is run.
  See [Running xenibase-edge](docs/backend-services.md#running-xenibase-edge).

## v4.2.0

### Fixed
- The wallet panel has a **Get the bank account** button when the provider
  didn't return the wallet's bank account as it was opened (it showed
  nothing before).

### Email
- Every email now goes out with an HTML part in one branded layout (the logo,
  a card, a button for the link, a footer), and the plain text as before.
  Light and dark, and on a phone.
- The messages are written in a warmer voice: sign-up, verification,
  password reset, approval, two-factor and role changes; invitations; API
  tokens; invoices, receipts, wallet and overdue notices, prepaid, budget and
  spend-cap alerts, price changes; branches, jobs and webhooks; the Free
  tier's pause, archive and delete notices. Subjects keep their key words.
- Your projects' own emails (confirmation, magic link, password reset,
  invitation, email change) are laid out under the project's name, with no
  Xenibase branding. Project → Auth has a **Clean email layout** switch to
  send a template's text exactly as written instead.
- `xenibase-server mail-preview <dir> [public-url]` writes sample emails
  as HTML and text files to look at in a browser.

### Legal documents
- The service level agreement, data processing agreement, order forms and the
  terms of use and privacy notice are shown as documents: headings, lists and
  tables in the app's type, with a contents list for a long one and a button
  to print it or save it as a PDF. They were the Markdown source. Raw HTML in a
  document is never shown, and only web, mail and phone links are linked.
- The editors have a Preview tab, so what readers will see is seen before a
  new version is published.

### Sign-in screens
- A new look for sign-in, sign-up, verification, password reset, invitation
  and the setup wizard: larger headings and a brand panel of receding
  doorways. The words on the screens are unchanged.

### New brand
- A new logo, the doorway, and a teal accent in both themes, replacing the
  purple. The browser tab icon was still PGDock's: it is Xenibase's now,
  with app icons and a sharing card for link previews. See [Brand](docs/brand.md).

## v4.1.0

### Renamed: Xenibase
- The product is now **Xenibase** (it was PGDock). Everything follows, as a clean
  break: the `xenibase-server`, `xenibase-agent`, `xenibase-edge` and
  `xenibase-status` binaries and the `xenibase` CLI; `XENIBASE_*` environment
  variables (the old `PGDOCK_*` names are not read); `xb_` API key prefixes
  (`xb_pub_…`, `xb_sec_…`), registration tokens (`xbreg_…`), and the `xb_auth`,
  `xb_storage` and `xb_realtime` schemas in project databases; the
  `xenibase_*` cookies and `X-Xenibase-*` headers; invoice numbers
  (`XB-YYYY-NNNNNN`, credit notes `XB-CN-…`); the Go module path, the SDKs
  (`@xenibase/*`, the Dart package) and the default domain (`xenibase.ng`).
  Format identifiers inside data (such as the backup key file's magic header)
  are unchanged. An install of an earlier release isn't upgraded in place:
  install fresh and import its projects.

### Billing: dollar prices, wallets
- Prices are in **US dollars** (cents) and an invoice is converted to naira
  when it is issued, at a rate frozen on it (the market rate, the spread, the
  effective rate, when and where it was priced). The invoice, its PDF and its
  email show both. A rate older than `fx_max_age_hours` (4) is refused: the
  invoice stays a draft. The ledger, payments and credit notes stay in kobo.
  A price book in naira still works, and a platform with no wallet provider
  starts with one.
- Each organisation has a **wallet** at the wallet provider (iswallet),
  funded by bank transfer into its own account number and debited for each
  invoice when it is issued, and when it is topped up, under a **consent** an
  owner gives (and can withdraw) and Xenibase records. An unanswered debit is
  looked up by its idempotency key and never repeated; a wallet too short for
  an invoice starts dunning and pays it when topped up. The nightly
  reconciliation compares every wallet's balance with the books. New endpoints
  under `/orgs/{org}/billing`: `wallet`, `debit-consent`, and `pay-from-wallet`.
  Configured by `XENIBASE_ISWALLET_*`. See docs/payments.md and docs/iswallet.md.
- **Removed: cards, saved cards, hosted checkout, iSpend ("Pay with iSpend")
  and wallet mandates, USDT top-ups, automatic top-up and card expiry
  reminders.** The Flutterwave provider and the old iSpend merchant provider
  are gone. An organisation pays from its wallet (debited with its consent, or
  by **Pay from wallet** on an invoice), or by a manual payment the platform
  admin records (bank transfer, cheque); an organisation without a wallet
  stays on prepaid, topped up by manual payments, with no automatic top-up.
  - Configuration removed: `XENIBASE_FLW_*`, `XENIBASE_ISPEND_*`,
    `XENIBASE_PAY_CARDS`, `XENIBASE_PAY_VA_PRIMARY`, `XENIBASE_PAY_VA_FALLBACK` and
    `XENIBASE_PAY_WALLET`. Kept: `XENIBASE_ISWALLET_BASE_URL`, `_API_KEY`,
    `_WEBHOOK_SECRET`, `_OWNER_PREFIX` and `_CLIENT_ID`. Unregister the old
    providers' webhooks.
  - API removed: `POST /api/v1/orgs/{org}/billing/checkout`,
    `GET`/`DELETE /billing/payment-methods...`,
    `POST /billing/payment-methods/{id}/default`,
    `PUT`/`DELETE /billing/auto-topup`, `BillingSettings.stablecoin`,
    `BillingAccount.auto_topup`, and `channels.card` and `channels.stablecoin`
    (`channels` is now `{wallet, transfer}`). The payment webhook route is
    `POST /api/v1/payments/webhooks/iswallet` only. The `card_failing_since`
    field and the dunning step names keep their names and now mean "automatic
    wallet charge failing since".
  - Refunds: only manual payments can be refunded (the refund completes at
    once and the admin returns the money outside Xenibase). Money in a wallet
    is refused; correct a wallet-paid invoice with a credit note.
  - Database: migration 00052 drops `payment_methods` and
    `billing_accounts.auto_topup`; its down migration recreates them empty.
    Old payments and payment intents, and their `channel` constraints, stay
    as history.
  - CLI: `xenibase billing pay <invoice>` now debits the wallet for that
    invoice (no checkout link; the `--wallet` flag is gone). New
    `xenibase billing wallet` prints the balance, the amount owed and the debit
    consent. `xenibase billing transfer` shows the wallet's bank account.
  - `make test-payments-sandbox` now runs a small check of the iswallet client
    (needs `XENIBASE_TEST_SANDBOX=1` and `XENIBASE_ISWALLET_*`).
  - Operator note: the default DPA now names "Our wallet provider" as the
    payment sub-processor instead of Flutterwave and iSpend. An install
    already running keeps the DPA it published; if you publish the new
    wording, tell customers 30 days ahead, as the DPA's sub-processor notice
    requires, that Flutterwave and iSpend are replaced by the wallet
    provider (docs/legal.md).

### Deploying
- `deploy/compose/upgrade.sh <tag>`: an upgrade with a verified metadata
  backup, health and version checks, and an automatic rollback if the new
  version doesn't become healthy (`--dry-run` to only check). A **Deploy**
  GitHub Actions workflow runs it over SSH behind an approval, refusing a tag
  whose CI isn't green; the deploy key is limited to `upgrade`, `status` and
  `last` by `deploy-ssh.sh`. See docs/deploying.md.
- Fixed: the compose bundle built `xenibase-server` and `xenibase-agent` with no
  version, so a bundle install reported `dev`: `xenibase-server -version`
  didn't show the release, the Nodes page showed `dev`, and the rule that an
  agent must be at least as new as the server never applied to the bundled
  agent. `install.sh` now passes the version (`git describe`) to both.

### Found rehearsing the V2 to V4 upgrade
- Fixed: the Free tier would have paused the platform admin's own projects.
  The billing migration gives every organisation a Free billing account,
  including the one on the **Unlimited** quota plan, and the sweep only
  looked at the billing plan. Organisations on the Unlimited plan are now
  never paused or archived, and a project of theirs that is already asleep is
  woken by the next sweep.
- Fixed: a server now refuses to start on a metadata database that a newer
  release migrated (`the metadata database was migrated by a newer Xenibase
  than this one`). Before, an older release started on the newer schema
  without a word and could write wrong data. `v2.1.0` and earlier don't have
  the check, so rolling back from V4 means restoring the metadata backup
  first.
- Docs: the rollback sections of docs/upgrade.md and
  docs/upgrade-v2-to-v4.md said an old server "refuses to start" on a newer
  schema; they now give the restore steps that actually work.

### Integrations (Taskiem's asks)
- Webhooks have a `description` and string `metadata` for the tool that
  made them; every change event carries `project_id` and, for tables with
  one, `primary_key`; `rotate-secret` takes `overlap_seconds` (up to a
  day) during which deliveries are signed with both secrets (two `v1=`
  values: verifiers must accept any match). New migration 00050.
- `Idempotency-Key` on the data API's writes, batches and function calls:
  a repeat within 24 hours gets the first answer
  (`Idempotent-Replayed: true`), a different request with the same key
  `422 idempotency_key_reused`. New project schema version 6, applied by
  the reconciler on upgrade.
- Management API calls that need a paused or archived Free project's
  database answer `503 project_resuming` / `project_restoring` with
  `Retry-After` and wake it (they answered `409 conflict`). Every `429`
  carries `Retry-After`.
- The OpenAPI file declares its security schemes (`bearerAuth`,
  `sessionCookie`).
- Docs: the error code catalogue with retryable codes (docs/errors.md),
  the deprecation policy, the webhook management contract, building an
  integration (docs/integrations), and signed sample deliveries.

### Upgrading from V2
- Fixed: the compose bundle didn't pass several settings the docs
  describe from `.env` to xenibase-server, so setting them there had no
  effect: the payment providers (`XENIBASE_FLW_*`, `XENIBASE_ISPEND_*`,
  `XENIBASE_PAY_*`), the Free tier's clocks (`XENIBASE_FREE_*`),
  `XENIBASE_MAINTENANCE_REQUIRE_ANNOUNCEMENT`, `XENIBASE_PG_VERSIONS`, the
  status page (`XENIBASE_STATUS_*`), the CDN purge, `XENIBASE_MASTER_KEY_PREVIOUS`,
  `XENIBASE_FLOATING_IP_ID` and `XENIBASE_OUTBOUND_BLOCK`.
- Docs: a runbook for going from V2 to V4.1 in one step
  (docs/upgrade-v2-to-v4.md), with the settings to decide first, a
  rehearsal on an isolated copy of production's metadata, and rollback;
  docs/upgrade.md covers V4.1's migrations and V3's 00020 and 00021.

### V4.1 (on feature/xenibase4)
- The DPA template lists the SMS and WhatsApp providers used for apps'
  sign-in codes (Termii, Africa's Talking, Meta) and Cloudflare's CDN as
  sub-processors. Existing installs: see docs/legal.md before publishing
  it as a new version.
- Docs: the Lagos launch checklist uses the region's own etcd cluster
  (V3.1); the status page's limits are up to date.
- Per-plan limits for backend services (V4.1-M2): plans set monthly data
  API requests and monthly active users (Personal: 500,000 and 10,000),
  past which requests get `429 plan_limit_reached` and new users `429
  mau_limit_reached` until the month ends (sign-in keeps working), and
  ceilings on a project's statement timeout, rate limits and daily SMS
  codes. Owners are emailed at 80% and 100%. The API page and `xenibase
  services status` show what is in effect. On upgrading installs the
  limits start with the first full month. New migration 00044.
- Fixed: the data API couldn't call functions in a schema with no tables.
- Billing add-ons (V4.1-M3): 14- and 30-day point-in-time recovery for
  dedicated projects and extended (30 daily, 12 weekly) or long (30
  daily, 52 weekly) backup retention, on Pro and Team, billed by the hour
  (Backups page, `xenibase pitr window`, `xenibase backup retention`); a price
  book can set a per-region premium on dedicated, HA and read replica
  lines. New migration 00045. Price books published before this have no
  add-on prices until a new one is published.
- Fixed: a price book saved through the API dropped its message margin.
- Resizing dedicated projects (V4.1-M4): a new size or a bigger disk from
  Project Settings → Size and disk, `xenibase instance resize|disk` or
  `PATCH /projects/{id}/instance`, with a cost estimate and a dry run. The
  instance restarts in a few seconds under the poolers' pause, or with HA
  switches over to a resized standby; a size its node can't hold moves it
  to one that can. Dedicated placement now checks a node has room.
- Dedicated hosts on demand: with no room in the region and a provider
  that creates servers, a dedicated create provisions a host within the
  infrastructure budget and waits for it; over the budget it is refused
  with `409 capacity_pending_approval` while the proposal waits.
- Postgres version lifecycle (V4.1-M5): Admin → Platform → Postgres
  versions sets each major to preview, supported, deprecated (with a
  retirement date at least 180 days out) or retired. Deprecation emails
  the owners and admins of affected organisations, with reminders at 90,
  30 and 7 days, and puts a banner on their projects; retired majors take
  no new projects, while existing ones keep running. Preview majors can be
  chosen on the create form. The terms template has a Postgres versions
  section. New migration 00046.
- The major upgrade preflight now checks dedicated projects too, restoring
  the schema into a temporary instance of the new major, and warns about
  features the new major removed.
- Status page (V4.1-M6): paying organisations' owners and billing
  contacts are subscribed to the incidents on the components and regions
  their projects use, synced hourly (a per-contact *Status page emails*
  toggle; an unsubscribe is kept). New **billing** and per-region
  **backend services** components; xenibase-edge now reports at least every
  30 seconds. Upgrade xenibase-status with xenibase-server and add the new
  components to status.toml (see status.example.toml). New migration
  00047.
- Proposed maintenance (V4.1-M7): when an HA project's minor upgrade waits
  for an announced window, Xenibase drafts the announcement for the first
  window at least 96 hours away; confirm it (it shows the exact email,
  and how many it reaches) or discard it under Admin → Incidents →
  Scheduled maintenance. The schedule form previews its email too. New
  migration 00048.
- Region page: a region's pooler pair and failure domains, its etcd
  cluster, and its HA projects still on another region's etcd, with
  **Move all**, which moves them one at a time.
- With automatic rebalancing on, rebalance moves run only inside the
  maintenance window.
- Banners: every member of an organisation sees an overdue, restricted or
  suspended billing state or a declined payment (owners and billing
  members with the pay link, no amounts), owners and billing members see
  the budget reaching 80% and 100%, and everyone sees open incidents
  affecting the organisation's projects.
- API page (V4.1-M8): a **Quick start** with the project's URL and
  publishable key in TypeScript, Dart and Go; **API docs** for each
  exposed table, view and function (columns, row-level security, policies,
  who may do what, and examples in curl, TypeScript, Dart and Go, with
  **Try it** in the request explorer); and **Usage this month** against
  the plan, with the project's share of the month's charges for owners and
  billing members. New `GET /projects/{id}/services/catalog` and
  `/services/usage`.
- CLI: `xenibase policies list` and `xenibase policies lint` (exit 1 on a
  danger finding, for CI); `xenibase logs api` with `--status`, `--path` and
  `--follow`.
- Branches of a project with backend services get their own API: a new
  URL, keys and signing key, the parent's settings without its auth
  secrets, and the users the copy brought, signed out. The create
  response, the credentials panel, the .env download and
  `xenibase branch create --env` give `XENIBASE_API_URL`,
  `XENIBASE_PUBLISHABLE_KEY` and `XENIBASE_SECRET_KEY`; `copy_files` (or
  `--copy-files`) copies the parent's stored files in the background.
- Edge caching of anonymous reads (V4.1-M9): list tables and stable
  functions with a TTL (Settings → API → **Cache anonymous reads**, or
  `cache_ttl_seconds`, at most 3,600 seconds) and publishable-key GETs
  without a user's token are served from each edge's cache (`X-Cache`,
  `Age`, `Cache-Control: public`). Writes through the API drop what they
  change at once; other changes show within the TTL. Cached answers are
  still metered. Upgrade xenibase-edge with xenibase-server;
  `XENIBASE_EDGE_CACHE_MB` sizes the cache (64 by default).
- Cost attribution for backend services (V4.1-M10): new cost categories
  **edge** (edge nodes, and a configurable share of shared nodes, split by
  each organisation's requests and realtime minutes), **files** and
  **messages** (the provider's charge for each platform-sent code), and a
  **Margin by service** table on Platform → Costs & margins. Nodes can
  have the role `edge`; edges report their CPU, and an hour above 70% in
  a region proposes an edge node, which runs xenibase-edge only
  (`XENIBASE_CLOUD_EDGE_IMAGE`). Upgrade xenibase-edge with xenibase-server. New
  migration 00049.
- Tests and hardening (V4.1-M11): image transforms run in separate
  `xenibase-edge render-worker` processes, so a bad image costs one request
  (`500 transform_failed`) rather than the edge
  (`XENIBASE_EDGE_RENDER_MEMORY_MB`, 512 by default). Fixed: a sign-in code
  used up by five wrong tries no longer lets a new one be sent at once;
  changing a password now signs out the user's other sessions. Project
  auth was reviewed against ASVS 4.0 level 2 (docs/security-review.md),
  and new tests run three sample apps' RLS policies through the data API,
  storage and realtime. Upgrade xenibase-edge with xenibase-server.
- Launch gates (V4.1-M12): `TestBackendLoad` can run against a real
  install (`XENIBASE_LOAD_TARGET`), with a six-server rig in
  `deploy/loadtest/` for the 1,000-project, 2,000 requests a second gate;
  docs/backend-runbook.md lists every GA gate with its dated status.
  Fixed: the compose install now passes `XENIBASE_API_DOMAIN`,
  `XENIBASE_EDGE_SECRET` and `XENIBASE_CLOUD_EDGE_IMAGE` from `.env` to
  xenibase-server; set the first two there to serve edges.

### V4 (on feature/xenibase4)
- Backend services' edge foundation (V4-M28): a project can turn on backend
  services (Project → Settings → API, `xenibase services enable`) and gets an
  API hostname, `https://<ref>.<domain>`, with a publishable key for apps
  and a secret key for servers. `xenibase-edge`, a new binary run in each
  region, serves them: it checks the key (and a signed-in user's ES256
  token) against that project only, applies the allowed origins and rate
  limits, and runs each request in one transaction through the pooler as
  the project's anon, user or service role. Requests are metered
  (`api_requests`, `api_egress_gb`) and logged for 7 days.
  `GET /data/v1/health` is the first endpoint; the data API, auth, storage
  and realtime follow. See docs/backend-services.md.
- New migration 00036 (backend services).
- Data API reads (V4-M29): `GET https://<ref>.<domain>/data/v1/<table>`
  with `select` (columns, JSON paths, related rows through foreign keys),
  `where`/`or` filters, ordering, cursor pages and counts; one row by key;
  `POST …/query` for nested filters; a per-project OpenAPI document. Tables
  are readable with the publishable key only with row-level security (or
  listed as public), so a forgotten policy fails closed. Schema changes are
  picked up within seconds. Exposed schemas and public tables are in
  Project → Settings → API. Backups, restores and promotions of projects
  with backend services keep their `xb_*` schemas and grants.
- Data API writes, functions and types (V4-M30): insert and upsert
  (`POST /data/v1/<table>`, `on_conflict`), update and delete with a
  required filter and `max_affected`, all-or-nothing batches
  (`POST /data/v1/batch`), and function calls (`/data/v1/rpc/<fn>`, GET for
  stable functions). Typed clients for TypeScript, Dart and Go
  (`xenibase gen types`, or a download on the API page), a security advisor,
  a request explorer that runs as anon, a user or the service role, and a
  row-level security policy helper in the Table Editor.
- Auth core (V4-M31): users in the project's own database (`xb_auth`),
  signing up and in by email and password, confirmation by link or code,
  magic links and email codes, password recovery and email change; ES256
  access tokens verified with the project's JWKS, refresh tokens that
  rotate on every use and end the session when reused, sign-out of one
  session, the others or all; lockout and per-address limits; an admin API
  with the secret key. Project → Authentication lists, invites, bans,
  signs out and deletes users, and sets the sign-in rules, email templates,
  the project's own SMTP server and signing-key rotation; `xenibase auth`.
  Monthly active users are recorded (`auth_mau`).
- New migration 00037 (auth).
- Auth: phone, OAuth, MFA, hooks (V4-M32): sign-in with SMS and WhatsApp
  codes (Termii and Xenibase's WhatsApp number by default, or the project's
  own Termii, Africa's Talking, Twilio or WhatsApp Cloud API account), phone
  and password sign-up, phone changes; SMS-pumping limits (allowed
  countries, 5 codes an hour per number, a daily cap with alerts) and
  per-message metering with spend; OAuth with Google, Apple, GitHub,
  Facebook and Microsoft (PKCE), linking by verified email and identity
  linking; anonymous users; TOTP and phone second factors with an MFA
  policy; custom-claims and before-sign-up Postgres hooks (as the new
  `<db>_auth_hook` role), after-sign-up/in and send-message webhooks;
  Turnstile captcha. Project → Authentication gains Phone, Providers, MFA
  and captcha, and Hooks; `xenibase auth config|set|hooks`. A Flutter sample
  is in docs/examples/flutter-auth.
- New migration 00038 (auth messages, hooks and alerts); project schema
  version 3.
- Security: backend services' request roles are now logins of their own
  and xenibase-edge connects as them directly, so database code that runs
  `RESET ROLE` (an RPC function, an auth hook, or SQL injection in dynamic
  SQL) can no longer reach the edge's login, the auth tables or the service
  role. New migration 00039.
- Storage (V4-M33): buckets (public or private, size limits, allowed
  types) and files in the region's object store, with access decided by
  row-level security on `xb_storage.objects` and helpers such as
  `xb_storage.folder(path, 1)`; uploads up to 50 MB through the edge and
  up to the plan's limit (5 GB on Pro and Team) by presigned multipart
  URLs, resumable for 24 hours; downloads with ranges, public URLs and
  signed URLs; listing, move, copy and delete; MIME sniffing; image
  resizing and conversion to WebP, AVIF, JPEG and PNG, cached in the store;
  file storage, download and transform quotas and metering
  (`storage_gb_hours`, `storage_egress_gb`, `image_transforms`); a nightly
  reconciler; a CDN purge when a bucket goes private (Cloudflare). Project →
  Storage and `xenibase storage buckets|ls|cp|rm|sign`.
- New migration 00040 (storage); project schema version 4.
- Realtime (V4-M34): one WebSocket per client
  (`/realtime/v1/websocket`, the protocol Supabase's realtime clients
  speak) with database changes on tables with realtime on, each subscriber
  getting only the rows its policies let it read (deletes only for rows it
  was sent); rolled-back changes never delivered; filters; broadcast and
  presence across edge processes; private channels decided by policies on
  `xb_realtime.channel_access`; broadcast history for chosen topics; an
  HTTP broadcast for servers; heartbeats, resync signals, connection and
  message limits, and metering (`realtime_messages`,
  `realtime_connection_minutes`). Project → Realtime and
  `xenibase realtime status|enable|disable|history`.
- New migration 00041 (realtime limits); project schema version 5.
- Read replicas (V4-M35): up to two per dedicated project, on other nodes
  (another region if wanted; data-residency projects stay in theirs).
  Each is a Patroni member that is never promoted and never synchronous,
  so it follows a new primary after a failover. The pooler's read-only
  route `<db>_ro` balances reads across the replicas within 10 seconds of
  the primary, and falls back to the primary, read-only, when none is.
  Data API GETs go to replicas with `Read-Replica: allowed`, or by default
  for publishable-key reads when the project turns that on. A replica can
  be detached into a standalone project. Replicas bill like dedicated
  instances of the primary's size (`replica_hours` and resource metrics).
  Project → Settings → Read replicas, `xenibase replicas list|create|delete|detach`.
  See docs/read-replicas.md.
- New migration 00042 (read replicas). HA standby billing no longer counts
  removed members.
- Supabase migration helper (V4-M36), run after importing a Supabase
  database into a project with backend services:
  - **Policies:** imported policies and column defaults are rewritten to
    the project's request roles and `xb_auth` helpers.
  - **Users:** users and identities are copied with their ids. Supabase's
    bcrypt password hashes keep working and become argon2id at each user's
    next sign-in. OAuth identities keep their provider ids.
  - **Files:** buckets and files are copied over Supabase's S3 protocol,
    and storage policies are recreated on `xb_storage.objects`.
  - **Reports:** each step lists what it couldn't carry over, and can run
    again.
  - Run it from Project → API → Migrate from Supabase,
    `xenibase migrate supabase`, or `POST /api/v1/projects/{id}/migrate/supabase`.
    See docs/migrate-from-supabase.md and the supabase-js mapping
    (docs/supabase-client-mapping.md).
- Password sign-in accepts bcrypt hashes and re-hashes them with argon2id
  on success (`password_rehashed` in the auth log).
- SDKs: `@xenibase/client` for TypeScript (sdk/js), Dart and Flutter
  (sdk/dart, `xenibase` on pub.dev), and Go (sdk/go). Each covers data, auth,
  storage and realtime, with:
  - typed rows from `xenibase gen types`;
  - token refresh before expiry, one refresh at a time;
  - consistent errors;
  - live queries that refetch on changes, resyncs and reconnects.

  `TestSDKs` runs each one against a real edge.
- A documentation site: `make docs-site` renders docs/ with navigation,
  search and a link check. It adds guides for Next.js, React Native and
  Flutter, and SDK references.
- Built with Go 1.26.9 (1.25 is out of support; html/template and net/http
  fixes are only in 1.26), and linted with golangci-lint 2.14. ES256 keys
  are encoded and parsed through `ecdsa.PublicKey.Bytes` and
  `ParseUncompressedPublicKey` instead of the deprecated coordinates.
- The Usage page lists file storage, downloads and image transforms (they
  were recorded but not shown).
- xenibase-server's metadata connection pool defaults to 16 connections
  (it was pgx's 4 on a small box) unless `XENIBASE_DATABASE_URL` sets
  `pool_max_conns`; the auth message and hook senders no longer hold a
  connection while they send.
- Backend services billing, hardening and GA readiness (V4-M37):
  - **Rating:** invoices charge each plan's backend-services usage above
    its allowance: data API requests and transfer, monthly active users,
    file storage (GB-hours) and downloads, image transforms, realtime
    connection-minutes and messages. SMS and WhatsApp codes are charged at
    the provider's cost plus the price book's margin (20% by default).
    Published price books without these lines charge nothing for them.
  - **Billing page:** every invoice and forecast line names its service,
    and **This month so far** breaks the month down by service, so far
    and projected.
  - **Spend caps** slow backend services instead of stopping them: a
    quarter of the data and storage rate limits, new image transforms
    paused, new realtime connections refused; sign-in, token refresh and
    open connections carry on. New migration 00043.
  - **SMS failover:** with Africa's Talking configured
    (`XENIBASE_AFRICASTALKING_*`), platform SMS codes go by Termii and, when
    it fails, by Africa's Talking; a failed provider is tried last for a
    minute.
  - **Security review of the edge** with fuzz tests of its isolation
    (hosts, keys, tokens), query SQL safety and signed URLs
    (docs/security-review.md), and the scope of the external penetration
    test (docs/pentest-scope.md).
  - **Load and failure tests:** `TestBackendLoad` (projects with backend
    services, a data API rate, image transform bursts; docs/load-test.md)
    and failure injection: an edge killed mid-upload, an SMS provider
    outage, a realtime process lost.
  - **Runbook** for backend services (docs/backend-runbook.md).

### V3.1 (on feature/xenibase3)
- Failure domains (V3.1-M1): each node can record what fails with it (a
  rack, host or power feed); servers Xenibase creates on Hetzner go into a
  per-region spread placement group. An HA project's standby, the etcd
  members and a region's pooler hosts are kept in different domains:
  enabling HA and setting up etcd refuse otherwise, a second pooler host
  in the same rack is warned about, and a `failure_domain` alert reports
  existing groups that share one. Platform → Nodes. See
  docs/failure-domains.md.
- New migration 00033 (failure domains).
- etcd per region (V3.1-M2): each region gets its own etcd cluster, so a
  region's HA failover depends only on that region. Platform → Nodes → etcd
  cluster for HA has a region picker and **Replace…** on each member: a
  dead or live member moves to another node in the region while the
  cluster keeps its quorum, and draining a node moves its member
  automatically. An HA project whose state is in another region's
  cluster gets **Move to the region's etcd** on its HA card (one restart,
  writes paused a few seconds). See docs/ha.md.
- New migration 00034 (etcd per region).
- Announced maintenance (V3.1-M3): Admin → Incidents → **Schedule
  maintenance** announces a window for a region or some projects. It
  shows on the status page as upcoming, is emailed to the owners and
  admins of the organisations it covers, and resolves by itself. HA
  projects' availability minutes inside a window announced at least 72
  hours ahead are excluded from the SLA, listed per announcement on the
  HA card. The weekly minor-upgrade sweep waits for an announced window
  before switching over an HA project
  (`XENIBASE_MAINTENANCE_REQUIRE_ANNOUNCEMENT`, on by default).
- New migration 00035 (announced maintenance).

### V3 (in progress, on feature/xenibase3)
- Standby edge pooler: two pooler hosts behind a floating IP with
  keepalived. xenibase-server pushes the PgBouncer configuration to both and
  moves the floating IP itself if keepalived doesn't. Admin → Nodes shows
  both hosts and recent pooler events. See docs/edge-poolers.md.
- `xenibase-status`, a status page to run on separate infrastructure. It
  probes Xenibase from outside and takes signed heartbeats for the rest. It
  opens and resolves incidents by itself, keeps 90 days of history, and
  emails subscribers. Admin → Incidents posts incidents to it. See
  docs/status-page.md.
- New migrations 00020 and 00021 (pooler hosts, incidents).
- Moves by logical replication: promotion, demotion, node moves (platform
  admins: Project Settings → Compute → Moves, `xenibase move`) and major
  upgrades copy the data while the project serves, and pause writes only
  for the switch (about 0.1 s in the tests, at 1 and 3 GB). They fall back
  to dump and restore when they must, and say why. Schema changes are
  refused during a move. See docs/moves.md.
- Postgres versions: `XENIBASE_PG_VERSIONS` (default 17 and 18), a version
  picker when creating a project or shared cluster, and major upgrades
  with a preflight that test-restores the schema on the new version
  (Project Settings → Compute → Postgres version, `xenibase upgrade`).
- Minor releases are applied automatically in a weekly maintenance window
  (Admin → Nodes; default Sunday 02:00–06:00 UTC), one instance at a time
  with the poolers holding clients.
- HA for dedicated projects: a standby on another node under Patroni,
  with a three-member etcd cluster. The pooler route follows the leader,
  so writes are back through the same URL about 20 seconds after the
  primary's node dies. Planned switchovers, optional synchronous
  replication, failover history, and the month's availability measured
  from xenibase-server and the status page (the SLA's two vantage points).
  Project Settings → Compute → High availability, `xenibase ha`, Admin →
  Nodes → etcd. See docs/ha.md.
- Billing core: price books (versioned prices, repricing at least 30
  days ahead, grandfathering, a preview of each org's invoice), Free, Pro
  and Team plans with prorated plan changes and annual terms, monthly
  invoices (usage in arrears, the plan fee in advance, VAT, expected WHT)
  numbered `XB-YYYY-NNNNNN` and downloadable as PDF, credit notes, a
  double-entry ledger the database keeps balanced and append-only, the
  month's forecast, budget alerts, a spend cap that pauses new billable
  resources, and cost estimates before promoting or enabling HA. A new
  `billing` org role for finance staff. Org → Billing, Admin → Billing,
  `xenibase billing`. Invoices aren't issued automatically until an admin
  turns it on. See docs/billing.md.
- Payments: cards through Flutterwave (saved and charged when an
  invoice is issued), bank transfers into each organisation's own virtual
  account (iSpend, falling back to Flutterwave), Pay with iSpend and
  wallet mandates, optional USDT top-ups, and manual payments with proof.
  Webhooks are verified with the provider before anything is posted, and
  re-queried hourly and nightly. Receipts, refunds from credit, prepaid
  balances with daily deduction, alerts and auto top-up, WHT matching and
  credit-note uploads, a dunning ladder (overdue, restricted, suspended,
  deletion only if enabled), and nightly reconciliation with each
  provider. Org → Billing, Admin → Billing → Payments / WHT / Events /
  Reconciliation, `xenibase billing pay|transfer|payments`. Admin →
  Organisations → an org → Billing sets its mode (postpaid or prepaid),
  payment terms and price book. Refunds can reopen the invoices a payment
  settled. See docs/payments.md.
- The Free tier: a Free project idle for 7 days (no client connections
  through the poolers) is paused after a day's warning, and one paused for
  90 days is archived to a verified backup. The next connection wakes it:
  the client gets a message saying it is resuming (or being restored),
  and a retry gets in. Resume from the dashboard, `xenibase resume`, or the
  API. Archived projects are deleted after a year, with 30 and 7 days'
  notice. Paid plans are never paused. See docs/free-tier.md.
- Open signup: Cloudflare Turnstile on the signup page and a cap on
  accounts per IP address a day. A Pricing page in the dashboard, and
  public prices at `GET /api/v1/pricing`.
- Support:
  - Tickets from the dashboard (Organisation → Support), email (an
    inbound webhook, threaded by reference and headers) and WhatsApp
    (Pro and Team, from registered numbers), all in one console
    (Platform → Support).
  - Each ticket shows the organisation's plan, billing standing,
    projects, recent operations and incidents beside it.
  - Response targets in Nigerian business hours. Replies go back by the
    same channel; staff can add internal notes.
  - A new `support` platform role sees the console and nothing else. See
    docs/support.md.
- Revenue dashboard (Platform → Revenue):
  - MRR and ARR, with new, expansion, contraction and churn.
  - Paying organisations, ARPA, and conversions from Free.
  - Metered revenue, invoiced and collected amounts, receivables by age,
    and outstanding WHT.
  - A CSV for the accountant.
- Legal documents:
  - An acceptable use policy accepted with the terms.
  - A versioned SLA and DPA, and per-organisation order forms, accepted
    by an owner (Organisation → Legal, or with a plan change) and listed
    with their acceptances for the platform admin. See docs/legal.md.
- New migration 00029 (tickets, support phones, legal documents and
  acceptances, MRR snapshots).
- Capacity automation:
  - Hetzner Cloud servers created by Xenibase, joining by themselves
    through cloud-init and a one-time token.
  - Proposals when a region's shared disk is projected past 70% within 14
    days, or no dedicated host fits the largest size. They are
    provisioned within a monthly budget, and wait for approval above it.
  - Drains with zero-downtime moves, weekly rebalancing, and deletion of
    servers that stay empty for a day.
  - Platform → Capacity. See docs/capacity.md.
- Cost attribution and margins:
  - Each day's node, storage, transfer, floating IP and overhead costs,
    divided among organisations.
  - Margin by plan and organisation, the cost of the Free tier, and unit
    costs for repricing.
  - An FX view with recorded naira rates and the erosion since costs were
    incurred, and a CSV for the accountant.
  - Platform → Costs & margins.
- New migration 00030 (node provider, region, cost and lifecycle;
  capacity proposals; drain and rebalance moves; exchange rates; daily
  cost allocations).
- Regions:
  - Projects choose a region at creation (New project → Region,
    `xenibase projects create --region`, `xenibase regions`). Each region
    has its own pooler hosts and hostname, backup target and copy target.
  - Moving a project to another region is a zero-downtime move; the old
    hostname keeps working for 30 days.
  - Data residency (owners, with step-up): backups only in the region, no
    cross-region copies, no moves out, branches stay. Exports stay
    available.
  - Backups on platform targets are copied to a second region, verified
    by checksum, and the weekly restore test alternates between primary
    and copy.
  - Platform → Regions. See docs/regions.md.
- New migration 00031 (regions, project region and residency, per-region
  pooler generations, backup copies).
- Query insights (Pro, Team and dedicated; Project → Query insights,
  `xenibase insights`):
  - Top queries over an hour to 30 days, each with its latency and calls
    over time and its EXPLAIN as a plan tree.
  - A slow-query log.
  - Index suggestions with their `CREATE INDEX CONCURRENTLY`, a hypopg
    estimate where it is enabled, and save as migration.
  - Unused and duplicate indexes, table bloat with reclaim space, and
    blocking chains.
  - See docs/query-insights.md.
- New migration 00032 (query statistics). The Postgres image includes
  hypopg.
- Hardening for the Lagos launch (M27):
  - A billing audit: the ledger check now ties every invoice, credit note
    and payment to its ledger entries and the receivable to what is owed
    (docs/billing-audit.md, with questions for the accountant).
  - Fixed: a credit note on a partly paid invoice made the receivable
    negative, and a fully credited invoice stayed open for dunning.
  - Fixed: a signed but forged provider event could redirect another
    organisation's transfer. Refunds, manual payments, credit notes,
    attributing events, publishing price books and changing an org's
    billing terms now ask admins to confirm with a password or code.
  - Payment provider outages: a charge that hits one is tried again when
    the provider is back, a card retry isn't used up by one, and neither
    counts as a decline or emails the customer.
  - Fixed: with pooler hosts in two regions, the split-brain alert fired
    for a MASTER in each. It is now per region.
  - The waker restarts if it stops; a `waker_down` alert fires while it is
    unreachable, and Free projects aren't paused or archived meanwhile.
  - HA: Patroni's failsafe mode is on, so losing etcd's quorum doesn't
    stop writes; existing clusters get it from xenibase-server. A
    switchover with synchronous replication waits for the standby to be
    synchronous instead of failing.
  - Chaos tests (provider outage, pooler split brain, waker failure, etcd
    member and quorum loss), a rating load test at 1,000 organisations,
    and the Lagos launch gate (docs/lagos-launch.md).
- Fixed: base backups of HA projects failed (WAL-G connected as
  `postgres`).
- Fixed: recreating a Postgres 17 instance lost its data (V3 only; V2 ran
  18), and recreating an agent-run shared cluster failed.
- New migrations 00022 and 00023 (moves, Postgres releases), 00026
  (billing), 00027 (payments), 00028 (the Free tier). Upgrade notes:
  docs/upgrade.md#upgrading-to-v3.

- Fixed: the first-run setup code printed by `install.sh` was missing its
  trailing `=`, so the wizard called it wrong. The installer now prints the
  whole code, new codes have no padding, and the server ignores spaces,
  `=` padding and letter case when comparing. (The code still changes every
  time the server restarts, unless `XENIBASE_SETUP_CODE` is set in `.env`.)
- `deploy/compose/preflight.sh <ui-host> <db-host>`: a read-only check to run
  on the server before `install.sh` (OS, resources, Docker, DNS, ports,
  outbound reach, optionally the backup bucket and mail server).
  See docs/install.md.
- docs/install.md: how to get Cloudflare R2 credentials for the backup
  storage step, what to do when the wizard says the setup code is wrong, and
  memory settings and swap for a 4 GB server.

## v2.1.0

UI fixes found by testing the redesign, a SQL filter bar for the Table
Editor, and a way to add and recover platform admins. No database
migrations: upgrade from v2.0.0 with `git checkout v2.1.0` and
`./install.sh` ([upgrades](docs/upgrade.md)).

### Platform admins
- A platform admin can make another account a platform admin, or an
  ordinary user again (Admin → Users → Make admin / Remove admin), with a
  fresh password and code. The account must be active, approved, verified
  and have two-factor set up; its sessions end and it is emailed; the last
  active admin can't be removed. Setup still makes exactly one admin, so
  add a second (docs/install.md, docs/admin-runbook.md).
- Recovery when no admin can sign in: `xenibase-server admin list | promote |
  demote | reset-2fa | reset-password <email>`, run on the server. Changes
  are audited as done on the server. See docs/operations.md.

### SQL filter bar
- The Table Editor has a filter bar above the grid: type a condition as
  you would after `WHERE` (`email = 'a@b.com' or phone like '081%'`) and
  press Enter. Suggestions (Ctrl+Space, or as you type) list the table's
  columns with their type and nullability, then operators and functions.
  Recent filters are remembered per table, errors show the database's own
  message at the character that caused it, and the grid keeps its last
  good view. It combines with the Filter popover, and the count and export
  follow it.
- Safety: the condition is checked (one expression; nothing that can end
  a `WHERE` clause, such as `;`, `UNION`, `ORDER BY`, `LIMIT`) and runs as
  the project's read-only role in a read-only transaction under the
  statement timeout, so it can read what the console can read and write
  nothing. The API takes it as the `where` parameter of the rows, count
  and export endpoints.

### UI fixes from QA
- Text fields show focus with a thin accent border and a soft glow, not the
  heavy 2px outline buttons and links get.
- Phones: the top bar's switchers no longer overlap (names and badges
  show from the `sm` breakpoint up), and the Table Editor and SQL Editor
  show their table or query list and the editor in turns, with a
  Tables/Queries button, instead of squeezing the grid. The grid's footer
  fits.
- Column default values: a bare word on a text column (`free`) now shows
  how to quote it (`'free'`) before the database refuses it.
- SQL Editor completion picks up tables and columns created by the script
  you just ran, without a reload. The shortcuts sheet names Ctrl+Space
  (⌘Space is Spotlight on macOS).
- The grid's row checkboxes are 14px (they were the browser's 20px, nearly
  as tall as the row) and follow the theme, with a tick and a dash for
  partial selection.
- A branch or project that fails no longer shows a "save the password"
  card, and the message says when cleanup was incomplete.
- Row save errors in a side panel show once, inline, rather than also as
  a toast over the Save button.
- The schema change preview wraps long statements; the Plans table
  names its units; the new project hint describes opaque names; the 404
  page for signed-in users no longer uses the sign-in layout.

## v2.0.0

Xenibase V2: users and organisations, quotas and usage, API tokens and the
CLI, visual table editing, your own backup storage, database branching,
demotion, webhooks and scheduled jobs, and a redesigned UI.

**Upgrading from v1.0.0:** read [docs/upgrade.md](docs/upgrade.md) first,
and upgrade agents before the server.

### A redesigned UI
- The whole UI follows Supabase Studio's layout: a top bar with
  organisation, project and branch switchers, an icon rail with section
  menus, and dark and light themes (dark by default).
- **Table Editor:** a spreadsheet grid with filters, multi-column sort,
  immediate cell edits (conflicts reported), rows and columns edited in
  side panels, CSV/JSON/SQL export, and every schema change shown as SQL
  before it runs. Columns can be created with UNIQUE, CHECK and foreign
  keys; tables can be duplicated and commented.
- **SQL Editor:** a code editor with schema-aware completion and
  formatting, saved queries (private or shared with the project, with
  favourites), history and templates.
- Project pages: Database (branches, backups, webhooks, jobs, extensions,
  migrations), Reports, Logs, and settings split into General, Database,
  Compute and tier, and Backup storage.
- Organisation, account and admin pages in the same style; projects shown
  as cards with their branches.
- Keyboard shortcuts (press `?`), loading skeletons, a navigation drawer
  on phones, and colours that meet WCAG AA in both themes.

### Fixes from QA
- Request bodies with unknown fields are refused (`400`) instead of
  ignored; a misspelled field could clear an organisation's outbound
  allow-list.
- `GET /me` with an API token returns the token's real `expires_at`.
- Approving or rejecting a dedicated request, and demoting, accept an
  empty body (every field is optional).
- A project-restricted API token can no longer list organisation members.
- Signing out forgets the organisation remembered in the browser.
- S3-compatible stores that are unreachable or stall now fail within
  seconds (connect, TLS and reply timeouts) instead of holding an
  operation, and its slot in the operations-in-flight quota, for 30 minutes.
- Starting a stopped dedicated instance refreshes its recorded published
  port (dev mode, where Docker picks a new one).
- Switching to opaque credentials: the UI and docs now say members'
  personal logins are renamed at once. Per-project plan defaults are
  512 MB (Personal) and 8 GB (Team); the spec now says so.
- Demoting a project whose instance is down returns `503` with a reason,
  not a bare `500`.
- Upgrade: shared projects created before V2 get `temp_file_limit` (a
  migration queues `apply_settings` for each); `install.sh` recreates the
  poolers so they read the new configuration; an agent on an older minor
  version than the server is refused work (upgrade agents first).

### Hardening (V2 M16)
- **Security:** scheduled SQL jobs no longer run on a superuser
  connection, and copying a tenant's data (branches, restores, imports,
  the restore test, promotion, demotion) no longer runs the tenant's
  functions as the superuser. NAT64 and 6to4 addresses can't reach
  internal or metadata addresses. Upgrade before inviting anyone else.
- Organisation owners can download any backup as a `pg_dump` file
  (Backups → Download, `xenibase backup download`).
- Background work survives being stopped half-way: storage locks, the
  reaper, webhook delivery, the scheduler (runs now end with a stopping
  server), a member removed mid-session, an org suspended mid-backup.
- Faster webhook delivery: kept-alive connections, one destination check
  per batch, batched outbound counters.
- A V2 load check (300 projects on two nodes, webhooks, jobs, branches),
  a user guide, a platform admin runbook, an incident process and a terms
  template.

### Webhooks and scheduled jobs (V2 M15)
- Database webhooks: inserts, updates and deletes of chosen tables POSTed
  to a URL, recorded in the same transaction (a rolled-back change never
  sends anything), in commit order per webhook, signed with HMAC-SHA256,
  retried with backoff for 24 hours, then kept as dead letters you can
  replay. Column filters for updates, static headers, test events, a
  7-day delivery log, auto-pause after 50 failures, and broken-trigger
  detection.
- Scheduled jobs: SQL as the project owner, or a signed HTTP call, on a
  cron schedule in your time zone, with timeouts, skip-or-queue overlap,
  history, run now, and an email after three failures in a row.
- Outbound safety: requests only to public addresses (resolved, checked,
  connected to the checked address, no redirects); the platform admin can
  allow-list internal hosts per organisation, turn its outbound traffic
  off, and see its requests by host. Per-organisation rate limits queue
  webhook deliveries rather than dropping them.
- `xenibase webhooks …` and `xenibase jobs …`; Project → Webhooks and Jobs.

### Demotion (V2 M14)
- Move a dedicated project back to the shared tier with its URL, app
  password and every member's personal login unchanged, after a write
  freeze while the data is copied and verified. A failure before the
  switch leaves it on its dedicated instance.
- A preflight checklist (also `xenibase demote --check`): size against the
  organisation's shared storage limits, extensions, custom roles, peak
  connections, database settings that reset, and a shared cluster with
  room, the organisation's own when it has one.
- Guardrails go back to the shared defaults; point-in-time recovery ends,
  with a logical backup at once, and the old base backups stay
  restorable for 7 days. The stopped dedicated instance is kept for 48
  hours, then destroyed, which releases it from the dedicated allowance.
- `xenibase demote` and Settings → Move back to shared.

### Database branching (V2 M13)
- Branches: throwaway copies of a project on the shared tier, from its
  latest backup or live, schema only or with data, that delete themselves
  after a TTL (7 days by default) with an email a day before.
- Reset a branch from its parent without changing its URL, password or
  members' logins; detach it to keep it as a standalone project.
- Organisation branch quotas (10 on Personal, 25 on Team), branch-hours
  and branch GB-hours usage, and "contains sensitive data" projects whose
  branches copy only the schema by default.
- `xenibase branch list|create|reset|extend|detach|delete`, with `--env`
  for `$GITHUB_ENV`, and an example GitHub Actions workflow that gives
  every pull request its own database.

### Backup storage targets (V2 M12)
- Platform storage targets (one is the default) and organisation targets:
  buckets an organisation brings itself, invisible to everyone else and
  not counted against its backup quota. Every target is live-tested
  (write, read, list, delete) before it's saved; credentials are never
  shown again.
- A project chooses where its new backups go; existing ones stay
  restorable where they are, or are copied over, verified by checksum.
  Dedicated projects move their WAL-G archive and take a fresh base
  backup at once.
- Per-project backup keys: backups become standard OpenPGP messages, and
  the downloaded key file (re-authentication, audited) restores them with
  gpg and pg_restore alone.
- Backup storage on platform targets counts toward the `backup_storage_mb`
  quota.
- Point-in-time recovery reads WAL with the source archive's own
  credentials and key.

### Visual table editing (V2 M11)
- The table browser filters (equals, contains, ranges, null, lists),
  sorts by any column, opens foreign-key rows in a side panel, and
  exports up to 100,000 rows as CSV or JSON.
- Row editing for tables with a primary key: staged inline edits, new
  rows and deletes saved in one transaction, with type-aware inputs.
  If someone changed a row since you loaded it, the save stops with a
  conflict showing their version instead of overwriting it.
- A schema editor for tables, columns, constraints, foreign keys,
  indexes, schemas and enums. Every change previews its SQL with risk
  notes (table rewrites, NOT NULL scans, volatile defaults), runs with a
  5-second lock timeout (indexes concurrently), is audited with its SQL,
  and exports as a plain SQL, goose or dbmate migration.

### API tokens and the CLI (V2 M10)
- API tokens for scripts and CI: one organisation each, read/write/admin
  scopes, an optional project restriction, and a required expiry (90
  days by default, at most a year). Shown once; revocable by their owner
  and by the organisation's owners and admins; disabled when the
  organisation is suspended and revoked when their user leaves it.
- The `xenibase` CLI for linux, macOS and Windows: device login in the
  browser, contexts for several servers and organisations,
  `XENIBASE_TOKEN` for CI, `--json` everywhere, and commands for
  organisations, projects, SQL, connecting, backups, promotion, members,
  tokens and operations. See [docs/cli.md](docs/cli.md).

### Tenancy hardening, quotas and usage (V2 M9)
- Opaque database and role names for new projects; existing projects are
  renamed behind an alias (same URLs) and can switch to opaque
  credentials with a grace period. `pg_stat_activity` no longer shows
  other tenants.
- Quota plans with per-org overrides, checked when creating projects,
  backups, restores, console queries and connections.
- Storage enforcement on the shared tier: warning at 90%, read-only at
  100%, no app logins at 120%, with the console still working and
  Reclaim space. Long statements (10 min) and idle transactions (5 min)
  are ended; `temp_file_limit` is 2 GB.
- Per-org shared clusters, dedicated allowances and dedicated requests.
- Org suspension, break-glass sessions, and an admin console for
  organisations, plans and requests.
- Hourly usage recording, a Usage & quotas page with CSV export, and
  organisation deletion with a 7-day grace period.
- The isolation check runs nightly and covers metadata leaks, quota
  bypass and suspended orgs.

### Users and organisations (V2 M8)
- Many users: sign-up (invite-only by default, approval, or open with
  email domains), email verification, password reset, recovery codes,
  and versioned terms. SMTP is now a setup step.
- Organisations with owner, admin, and member roles; invitations,
  ownership transfer, leaving, and project transfer between orgs.
- Project roles (admin, developer, read-only) with a personal database
  login per member; removing someone drops their login and ends their
  connections at once.
- Organisation, project, and platform audit logs; an org switcher and
  account pages.
- Upgrading: existing projects move into the platform admin's personal
  organisation unchanged. `/api/v1/audit` is now `/api/v1/admin/audit`.

## v1.0.0

The first release: self-hosted managed PostgreSQL 18 with a web UI, on one
VPS or several nodes.

**Install:** [docs/install.md](docs/install.md). **Run it:**
[docs/operations.md](docs/operations.md). **Upgrade:**
[docs/upgrade.md](docs/upgrade.md). **Recover:**
[docs/disaster-recovery.md](docs/disaster-recovery.md).

### Projects
- Shared-tier projects in seconds: a database and role on the shared
  cluster, reached through PgBouncer in session (`:5432`) and transaction
  (`:6543`) mode with TLS required, guardrails per project, password
  rotation, and deletion with a final backup.
- Dedicated projects: their own PostgreSQL 18 container on a node (sizes
  small, medium, large), with continuous WAL archiving and point-in-time
  recovery for 7 days.
- Promotion from shared to dedicated with the same URL and password and a
  short write freeze, verified row by row; the shared copy is kept
  read-only for 48 hours.
- Import from any PostgreSQL 15+ database, Supabase included.

### Backups
- Nightly logical backups (7 daily, 4 weekly), encrypted before upload to
  any S3-compatible bucket; on-demand backups; restore into a new project or
  in place with a safety backup; weekly automatic restore tests; nightly
  self-backups of the metadata database.

### Console, browser, metrics
- SQL console scoped to the project's role (timeout, cancel, 1,000-row cap,
  CSV export, read-only mode), read-only table browser, extension
  allow-list.
- Metrics for projects (size, connections, TPS, cache hit ratio, top
  queries) and nodes (CPU, memory, disk, I/O), 1 h / 24 h / 7 d charts, and
  a Prometheus endpoint.

### Operations and security
- Alerts by signed webhook and SMTP email: backup failed or overdue,
  restore test failed, node disk over 85%, node unreachable, project over
  its disk warning, pooler down, and a failed isolation check.
- The tenant-isolation checklist (spec §7.1) checked in CI and weekly
  against every live shared cluster; `pg_hba.conf` limited to the control
  plane and the poolers.
- One owner account with argon2id passwords and TOTP, server-side
  sessions, CSRF protection, re-authentication for destructive actions,
  rate limiting and lockout, an append-only audit log.
- Secrets encrypted with a master key, rotatable with
  `xenibase-server -rotate-master-key`; agents on mTLS with pinned
  certificates and a major-version check.
- Multi-node: add nodes from the UI, per-node roles, placement by load.

### Tested
- Unit, integration, isolation, failure-injection (agent killed mid-dump,
  pooler killed, disk full, S3 lost), promotion with live writers, a
  150-project load test ([results](docs/load-test.md)), a browser journey
  from a fresh install to every feature, and the install guide itself run
  on a clean machine.
