# Google Drive for Passport Name Scan: setup runbook

Passport Name Scan ([ADR 0021](adr/0021-passport-name-scan-from-google-drive.md)) reads traveller
names from a Job Card's Google Drive folder through one Google account kept for the CRM. This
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
   - `https://www.googleapis.com/auth/drive.file`: create, export and delete the CRM's own
     temporary OCR copies.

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
`config/environment.manifest.json`. Without them the portal shows "Google Drive is not set up for
this CRM yet" and nothing else changes.

Deploy the backend that contains ADR 0021 to that deployment through the normal release path in
`RELEASE.md`. The schema changes are additive (four new tables).

## 6. An Admin connects the account

1. Sign in to the portal as an exact Admin, open **Settings, Integrations**.
2. Press **Connect Google Drive**, sign in as the CRM account, and allow both Drive permissions.
   Untick nothing: a grant missing a scope is refused and revoked.
3. Google returns to Settings with "Google Drive is connected." and the account email.

The request is valid for ten minutes and works once. "Connect a different account" replaces the
connection. **Disconnect** revokes the grant at Google and deletes the saved token; if Google does
not confirm the revoke, remove "Citius CRM" from the CRM account's Google security page.

## 7. Staff use it

1. Share the Job Card's passport folder with the CRM account (Viewer is enough).
2. In **Passport Documents**, press **Read names from Google Drive**, choose the Job Card, paste the
   folder link and press **Read names**.
3. Review each row: accept or change the suggested traveller, correct the name, or dismiss the row.
   Tick the rows to keep and press **Apply selected names**.

Only staff with `manage:visa` from an office role and office access to the Job Card see the button.
Tour Managers and external tour managers never do.

## Troubleshooting

| Message | Cause | Fix |
| --- | --- | --- |
| Not set up for this CRM yet | Client ID or secret missing on this deployment | Step 5 |
| No CRM Google account is connected | Nobody has connected yet, or it was disconnected | Step 6 |
| Needs reconnecting | Google refused the saved token (`invalid_grant`): password change, revoked access, or the 7-day Testing expiry | Step 6 again; publish or make the app Internal (step 3) |
| Cannot see that folder | Folder not shared with the CRM account, or a wrong link | Share it, then scan again |
| Too large for Drive to read | Drive's OCR refused the file size | Upload a smaller scan (2 MB or less works best) |
| Not a JPEG, PNG, GIF or PDF | Another file type in the folder | Convert it, or ignore the row |
| More than 300 files | Folder holds more than one scan can read | Split the folder |

The run records `cleanupFailures` when Drive would not delete a temporary OCR Doc after three
tries. Those Docs sit in the CRM account's own Drive (named `citius-passport-name-scan-temp`) and can be deleted by
hand. Logs show only counts and failure codes.

## Evidence states

Local unit and Convex tests use a fake Drive (`test-helpers/fakeGoogleDrive.ts`) and prove the
flow, refusals and data minimisation. They do not prove Google's real behaviour: scope
acceptance of `files.copy`, OCR quality on real scans, and the size limit. Those need a connected
account on a named non-production deployment first, recorded separately, before Production.
