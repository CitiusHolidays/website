# Google Drive for Passport Name Scan: setup runbook

Passport Name Scan ([ADR 0021](adr/0021-passport-name-scan-from-google-drive.md)) reads traveller
names, and the other passport fields
([ADR 0022](adr/0022-passport-details-from-the-scan-and-a-staff-check.md)), from a Job Card's Google
Drive folder through one Google account kept for the CRM. This
runbook sets that up once per Convex deployment. Each step changes a different system; name the
exact deployment before any step that targets one, and get the owner's explicit approval before
touching Production.

## 1. The CRM Google account

Use an account made for the CRM, not a person's own account, for example
`crm-drive@citiusholidays.com`. Everything shared with it can be read by the scan, so share only
passport folders with it. A Google Workspace user is best (see step 3).

## 2. Google Cloud project and Drive API

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (for example
   "Citius CRM Drive"), signed in as a Workspace admin or the CRM account.
2. APIs & Services, Library: enable **Google Drive API**.

## 3. OAuth consent screen (Google Auth Platform)

1. Branding: app name "Citius CRM", support email, and the Citius home page.
2. Audience, user type:
   - **Internal** when the CRM account is a user of the Citius Google Workspace. Internal apps need
     no Google verification and their refresh tokens do not expire on a timer. Prefer this.
   - **External** otherwise. While the app is in **Testing**, Google expires the refresh token
     after **7 days** (only name, email and profile scopes are exempt), so the connection would
     need an Admin to reconnect every week. Add the CRM account as a test user to try it, then
     **Publish** the app (In production) for a connection that lasts. `drive.readonly` is a
     restricted scope: a published External app shows an "unverified app" screen to the CRM
     account until Google verifies it, which is acceptable for this one account.
3. Data access, add exactly these scopes:
   - `https://www.googleapis.com/auth/drive.readonly`: read files in folders shared with the
     account.
   - `https://www.googleapis.com/auth/drive.file`: make, export and delete the CRM's own
     temporary OCR copies, and make, rename and delete each Job Card's own folder and the files the
     CRM puts there.

## 4. OAuth client and redirect URI

1. Clients, Create client, type **Web application**, name "Citius CRM Convex".
2. Authorized redirect URIs: the Convex deployment's **site** URL plus the callback path, one entry
   per deployment that will connect:

   ```text
   https://<deployment-name>.convex.site/google-drive/oauth/callback
   ```

   For local development against a Development deployment, use that deployment's `.convex.site`
   URL; Google must reach the callback, so `localhost` is not used here.
3. Copy the client ID and client secret. Treat the secret like any other server secret.

## 5. Convex environment (target-bound)

On the named deployment only, with approval for Production:

```sh
bunx convex env set GOOGLE_DRIVE_CLIENT_ID '<client id>'
bunx convex env set GOOGLE_DRIVE_CLIENT_SECRET '<client secret>'
```

The deployment must already have `ENCRYPTION_KEY` (the refresh token is encrypted with it) and an
auth origin (`BETTER_AUTH_URL`, `SITE_URL` or `NEXT_PUBLIC_APP_URL`), which decides where Google's
callback sends the Admin back to. `CONVEX_SITE_URL` is provided by Convex. Never put these values
in Vercel or the browser; they are listed under `convexRuntime` in
`config/environment.manifest.json`. Without the client ID, the client secret, `ENCRYPTION_KEY` or
`CONVEX_SITE_URL` the portal shows "Google Drive is not set up for this CRM yet", offers no Connect button, and
refuses to start a scan.

Deploy the backend that contains ADR 0021 to that deployment through the normal release path in
`RELEASE.md`. The schema changes are additive.

## 5a. Initialise the two new scheduled jobs (target-bound)

The release adds two scheduled jobs: `purge_passport_name_scans` (the retention purge, 90 days after the trip) and
`maintain_google_drive` (retrying unconfirmed revokes and deleting recorded temporary OCR Docs).
On a target whose control plane is already active, a control added after activation has no stored
state and resolves **Paused**. Neither job runs until it is initialised. After the deploy, run the
catalog migration on the same named deployment, with the expected target identity, environment
and source revision (see [Operational controls](OPERATIONAL_CONTROLS.md)):

```sh
bunx convex run crm/settings:inspectOperationalControlCatalog '{"at":<Date.now()>}'
```

lists every switch without a row, with `onNow` and `onAfter`. Then name exactly those in `addKeys`:

```sh
bunx convex run crm/settings:migrateOperationalControlCatalog '{"addKeys":["<key>"],"keepDisabled":["jobs.run_workflow_nudges"],"commandId":"<new id>","expectedTargetDeployment":"<target id>","expectedTargetEnvironment":"<environment>","expectedTargetRevision":"<source revision>","reason":"Initialise Passport Name Scan jobs"}'
```

It sets the named keys to Normal Behavior, which runs both jobs. It changes nothing when another switch has
no row, or when one in `keepDisabled` is not switched off by one plain row; leave that list empty where the
daily nudges are meant to run. An Admin can instead set them
in **Settings, Live Feature Controls** ("Passport Name Scan retention" and "Google Drive
cleanup"). Until one of these happens, scans of trips that ended more than 90 days ago are kept and leftover temporary
Docs are not cleaned up.

## 6. An Admin connects the account

1. Sign in to the portal as an exact Admin, open **Settings, Integrations**.
2. Press **Connect Google Drive**, sign in as the CRM account, and allow both Drive permissions.
   Untick nothing: a grant missing a scope is refused and revoked.
3. Google returns to Settings with "Google Drive is connected." and the account email.

The request is valid for ten minutes and works once, and only for the Admin who started it while
they are still an active exact Admin. One sign-in runs at a time. If the connection changed while
they were at Google (someone else connected or disconnected), the new sign-in is refused, Google's
new grant is queued for revoking, and Settings says the connection changed.

To change accounts, **Disconnect** first, wait until nothing is pending, then connect the other
account. Connecting is refused while the CRM is connected, while Google has not confirmed a revoke,
and while another sign-in is finishing.

**Disconnect** forgets the account at once and asks Google to revoke the grant. Until Google
confirms, the connection shows **Disconnecting**, scans and connecting are refused, the token stays
encrypted on the revoke queue for retrying, and the `maintain_google_drive` job retries with
growing gaps (15 minutes up to a day, 20 tries). **Retry removing access** in Settings tries again
at once. A grant whose automatic tries ran out is listed with its account: remove "Citius CRM" at
myaccount.google.com/permissions, signed in as that account, then press Retry removing access.

Google takes the permission back from every server that uses this account and client. So only the live
server asks for it. On any other, **Disconnect** forgets that server's own token and says "This server has
let go of Google Drive. Other servers keep their access." For the same reason, never remove "Citius CRM" at
Google for the sake of a test server.

## 7. Staff use it

Staff share and link nothing. They drop the passports on the trip in **Operations**, or put files into the
trip's own folder, and the CRM reads them: see section 8 and [Trip passports](TRIP_PASSPORTS.md). The window
that read a shared folder by hand is gone; scans made with it stay until their own deletion day.

## 8. Trip passports (target-bound)

[ADR 0023](adr/0023-a-trips-passports-by-themselves.md) uses the same connection and scopes. On the
named deployment, with approval for Production:

1. Deploy, then run the catalog migration of step 5a again, with `files.trip_passports` and
   `operations.automatic_rooms` in `addKeys`. Both are added off.
2. In **Settings, Live Feature Controls**, check that **Google Drive cleanup** is on: it finds files
   put into a folder and deletes in Drive. Switch on **Passport scan retention** for the 90
   days; it is off until then, and it deletes the scans of every trip that ended longer ago.
3. Switch on **Trip passports**; it is refused while one of those two is off. New Job Cards get their folder from now on.
4. Job Cards from before get one from the backfill, for trips that have not ended. Count first:

   ```sh
   bunx convex run crm/tripPassportFolders:backfill '{"dryRun":true,"secret":"<MIGRATION_SECRET>"}'
   ```

   Then the same with `"dryRun":false`. It works in small steps, and running it again makes nothing
   twice.
5. Try one trip with made-up passports first: one dropped in the CRM, one put into the folder by
   another Google account, and then delete that Job Card. The folder has to go, except when it holds
   the other account's file. Settings then lists it.

Whoever puts files into a trip's folder needs Editor access to it in Drive. Nobody pastes a link.

## Troubleshooting

| Message | Cause | Fix |
| --- | --- | --- |
| Not set up for this CRM yet | Client ID, client secret, `ENCRYPTION_KEY` or `CONVEX_SITE_URL` missing on this deployment. Queued revokes wait, without using up their retries, until it is set | Step 5 |
| No CRM Google account is connected | Nobody has connected yet, or it was disconnected | Step 6 |
| Needs reconnecting | Google refused the saved token (`invalid_grant`): password change, revoked access, or the 7-day Testing expiry | Step 6 again; publish or make the app Internal (step 3) |
| Being disconnected | A disconnect or refused sign-in is waiting for Google to confirm the revoke | Retry removing access in Settings; it also retries on its own |
| This server cannot tell whether it is the live one | `OPERATIONAL_CONTROL_TARGET_ID`, `OPERATIONAL_CONTROL_SOURCE_REVISION` or `VERCEL_ENV` is missing, so it did not ask Google to remove the access. Nothing was changed | Set them ([Live controls](OPERATIONAL_CONTROLS.md)), then press again |
| The listing was incomplete | A page of the folder listing was cut short or unreadable | Scan again |
| Access changed | The person who started the scan lost passport authority, or the Job Card was deleted, before the folder was listed | Start it again with the right access |
| Cannot see that folder | Folder not shared with the CRM account, or a wrong link | Share it, then scan again |
| Already linked to another Job Card | The folder holds another trip's passports | Use this Job Card's own folder |
| Too large for Drive to read | Over 10 MB, refused before download, or Drive's OCR refused it | Upload a smaller scan |
| Not a JPEG, PNG, GIF or PDF | Another file type in the folder | Convert it, or ignore the row |
| More than 300 files | Folder holds more than one scan records; the rest are counted, not read | Split the folder |
| Restart scan | The background work stopped for five minutes | Press Restart scan |
| Reading this file stopped the scan, so it was skipped | The file was being read when the scan stalled; after a restart it is skipped so it cannot stop the scan again | Replace the file in Drive (a new version is read), then scan again |

Every temporary OCR Doc is recorded (its Drive id, the account and connection generation that
created it) before it is exported. A Doc whose creation answer was lost is found by a private mark
and recorded within about 45 minutes, or at once when the account is disconnected. When Drive will not delete one, the record stays and the portal
shows "Temporary copy cleanup pending" apart from the names read. The `maintain_google_drive` job
(every 15 minutes) deletes recorded Docs older than 30 minutes with the account that created them,
and clears a record only once Google confirms the delete (or says the Doc is gone). A Doc left in
an account that is no longer connected stays recorded, and Settings shows "N temporary copies left
in <account> — delete them in Drive": sign in as that account and delete the Docs named
`citius-passport-name-scan-temp`, then press "I've deleted these in Drive" and confirm to clear the
records. A Doc Drive refuses to delete is retried with a growing wait; after 20 tries Settings lists
it the same way for the connected account. Logs show only counts and failure codes.

## Evidence states

Local unit and Convex tests use a fake Drive (`test-helpers/fakeGoogleDrive.ts`) and prove the
flow, refusals and data minimisation. They do not prove Google's real behaviour: scope
acceptance of `files.copy`, OCR quality on real scans, and the size limit. Those need a connected
account on a named non-production deployment first, recorded separately, before Production.
