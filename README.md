# Environmental Outreach Vehicle Log

Google Apps Script web app for logging trips. Home screen: Outreach Vehicles (Department Fleet and Personal
Vehicles for staff / supportive), Guest / Volunteer Vehicles (Add My Vehicle or Quick Trip Log), and a Department
Vehicles directory with an in-app document viewer. No PINs inside the app; each phone enters the access code once.
Trip data goes to the Google Sheet **Environmental Outreach Vehicle Log**; photos, documents and fuel bills
go to a Drive folder **Vehicle Log Uploads** (created automatically). Only code lives here, never data or IDs
other than the Apps Script project's Script ID.

```
index.html           the form page, served by GitHub Pages: https://hasiruchikkaballapura.github.io/Vehicle_Logs/
src/Code.gs          Apps Script backend (data only): sheet tabs, Drive uploads, documents, fuel rules
src/appsscript.json  manifest (Asia/Kolkata, web app open to anyone with the link)
src/.clasp.json      Script ID of the Apps Script project
.github/workflows/deploy.yml   sends src/ to Apps Script and launches a New version
```

The page calls the backend's /exec link (SCRIPT_URL in index.html). Changes to index.html go live through
GitHub Pages; changes to src/ go live through the workflow.

## How changes go live
The owner asks for a change, Claude explains it and waits for "yes", then commits to `src/` on `main`.
GitHub sends the code to Apps Script and launches it as a New version of the same deployment,
so the /exec link and printed QR codes never change.

Never edit the code in the Apps Script editor: the next update from GitHub would overwrite it.
Never use **New deployment**: it creates a new /exec link and the QR codes stop working.
Rollback: Apps Script, Deploy, Manage deployments, Edit, choose the previous version, Deploy.

## One-time setup
1. `src/.clasp.json`: Script ID of the Apps Script project (Project Settings, IDs).
2. Script Properties (Apps Script, Project Settings, Script Properties). Values never go in the code:
   - `SHEET_ID`: the Sheet's ID.
   - `ACCESS_CODE`: the code people type once per phone to open the app.
   - `TOKEN_SALT`: long random text (30+ characters) used to sign the token saved on each phone.
   - `VEHICLE_PHOTO_FOLDER_ID`, `VEHICLE_DOCS_FOLDER_ID`, `FUEL_BILL_FOLDER_ID`, `ODOMETER_PHOTO_FOLDER_ID`:
     Drive folders chosen by the owner for vehicle photos, vehicle documents, fuel bills and the starting/ending KM
     photos of personal vehicle trips (the same ID may be used for more than one).
     The code never creates folders; if one is missing, that upload stops with a message and nothing is saved.
   Changing `ACCESS_CODE` (or `TOKEN_SALT`) makes every phone ask for the code again.
3. Repository secrets (Settings, Secrets and variables, Actions):
   - `CLASPRC_JSON`: contents of `.clasprc.json` from a fresh `clasp login` (clasp 2.4.2, department account);
     delete the file from the laptop afterwards (`clasp logout`).
   - `DEPLOYMENT_ID`: the existing web app deployment ID (Deploy, Manage deployments, starts with AKfycb).
4. Actions, **Vehicle Log - deploy to Apps Script**, Run workflow with "Only compare" ticked: check the result.
   Then run it again unticked to go live.
5. In the Apps Script editor run `setup` once (creates the Sheet tabs and checks the three folders).
6. GitHub Pages: Settings, Pages, Deploy from a branch, main, / (root).

## Access
The web app is open to anyone with the link (no Google sign-in), so the page asks for `ACCESS_CODE` once per phone.
The phone keeps a signed token; every request is checked against it on the server. 5 wrong codes lock that phone
for 10 minutes (30 from all phones lock everyone for 10 minutes).

## Sheet tabs (created automatically)
`Settings`, `Dept_Vehicles`, `Staff_Vehicles` (Personal Vehicles), `Guest_Vehicles` (Guest / Volunteer), `Dept_Log`,
`Staff_Log`, `Guest_Log`, `Indent_Requests`, `Vehicle_Documents` (one row per document: type, Expiry_Date, file),
`Doc_Access_Log` (who opened which vehicle's documents), `Odometer_Updates`.
Existing tabs are kept; missing columns are added at the end. Old tab names (Supportive_*, Personal_*) are renamed
automatically. `Settings` holds `ALLOW_CNG_CASH` and `Coordinator_WhatsApp`. Guest_Log has `Trip_Type`
(Saved vehicle / One-time visit). The QR code view in the app asks for the vehicle number's last 4 digits.

## Links
- Form: https://hasiruchikkaballapura.github.io/Vehicle_Logs/
- QR link for a department vehicle: `https://hasiruchikkaballapura.github.io/Vehicle_Logs/?mode=dept&vid=<VEHICLE_ID>`
- Other deep links: `?mode=supportive`, `?mode=personal`
