# Invoicing

A German invoice editor for one private Google spreadsheet. The browser talks directly to Sheets and builds the A4 PDF. One Node.js container serves the app, fetches the fixed logo and exchanges Google authorization codes. It needs no database, persistent volume, service account or background sync.

## Deploy to invoicing.danielmoessner.de

The [deployment workflow](.github/workflows/deployment-stage.yml) follows the Finance and Goals setup. GitHub builds the Docker image. [Ansible](ansible/deploy.yml) pulls the exact tested image on the server and starts it with Docker Compose. The server keeps its Google configuration across deployments. The editor and `/config.json` are public over HTTPS. Google authorization controls access to the private spreadsheet.

### One-time server setup

Use the shared Debian server with Docker Compose, Nginx, Certbot and curl. DNS must point to the server and ports 80 and 443 must be reachable. The existing default Nginx site must serve `/.well-known/acme-challenge/` from `/var/www/certbot`, as configured by Goals. [Certbot webroot](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot) works without a Certbot Nginx plugin.

If the container is running, use the following command in your existing server checkout to finish HTTPS setup or remove the old site password. A successful Actions deployment also applies this change.

```sh
git pull --ff-only && sh deploy/https.sh
```

For a fresh installation, run the following with Docker and sudo access.

```sh
git clone https://github.com/danielmoessner/invoicing.danielmoessner.de.git /home/invoicing.danielmoessner.de
cd /home/invoicing.danielmoessner.de
./deploy.sh
```

The installer saves the four Google settings in a private, Git-ignored `.env` in the server directory named by `DEPLOY_REMOTE_DIR`. You can also prepare this file from [.env.example](.env.example). Existing installations must add `GOOGLE_CLIENT_SECRET` and register the [return address](#same-tab-sign-in) before updating. Keep the secret on the host. GitHub Actions uses only dummy settings for tests.

Register [the two sign-in addresses](#same-tab-sign-in) on the Google web client. Allow `https://invoicing.danielmoessner.de/*` and `https://docs.google.com/*` for the Google Picker browser key. For local development, also allow `http://localhost:5173/*` on this key.

The installer builds one local image and starts the app on `127.0.0.1:18084`. The [Nginx site](deploy/host-nginx.conf) keeps certificate renewal challenges accessible and redirects other HTTP requests to HTTPS. The installer upgrades the two previous stock site configurations in place. It leaves custom sites and any unused password file untouched.

### Deploy on push

In [Actions secrets](https://github.com/danielmoessner/invoicing.danielmoessner.de/settings/secrets/actions), configure these repository secrets.

| Secret | Value |
| --- | --- |
| `DEPLOY_HOST` | Server hostname or IP as used in the SSH host key entry |
| `DEPLOY_USER` | SSH account with Docker access and noninteractive sudo, or root |
| `DEPLOY_REMOTE_DIR` | Absolute server directory containing the existing `.env`, normally `/home/invoicing.danielmoessner.de` |
| `DEPLOY_SSH_PRIVATE_KEY` | Complete multiline private key for the deployment account, with its public key already authorized on the server |
| `DEPLOY_KNOWN_HOSTS` | Verified OpenSSH known_hosts entry for `DEPLOY_HOST`, including the host, key type and public host key |

For the default Ed25519 host key, run the following in a trusted server session, substituting the exact `DEPLOY_HOST` value. Save the output line as `DEPLOY_KNOWN_HOSTS`.

```sh
printf '%s ' 'YOUR_DEPLOY_HOST' && sudo cat /etc/ssh/ssh_host_ed25519_key.pub
```

Start the first deployment from [Deployment Stage → Run workflow](https://github.com/danielmoessner/invoicing.danielmoessner.de/actions/workflows/deployment-stage.yml) on `main`. Subsequent pushes to `main` run automatically. Include `[skip deploy]` in the head commit message for a build and smoke test only.

The workflow publishes a Linux amd64 image to GitHub Container Registry with `sha-<commit>` and `latest` tags. It tests that image by digest with dummy Google settings. The deployment checks for the server's `.env`. It uses a temporary registry login with a read-only job token, pulls the tested digest and starts the app with `compose.production.yaml`. Once the container is healthy, the same HTTPS installer checks that both `/` and `/config.json` return HTTP 200 without credentials. No registry password, Google credentials or spreadsheet data need to be added to GitHub.

For a manual update, use `git pull --ff-only && ./deploy.sh`. For another proxy, `./deploy.sh app` only starts the local container. Route your own authenticated HTTPS proxy to `http://127.0.0.1:18084`.

## Run locally

Use the same four settings in `.env` as on the server. Copy [.env.example](.env.example) if needed. Run `npm ci` once and use `npm run dev`. Open [localhost:5173](http://localhost:5173/) in your normal browser profile.

### Same-tab sign-in

1. In [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients), open the existing web client. Use these exact values under both **Authorized JavaScript origins** and **Authorized redirect URIs**. Save both lists. Omit the trailing slash.

   | Installation | Redirect URI |
   | --- | --- |
   | Local development | `http://localhost:5173` |
   | Production | `https://invoicing.danielmoessner.de` |

2. Enter the client ID, Picker key, project number and matching client secret in `.env`. The app generates the public `/config.json` response and keeps the secret on the server. Never put secrets in `public/`, a `VITE_` variable, Git, or chat. Save the file and reload the app. For Docker, recreate the container. A reverse proxy must preserve the public Host header.
3. Choose **Mit Google anmelden**. Google opens in the current tab and returns to the saved sheet or the connection form. Google Picker may still request a separate first-time file grant.

The [authorization code flow](https://developers.google.com/identity/protocols/oauth2/web-server) uses a one-time state and PKCE verifier tied to the tab. The server exchanges the code for short-lived access with only the `drive.file` scope. It never requests offline access or saves tokens. If Google reports a redirect mismatch, verify both lists on the web client identified by `GOOGLE_CLIENT_ID`. The app sends the addresses above exactly. The internal Docker port is never an OAuth callback.

### Run with Docker

Set the Google settings from [.env.example](.env.example) in a private local `.env` file before starting.

```sh
docker build -t invoicing:local .
docker run --rm --env-file .env -p 127.0.0.1:5173:8080 invoicing:local
```

Stop Vite before starting local Docker on the same port. Open [localhost:5173](http://localhost:5173). Without Google configuration the sign-in page shows setup instructions. The editor opens only after connecting a workbook.

## Connect your Google Sheet

1. **Prepare the workbook.** Create a private [Google Sheet](https://sheets.google.com) with the layout below or use an existing native spreadsheet. Check the last issued number, sender, payment details and customer rows before invoicing. Keep the file private and give your Google account edit access.
2. **Create a dedicated [Google Cloud project](https://console.cloud.google.com/projectcreate).** Enable [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com) and [Google Picker API](https://console.cloud.google.com/apis/library/picker.googleapis.com). Copy the numeric project number from the project dashboard.
3. **Configure [Google Auth Platform](https://console.cloud.google.com/auth/overview).** Set the app name and audience. For an external app in testing, add your account as a test user. Under Data Access use only `https://www.googleapis.com/auth/drive.file`. Create an OAuth client of type **Web application**, with the exact JavaScript origin you will open, either `http://localhost:5173` or `https://invoicing.danielmoessner.de`. Copy the client ID. Follow [same-tab sign-in](#same-tab-sign-in) to configure the return address.
4. **Create a [browser API key](https://console.cloud.google.com/apis/credentials)** in the same project. Under **Application restrictions → Websites**, add `https://docs.google.com/*` and your app origin with a trailing `/*`, `http://localhost:5173/*` for local development and `https://invoicing.danielmoessner.de/*` for production. [Google Picker runs inside a docs.google.com frame](https://developers.google.com/workspace/drive/picker/guides/web-picker), so both entries are required. Under **API restrictions**, limit the key to Google Picker API. The client ID, project number and browser key are public browser configuration. Never include a client secret or service account key.
5. Run `./deploy.sh app` for local Docker use or follow the deployment steps above for HTTPS.

Choose **Mit Google anmelden** and sign in with an account that can edit the workbook. A saved workbook opens directly when access is available. For first-time setup, paste the spreadsheet URL or ID and click **Spalten erkennen**, or leave the URL blank and choose **In Google Drive auswählen**. Google asks you to select the file the first time. Review the suggested fields, edit any of them and click **Tabelle verbinden**. **Manuell verbinden** skips detection and uses the form as entered.

If the embedded picker asks you to sign in again after choosing a file, use the link option. It skips the picker entirely for a workbook already approved for this account and app. When Google still needs permission, the picker shows just that file, and Invoicing checks the grant again when the popup returns focus. If a browser blocks the first grant, check the site's [third-party cookie setting in Brave](https://support.brave.app/hc/en-us/articles/360022806212-How-do-I-use-Shields-while-browsing). Keep the spreadsheet private.

Pick an existing customer, specify the dates, and add services with net unit prices. Check the preview and click **PDF herunterladen**. Save the PDF before starting the next invoice. The success window lets you download the same document again without using another number.

## Choose data sources

Detection reads the selected workbook's tab names and then row 1 of matching tabs. It recognizes **Kunden** or **Kontakte** for customers, **Rechnungen** or **Cashflow** for invoices and **Projekte** or **Projects** for projects. A standalone `#` means **Kundennummer** on the customer tab and **Projektnummer** on the project tab. `R#` means **Rechnungsnummer**. Matching ignores capitalization, spacing and common separators. See the [German and English synonyms](src/sources.ts).

Gold outlines mark suggestions. All fields remain editable. If more than one heading matches a field, enter its letter yourself. Custom tab names also work. Enter the exact tab name and run **Spalten erkennen** again. Your manual edits in the open form take priority. Detection makes no writes to the workbook.

While connected, use **Datenquellen → Spalten erkennen** after moving columns. Review the letters and click **Datenquellen übernehmen**. The draft stays open. If the selected customer no longer matches, select a customer again. The refresh button and the final check before issuing use the saved mapping. Verify the destination below the PDF button.

| Group | Column | Default | Local JSON key |
| --- | --- | --- | --- |
| Kunden | Name | A | `nameColumn` |
| Kunden | Straße | B | `streetColumn` |
| Kunden | PLZ | C | `zipColumn` |
| Kunden | Ort | D | `cityColumn` |
| Kunden | E-Mail | E | `emailColumn` |
| Kunden | Kundennummer (optional) | F | `customerNumberColumn` |
| Rechnungen | Rechnungsnummer | A | `invoiceColumn` |
| Rechnungen | Vorgangs-ID (optional) | Empty | `receiptColumn` |
| Projekte | Projektname | Empty | `projectNameColumn` |
| Projekte | Projektnummer | Empty | `projectNumberColumn` |
| Projekte | Gesamtbetrag | Empty | `projectTotalColumn` |
| Projekte | Ausblenden, wenn befüllt | Empty | `projectExcludeColumn` |
| Projekte | Kunde (optional) | Empty | `projectCustomerColumn` |
| Absenderdaten | Feld | A | `settingsKeyColumn` |
| Absenderdaten | Wert | B | `settingsValueColumn` |

Invoicing remembers the most recent spreadsheet ID, tab names and column letters in this browser when you connect or apply a mapping. **Jetzt speichern** saves the form locally without opening the sheet. Reloading the same tab reopens that spreadsheet and fetches fresh data while the Google session is valid. **Verbindung trennen** returns to sign-in and keeps the mapping. To switch workbooks, choose **Trennen und gespeicherte Tabelle vergessen**. This clears the local mapping and leaves the Google file intact. A new hostname, including a move from localhost to HTTPS, needs a one-time setup.

Change sheet names and column letters under **Datenquellen**. The app remembers them in your browser. You do not need to edit any configuration files to change the mapping.

## Workbook format

- **Kunden** reads the selected columns. Format postal codes and customer numbers as plain text to keep leading zeros. Email values can be blank. Clear the customer number field if you have no such column.
- **Rechnungen** inserts a full row directly below the header on each new invoice. The number goes into the selected column in row 2. All existing data rows shift down by one, including any customer rows on a shared tab. Customers and invoices can share a tab if they use different columns. Rows without a name are ignored by the customer list.
- **Projekte** is optional. Leave the tab name blank for free text only. To add suggestions, enter the tab name and run **Spalten erkennen**. Check the four required columns and optionally map **Kunde**. Only named projects with a blank cell in **Ausblenden, wenn befüllt** appear. Map that field to **Abschlussdatum** to record the invoice date when issuing an invoice. Other filter columns remain read-only.
- **Einstellungen** uses a separate tab with one setting per row. Enter the setting name in the **Feld** column and its content in the **Wert** column.

Settings are **Name**, **Straße**, **PLZ**, **Ort**, **USt-ID**, **E-Mail**, **Bank** and **IBAN**. **Telefon**, **Website**, **BIC**, **Rechnungstext** and **Logo-URL** are optional. The template uses euros. Quantities and net prices take up to two decimals with a point or comma. Each line is rounded to cents before calculating tax by VAT rate.

### Project suggestions

Type a project name, number or customer in **Leistung**. Each suggestion shows the project name with **123 - Customer Name** underneath. When the **Kunde** mapping is blank, opening or reloading the workbook checks the project header row for a unique customer column and remembers the match. A manually entered column letter takes priority.

Choose a suggestion with the mouse or arrow keys and Enter. The project name and number fill the description. The project total (including a column called **Unbezahlt**) fills the net unit price. The invoice recipient, quantity, unit and VAT stay unchanged. Use quantity 1 to invoice the whole project at the quoted total. Missing or invalid totals clear the price for manual entry.

When the filter header is **Abschlussdatum**, the link below the line shows the project and its planned completion date. Editing the description or price keeps the link. Use **×** to detach the project while keeping the line, or clear the description. Free text alone never closes a project.

**PDF herunterladen** prepares the PDF and rereads the project rows. The name, number and mapped customer must still identify one open project. Missing, closed or ambiguous projects stop the write for review. Avoid sorting or editing the sheet while the download is processing. The app writes **Rechnungsdatum** once per linked project in the same Sheets batch as the invoice number, then starts the browser download. Cancelling the browser save dialog does not undo that batch. **Erneut herunterladen** only downloads another copy.

### Invoice text

Use **Rechnungstext** as the key in **Einstellungen**. Put the complete text below the totals in one value cell, including payment instructions and any line breaks. The preview and PDF wrap the text across lines and pages. An empty or missing value leaves this section blank. Existing workbooks should add this row before issuing the next invoice. The app no longer composes the message from **Kontoinhaber** and **Zahlungsziel**.

### Invoice logo

Add a row to the sender settings tab (default `Einstellungen`) using your mapped columns. Paste the URL as plain text.

| Feld | Wert |
| --- | --- |
| Logo-URL | `https://tortuga-webdesign.de/logos/tortuga.svg` |

Click **Tabelle neu laden** to update an open draft. The preview and every PDF page use the same print-resolution image. A missing or empty value leaves the header blank. If a configured logo fails to load, fix the URL or clear it before issuing an invoice.

The app serves the specific Tortuga SVG through a fixed route because its host does not enable cross-origin reads. Other HTTPS SVG, PNG and JPEG URLs load directly in the browser and must support CORS. Use a public image URL without credentials. The app icon is separate from the invoice logo.

### Numbering and privacy

- The editor uses the largest valid invoice number below the header plus one. Repeated numbers, blank cells and nonnumeric entries do not change the maximum. Use whole numbers up to 999999999, with optional leading zeros. If no valid number is present, numbering starts at 00001. The editor checks the same column again before issuing.
- Keep previously issued numbers in the ledger. Use one issuing system for this sequence. A [Sheets batch](https://developers.google.com/workspace/sheets/api/guides/batch) inserts the row, attaches a [unique metadata ID](https://developers.google.com/workspace/sheets/api/guides/metadata) to it and writes the cells together, so concurrent app requests for the same number conflict. Manual changes or other invoicing tools cannot participate in this check.
- Deleting a test row also removes its new reservation. If a number was cleared or an older spreadsheet-wide reservation remains, the app checks the reservation and rereads the ledger. It replaces that specific reservation only if the number is still the next one and the invoice data still matches. Removing the highest issued number can therefore make it available again.
- Each cell the app writes gets the same Google Sheets note, `Invoicing: <request ID>`. This includes the invoice number, every linked **Abschlussdatum** and the optional **Vorgangs-ID** cell. Existing notes on project dates are preserved. Mapping **Vorgangs-ID** also puts the ID in that column as a visible value.
- The random request ID lets the app check a lost network reply. Leave the tab open and retry with the same button. If the tab has closed, check the ledger and your downloads before issuing again. The workbook contains no PDF archive.
- [Google Picker](https://developers.google.com/workspace/drive/picker/guides/web-picker) grants [per-file access](https://developers.google.com/workspace/sheets/api/scopes). This covers the full selected spreadsheet, including its tabs. Google can retain grants to files you selected previously. This app talks only to the selected file. Use a dedicated workbook and project. Disconnecting clears the local session. Remove the app in [Google Account connections](https://myaccount.google.com/connections) to revoke Google’s grant.
- The tab keeps the short-lived access token, expiration, OAuth client ID and file ID in [sessionStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage). Scripts on the same origin can access it. Use a dedicated hostname and choose **Verbindung trennen** when finished on a shared device. Keep the private workbook outside the served files.
- Drafts normally live in memory. If access expires mid-invoice, the redirect temporarily keeps the draft, its selected customer and any PDF awaiting confirmation in that tab's session storage. A successful return clears this copy. An interrupted return can be retried for ten minutes. Signing in never automatically issues an invoice. The server receives no invoice contents.

## Development

Use Node.js 24 or newer. Run `npm ci`, `npm test`, `npm run build` and `npm run dev`. Local development and the container share [the same server routes](server/routes.ts) and `.env` settings. Keep `.env` and `dist/` out of Git.

`src/invoice.ts` handles calculations. `src/layout.ts` is the shared page plan for the SVG preview and PDF. `src/google.ts` handles sign-in and file selection. `src/sources.ts` defines the mapping fields, validates letters and groups adjacent columns. `src/sheets.ts` reads the selected ranges and reserves numbers.
