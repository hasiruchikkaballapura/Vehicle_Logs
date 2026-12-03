# Environmental Outreach Vehicle Log

Google Apps Script web app for logging Department Fleet, Supportive and Personal vehicle trips.
Trip data goes to the Google Sheet **Environmental Outreach Vehicle Log**; photos, documents and fuel bills
go to a Drive folder **Vehicle Log Uploads** (created automatically). Only code lives here, never data or IDs
other than the Apps Script project's Script ID.

```
src/Code.gs          backend (sheet tabs, Drive uploads, PIN checks, fuel rules)
src/Index.html       web app page
src/appsscript.json  manifest (Asia/Kolkata, web app settings)
src/.clasp.json      Script ID of the Apps Script project
.github/workflows/deploy.yml   sends src/ to Apps Script and launches a New version
```

## How changes go live
The owner asks for a change, Claude explains it and waits for "yes", then commits to `src/` on `main`.
GitHub sends the code to Apps Script and launches it as a New version of the same deployment,
so the /exec link and printed QR codes never change.

Never edit the code in the Apps Script editor: the next update from GitHub would overwrite it.
Never use **New deployment**: it creates a new /exec link and the QR codes stop working.
Rollback: Apps Script, Deploy, Manage deployments, Edit, choose the previous version, Deploy.

## One-time setup
1. `src/.clasp.json`: Script ID of the Apps Script project (Project Settings, IDs).
2. If the project is standalone (not opened from the Sheet's Extensions menu), add Script Property
   `SHEET_ID` = the Sheet's ID. A project bound to the Sheet needs nothing.
3. Repository secrets (Settings, Secrets and variables, Actions):
   - `CLASPRC_JSON`: contents of `.clasprc.json` from a fresh `clasp login` (clasp 2.4.2, department account);
     delete the file from the laptop afterwards (`clasp logout`).
   - `DEPLOYMENT_ID`: the existing web app deployment ID (Deploy, Manage deployments, starts with AKfycb).
4. Actions, **Vehicle Log - deploy to Apps Script**, Run workflow with "Only compare" ticked: check the result.
   Then run it again unticked to go live.
5. In the Apps Script editor run `setup` once (creates the Sheet tabs).

## Sheet tabs (created automatically)
`Settings`, `Dept_Vehicles`, `Supportive_Vehicles`, `Personal_Vehicles`, `Dept_Log`, `Supportive_Log`, `Personal_Log`.
Existing tabs are kept; missing columns are added at the end. `Settings`: `ADMIN_PIN` (default 2026),
`ALLOW_CNG_CASH` (TRUE/FALSE), `UPLOAD_FOLDER_ID`.

## Links
- QR link for a department vehicle: `<exec link>?mode=dept&vid=<VEHICLE_ID>`
- Other deep links: `?mode=supportive`, `?mode=personal`
