# Changing a server's domain

This runbook moves a running Xenibase to a new name and, if you want,
hands the old name to another Xenibase server. For example, the current
production server moves to `eu.example.com`, and `xenibase.example.com`
goes to a new server in another region. The two servers stay separate
systems, each with its own users, projects and data. Nothing is copied
between them.

Below, **OLD** is the name the server has now and **NEW** is the name it
moves to.

## Why this works without downtime

Connection strings use `sslmode=require` by default
(`XENIBASE_DB_SSLMODE`), which encrypts the connection but doesn't check
the certificate's hostname. While both names point at the same server, an
app connects with either one, so customers can switch at their own pace
until the cutover. The exception is a client using `sslmode=verify-full`:
it breaks as soon as the pooler's certificate names only NEW (step 5).

Xenibase has no passkeys, which would have been tied to the old domain, so
users just sign in again at the new address.

## Before you start

- Do it early. Every customer is one more set of connection strings to
  change.
- Rehearse on a spare machine with a throwaway domain first.
- Find every name the server uses. In the deploy folder:

  ```sh
  grep -E '^XENIBASE_(UI_DOMAIN|PUBLIC_URL|DB_HOST|API_DOMAIN)=' .env
  ```

  `XENIBASE_DB_HOST` defaults to the UI domain. Platform settings →
  **Database hostname** overrides it.
- The database may have its own name, such as `db.OLD`. It moves too:
  wherever a step below says OLD or NEW for the database, use `db.OLD` and
  `db.NEW`.

## Phase 1: move this server to NEW

OLD keeps working throughout: the dashboard redirects, and databases answer
on both names. Step 4 restarts the poolers, so open database connections
drop once and reconnect within a second or two; pick a quiet moment.

1. **DNS.**
   - Add an A record (and AAAA, if you use IPv6) for **NEW** pointing at
     this server.
   - If the database has its own name, add a record for its new name too.
   - Keep **OLD** (and the old database name) pointing here too, and lower
     the TTL to 300 seconds.
   - Wait for the old TTL to run out before the cutover.

   Check the new record with `dig +short NEW`.

2. **`.env`, in the deploy folder.**

   ```sh
   XENIBASE_UI_DOMAIN=NEW
   XENIBASE_PUBLIC_URL=https://NEW
   ```

   - `install.sh` writes `XENIBASE_PUBLIC_URL` once and never updates it.
     If you don't change it, links in emails and alerts keep pointing at
     OLD.
   - If `.env` sets `XENIBASE_DB_HOST`, change it to the new database name.
   - If `XENIBASE_API_DOMAIN` sits under OLD (backend services), see
     [The API domain](#the-api-domain) before changing it.

3. **Redirect the old address.** Create `caddy.d/old-domain.caddy`:

   ```
   OLD {
   	@page {
   		method GET HEAD
   		not path /api/* /healthz /readyz
   	}
   	redir @page https://NEW{uri} temporary
   	reverse_proxy xenibase-server:8080
   }
   ```

   Pages redirect; API calls to OLD (the CLI, API tokens, payment
   webhooks) are still answered there. A redirect would break them: clients
   turn a redirected POST into a GET and drop the token. Keep it
   `temporary`: browsers remember a permanent redirect, and would skip the
   server that gets OLD later.

   Caddy keeps a certificate for OLD while the redirect is there. That
   works because OLD's DNS still points here.

4. **Apply.**

   ```sh
   ./install.sh --no-build
   ```

5. **The database hostname.** In Platform settings → **Database
   hostname**, choose **Check** with NEW, then save it.
   - This setting overrides `XENIBASE_DB_HOST`.
   - Saving starts getting the poolers a certificate for NEW. **Pooler
     TLS** on the same page shows when it is ready.
   - From now on, a client using `sslmode=verify-full` must use NEW.

6. **Check.**
   - `https://NEW` opens the dashboard, and `https://OLD` redirects to it.
   - Sign-in, a password-reset email, and an invitation email all show NEW.
   - A project's connection string shows NEW, and it connects:

     ```sh
     psql "host=NEW port=5432 dbname=<db> user=<user> sslmode=require"
     ```

7. **Tell your customers.** Give them a date for the cutover. Before that
   date they need to:
   - change the database host in their connection strings (users and
     passwords stay the same);
   - use the new dashboard address, and run `xenibase login` again if
     they use the CLI;
   - if they use backend services: update their project API URLs, and
     any OAuth callback URLs registered with Google, GitHub and others.

8. **Outside Xenibase.** Update anything that names OLD:
   - payment-provider callback and redirect URLs;
   - the [status page](status-page.md) address;
   - email SPF and DKIM, if mail is sent from that domain (both servers can
     send if both are listed);
   - monitoring and uptime checks.

## Phase 2: cutover (only if OLD goes to another server)

9. **This server.** Remove the redirect, then restart Caddy so it stops
   serving OLD (`install.sh` doesn't restart it for a change in `caddy.d`):

   ```sh
   rm caddy.d/old-domain.caddy
   docker compose restart caddy
   ```

10. **DNS.** Point OLD's records, and the old database name's, at the other
    server. Wait until
    `dig +short OLD` returns the new address.

11. **The other server.** Install it with `XENIBASE_UI_DOMAIN=OLD`
    ([Install](install.md)). Its certificates can be issued only once
    OLD's DNS points there, so this step comes after step 10.

12. **Afterwards.** Raise OLD's TTL back up.

From the cutover, a client still using OLD for this server reaches the
other one. Its sign-in fails there, because that server has no such users.
No data is at risk, and no password is exposed: Postgres logins use SCRAM,
which never sends the password itself.

If OLD only needs to stop pointing here, skip steps 10 to 12 and remove
OLD's DNS records after step 9.

## The API domain

If backend services are on, projects are served at `<ref>.<api-domain>`,
and `XENIBASE_API_DOMAIN` is set in `.env`. Leave it alone when only the
dashboard and database names move. When it moves too, do it after Phase 1,
and keep the old project addresses working until the cutover:

1. **DNS for the new API domain:** the wildcard A record (`*.api`) and the
   `_acme-challenge.api` CNAME, as in
   [Enabling backend services](enabling-backend-services.md). With acme-dns,
   the same registration serves both domains.
2. **Social sign-in.** Projects that use it add
   `https://<ref>.<new-api-domain>/auth/v1/callback` at each provider first:
   Xenibase sends the new callback as soon as the domain changes.
3. **Keep the old domain.** Copy `caddy.d/api.caddy` to
   `caddy.d/old-api.caddy`. In the copy, put the old domain in place of
   `{$XENIBASE_API_DOMAIN}`, and pass requests on under the new name by
   adding this inside `reverse_proxy`:

   ```
   header_up Host {labels.3}.<new-api-domain>
   ```

   `{labels.N}` counts the old hostname's parts from the right, from 0: the
   project is `labels.3` in `<ref>.api.example.com`.
4. **Switch.** Check the new Caddy files first, without restarting anything:

   ```sh
   docker compose exec -T -e XENIBASE_API_DOMAIN=<new-api-domain> caddy \
     caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile
   ```

   Once it says `Valid configuration`, set `XENIBASE_API_DOMAIN` to the new
   domain in `.env` and apply it:

   ```sh
   docker compose up -d --no-build --wait
   ```

   This restarts Caddy, xenibase-server and xenibase-edge. It leaves the
   poolers alone, so database connections stay open; `install.sh` would
   restart them. Then check that a project answers on both domains:
   `https://<ref>.<domain>/data/v1/` says `key_required`.
5. **Customers** change their project API URLs, and any file URLs they have
   saved, before the cutover.
6. **At the cutover,** delete `caddy.d/old-api.caddy` with the redirect
   (step 9), and point the old wildcard record at the other server.
