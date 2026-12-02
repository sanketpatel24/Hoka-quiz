# Early Access metafields API

Saves the answers a signed-in customer gives in the storefront Early Access quiz popup. The Figma flow has three questions, then the "You're on the list" ticket:

1. How many kilometres have you run this year? A number, plus an optional screenshot of the yearly total.
2. Which surface do you run on? Pick all that apply.
3. What are you running towards? Pick one.

When the shopper presses Continue on question 3, the popup posts every answer once. The API creates a metaobject entry holding only those answers and a ticket number such as `AIN-78901` for the confirmation ticket (type `early_access_submission`), sets that entry on the customer's `early_access.submission` metafield, and adds the `early-access` tag to the customer. Both names come from environment variables; the tag is the constant `EARLY_ACCESS_TAG` in `lib/early-access-store.js`. The ticket number is built from the customer: the first letter of their first name (or of their last name or email when they have no first name), `IN-`, and the last five digits of their customer ID. Apart from that letter, and the name printed on the ticket image below, nothing about the customer is stored.

The API also draws the confirmation ticket from the Figma design (EA Sign-up / Pass) as a JPG and stores it on the same entry in `ticket_image`: the customer's first name (or last name, or the part of their email before `@` when they have no name), the ticket number, and the release date from Theme settings > Early access > Release date. Admin can then open every customer's ticket from Content > Metaobjects.

## How it works

```
Storefront popup (theme), Continue on question 3
  POST https://<deployment>/api/early-access
       multipart form: customerId (from KwikPass) + every answer
                       + release_date (theme setting)
        |
        v
Worker  POST /api/early-access
  1. refuse a browser Origin that is not in SHOPIFY_STOREFRONT_ORIGIN (CORS)
  2. refuse a missing or malformed customerId (401 not_logged_in)
  3. validate the answers and the screenshot
  4. customer(id): refuse an ID that is not a customer of the store,
     and read the customer's first name, last name and email
  5. ticket: <first letter of first name, last name or email>IN-<last 5 digits of the ID>
  6. at the same time:
     a. screenshot -> stagedUploadsCreate -> upload -> fileCreate (Shopify Files)
     b. ticket image: customer name, ticket number, release_date -> SVG -> JPG
        -> stagedUploadsCreate -> upload -> fileCreate (Shopify Files)
  7. metaobjectUpsert: entry of type EARLY_ACCESS_METAOBJECT_TYPE,
     handle customer-<id>, with the ticket number, the ticket image,
     the three answers and the screenshot
  8. at the same time:
     a. metafieldsSet: customer EARLY_ACCESS_CUSTOMER_METAFIELD = that entry
     b. tagsAdd: customer tag early-access (other tags are kept)
        |
        v
JSON back to the popup: ticket number, saved answers, what was saved
```

Why an API at all: the theme cannot create metaobjects or write customer metafields itself. Liquid customer forms have no metafield fields, and the Storefront API cannot write either. Writing needs the Admin API, and the Admin API token must never reach the browser.

Why a direct call and not a Shopify app proxy: the store signs customers in with KwikPass, which never starts a Shopify customer session. An app proxy would always forward an empty `logged_in_customer_id`, so every submission would be refused as logged out, and on a password-protected store the proxy redirects to `/password` anyway. The popup therefore calls the API the same way the Notify Me button calls the commerce backend's `/launch/notify`: straight to the worker URL with the KwikPass customer ID in the body. See [Security](#security) for what that trusts.

Why upsert: each customer has exactly one entry, found by its handle `customer-<id>`. The first submission creates it; a later one updates it in place, so a customer who retakes the quiz never leaves a stray entry behind. If linking fails after the entry was saved, sending the quiz again finishes the job without a duplicate.

## Setup

### 1. Create the Shopify app

In Shopify admin, open Settings > Apps and sales channels > Develop apps, create a custom app and give it:

- Access scopes:

  | Scope | Why |
  | --- | --- |
  | `write_customers` | Set the `EARLY_ACCESS_CUSTOMER_METAFIELD` metafield on the customer and add the `early-access` tag |
  | `write_files` | Upload the yearly total screenshot to Shopify Files |
  | `write_metaobjects` | Create and update the Early Access submission entries |
  | `write_metaobject_definitions` | Only for `npm run definitions` in step 3. Can be removed after setup, but add it back before running the script again. |

  Each write scope includes its read scope. No other scope is needed.
- Protected customer data: the API reads the customer's first name, last name and email for the ticket letter, so the app needs protected customer data access level 2 with the **Name** and **Email** fields (no phone or address). Without them every submission fails with `502` and the function logs show "not approved to access" the Customer object or its name or email fields. Grant both before deploying this version.
- No app proxy. If one was set up for `/apps/early-access` earlier, it is no longer used and can be removed.

Install the app on the store, then copy its Admin API access token (`shpat_...`) into `SHOPIFY_ADMIN_TOKEN`. Shopify shows it once; the API sends it as-is on every request, so it does not expire.

### 2. Environment variables

Every variable is listed with its purpose in [`.env.example`](.env.example).

```bash
cp .env.example .env.local      # local runs and the definitions script
```

On Vercel:

```bash
vercel link
vercel env add SHOPIFY_STORE_DOMAIN production
vercel env add SHOPIFY_STOREFRONT_ORIGIN production
vercel env add SHOPIFY_ADMIN_TOKEN production
vercel env add EARLY_ACCESS_METAOBJECT_TYPE production
vercel env add EARLY_ACCESS_CUSTOMER_METAFIELD production
vercel --prod
```

On Cloudflare Workers (`worker.js`, `wrangler.jsonc`), the four non-secret variables live under `vars` in `wrangler.jsonc`, so every deploy carries them. Add `SHOPIFY_ADMIN_TOKEN` as a secret, with `npx wrangler secret put <NAME>` or in the dashboard under the worker's Settings > Variables and Secrets with type Secret. Secrets survive deploys; a plain Text variable added in the dashboard is deleted by the next deploy from `wrangler.jsonc`.

Wrangler is a dev dependency, so after `npm install` the Cloudflare commands are npm scripts. Log in once with `npx wrangler login` (or set `CLOUDFLARE_API_TOKEN` in CI), then `npm run deploy` runs the syntax check and the tests and uploads the worker. `npm run rollback` returns to the previous version. `npm run dev` runs the worker locally with `.env.local`.

Redeploy after changing any variable. Then put `https://<deployment>/api/early-access` into the theme under Theme settings > Early access > Early Access API endpoint.

All five are required. A missing or malformed value makes the write endpoint answer `503` and `/api/test` name the variable.

| Variable | Example | Purpose |
| --- | --- | --- |
| `SHOPIFY_STORE_DOMAIN` | `store-name.myshopify.com` | The store the API writes to. Its `https` origin may always call the API. |
| `SHOPIFY_STOREFRONT_ORIGIN` | `https://www.example.com` | Storefront origin the popup calls the API from; a bare host means `https`. Comma-separate several. Only `https` origins are accepted, plus `http://127.0.0.1` or `http://localhost` with a port so the `shopify theme dev` server (`http://127.0.0.1:9292`) can call the API; remove that entry to stop local testing against this deployment. Only these origins get CORS access; a request with any other `Origin`, or none, is refused with `403`. `https://<SHOPIFY_STORE_DOMAIN>` is always allowed. |
| `SHOPIFY_ADMIN_TOKEN` | `shpat_...` | Admin API access token of the custom app installed on the store. Secret. |
| `EARLY_ACCESS_METAOBJECT_TYPE` | `early_access_submission` | Metaobject type that holds the answers. |
| `EARLY_ACCESS_CUSTOMER_METAFIELD` | `early_access.submission` | Customer metafield, as `namespace.key`, that points to the entry. |

`.env.local` and every other `.env.*` file except `.env.example` are git-ignored.

### 3. Create or update the definitions (before the first submission, and after every field change)

```bash
npm run definitions
```

Reads `.env.local` (it needs `SHOPIFY_ADMIN_TOKEN` filled in) and, in this order:

1. Creates the metaobject definition named by `EARLY_ACCESS_METAOBJECT_TYPE` with the fields in the registry below. If it already exists, updates it in place in one atomic call:
   - adds missing fields,
   - syncs the name, description, required flag and validations of the fields that are already there,
   - makes every field that is no longer in the registry optional, so new submissions do not fail on it, and leaves its saved values alone,
   - puts the fields in registry order.

   A field that exists with a different type stops the script before anything changes. Shopify cannot change a field's type; delete that field in admin first.
2. Creates the customer metafield definition named by `EARLY_ACCESS_CUSTOMER_METAFIELD`, type `metaobject_reference`, restricted to that metaobject definition and pinned so it shows on the customer page in admin. If it exists, it is reported and left alone.

Safe to run again. Without the definitions every submission fails with `502`, because a `metaobject_reference` metafield needs its definition.

To also delete the fields that are no longer in the registry:

```bash
npm run definitions -- --prune
```

This deletes those fields **and the values every entry saved in them**. It cannot be undone. Export the entries first (Content > Metaobjects > Early Access submission) if the old answers might still be needed.

### 4. Check the deployment

- `https://<deployment>/` lists every endpoint and the variables it needs.
- `https://<deployment>/api/health` answers `200` when the function runs.
- `https://<deployment>/api/test` answers `200` only when all variables are set and well formed, the Admin API connects, and `write_customers`, `write_files` and `write_metaobjects` are granted. Otherwise `503` with the reason. It does not check that step 3 has run.

## Metaobject and metafield registry

Names below are the values in `.env.example`.

### Metaobject `early_access_submission` (`EARLY_ACCESS_METAOBJECT_TYPE`)

One entry per customer, handle `customer-<customer id>`, display name from `ticket_number`, so admin lists and searches entries by ticket. Storefront access is off (see [Reading the answers in Liquid](#reading-the-answers-in-liquid)).

| Key | Type | Required | Validation | Content |
| --- | --- | --- | --- | --- |
| `ticket_number` | `single_line_text_field` | yes | regex `^[A-Z]?IN-[0-9]{5}$` | Ticket number on the confirmation ticket, for example `AIN-78901` |
| `ticket_image` | `file_reference` | no | images only | JPG of the confirmation ticket (800 x 494, the Figma card at 2x) with the customer's name, ticket number and release date, stored in Shopify Files |
| `yearly_distance_km` | `number_decimal` | yes | from 0 with no upper limit, up to 2 decimals | Question 1: total kilometres run this year, for example `850` or `1234.5` |
| `yearly_distance_screenshot` | `file_reference` | no | images only | Question 1: screenshot of the year-to-date total, stored in Shopify Files |
| `surfaces` | `list.single_line_text_field` | yes | | Question 2 answer handles, for example `["road","trail"]` |
| `goal` | `single_line_text_field` | yes | | Question 3 answer handle, for example `half-marathon` |

### Customer metafield `early_access.submission` (`EARLY_ACCESS_CUSTOMER_METAFIELD`)

| Owner | Type | Content |
| --- | --- | --- |
| Customer | `metaobject_reference` to `early_access_submission` | The customer's entry |

For questions 2 and 3 the API stores answer handles, not labels. Question text and answer labels belong in the theme, editable by the merchant and translated through locale files, so the API accepts any lowercase handle (letters, digits, hyphens, up to 64 characters) instead of a fixed list. Keep handles stable once customers have answered, because existing entries keep the old handle.

The ticket number is the first letter of the customer's first name, `IN-`, and the last five digits of the customer ID: Asha with customer ID `7712345678901` gets `AIN-78901`. The letter is upper-cased and stripped of accents (`Élodie` gives `E`). When the first name is empty or does not start with a letter from A to Z, the last name's first letter is used; when the customer has no usable name, the first letter of their default email address is used (`mira@example.com` gives `MIN-78901`); when none of the three has one, the ticket has no letter (`IN-78901`). The API builds it on every submission from the customer's current name and email and stores it in `ticket_number`, so a customer who answers again gets the same ticket unless the name or email it came from changed, and an entry that still holds a ticket from the earlier random format (`IN-39561`) gets the new format on its next submission. The API returns it ready to show, so the theme prints it as is. Prefix and digit count are constants in `lib/ticket-number.js`.

The metaobject type and the metafield namespace and key come from the environment; the field keys and validations, the kilometre limits and the ticket format are constants in `lib/early-access-store.js`, `lib/early-access.js` and `lib/ticket-number.js`. After changing a field, run step 3 again before deploying the API. Never rename the metaobject type or the customer metafield after customers have submitted: existing entries and links keep the old names and the API would stop finding them.

#### Fields from the earlier quiz

The first version of the quiz had four questions and stored `pass_number`, `weekly_distance`, `run_screenshot`, `shoe_fit`, `shoe_size` and `submitted_at`. The API no longer writes any of them. On a store where the old definition exists, `npm run definitions` makes them optional and `npm run definitions -- --prune` deletes them (see step 3). Screenshots uploaded for `run_screenshot` stay in Shopify Files until deleted there.

## Storefront contract

Open the popup only for a signed-in customer. In the HOKA India theme that is the `hoka:notify-me:subscribed` event, whose `detail.customerId` comes from `window.HokaLogin` (KwikPass). Collect the answers across questions 1 to 3 in one `<form>` and send it once, when the shopper presses Continue on question 3.

### Request

`POST https://<deployment>/api/early-access` from a page on a `SHOPIFY_STOREFRONT_ORIGIN` origin, with the popup's `<form>` as `FormData` plus the customer ID:

| Field | Required | Value |
| --- | --- | --- |
| `customerId` | yes | The signed-in customer's numeric Shopify ID, the same value Notify Me sends |
| `yearly_distance_km` | yes | Question 1: kilometres run this year, digits with an optional `.` and up to 2 decimals, from `0` with no upper limit (up to 15 digits before the `.`). No unit, spaces or thousands separators. |
| `yearly_distance_screenshot` | no | Question 1: PNG or JPG file, up to 2 MB. The content is checked, not only the extension. |
| `surfaces` | yes | Question 2: one or more answer handles, one field per checked box |
| `goal` | yes | Question 3: one answer handle |
| `release_date` | no | Theme settings > Early access > Release date as typed, for example `15 DEC`, up to 24 characters. Printed in capitals under OPENS on the ticket image; without it the image has no OPENS column. |
| `product_handle`, `product_title` | no | Sent by the theme; the API ignores both. The ticket shows the customer's name, not the product. |

For question 1, `<input type="number" name="yearly_distance_km" min="0" step="0.01" inputmode="decimal" required>` sends a value the API accepts and lets the browser catch most mistakes before the request.

The HOKA India theme already adds `release_date` in `assets/hoka-early-access.js` (`#submit`).

Answer handles for the options in the Figma screens. The API accepts any valid handle, so these are the theme's choice; use them unless there is a reason not to, and keep them stable once customers have answered.

| Question | Field | Option label | Handle |
| --- | --- | --- | --- |
| 2 Which surface do you run on? (pick all) | `surfaces` | Road | `road` |
| | | Trail | `trail` |
| | | Track | `track` |
| | | Treadmill | `treadmill` |
| 3 What are you running towards? | `goal` | Moving every day | `moving-every-day` |
| | | A first 10K | `first-10k` |
| | | A half marathon | `half-marathon` |
| | | A full marathon | `full-marathon` |
| | | An ultra or trail race | `ultra-or-trail-race` |

```js
const data = new FormData(form);
data.set('customerId', customerId);
const response = await fetch('https://<deployment>/api/early-access', {
  method: 'POST',
  body: data,
  headers: { Accept: 'application/json' },
});
const result = await response.json().catch(() => null);
```

Do not set `Content-Type` yourself; the browser adds the multipart boundary. Wrap the call in `try`/`catch` and show an error state on network failure. Show the ticket screen only after a `200`.

### Responses

| Status | Body | Show |
| --- | --- | --- |
| `200` | When the request has `Accept: image/jpeg` and the ticket was made: the ticket itself, a real JPG body (`Content-Type: image/jpeg`), so the popup can `fetch` it, `blob()` it and show it with `URL.createObjectURL`. Otherwise `{ ok: true, ticketNumber, answers, screenshotSaved, ticketImageSaved, ticketImage }`, where `ticketNumber` is like `AIN-78901`, where `answers` is `{ yearly_distance_km, surfaces, goal }` and `yearly_distance_km` is a number. `ticketImage` is the ticket JPG as a `data:image/jpeg;base64,...` URL the popup shows on the success step (`<img src>`), or `null` when `ticketImageSaved` is `false`; a data URL because the Shopify Files URL is not ready right after upload. `ticketImageSaved` is `false` when no ticket image could be made; the answers are saved either way. | The ticket screen |
| `400` | `{ ok: false, code: 'invalid_answers', fields: { goal: 'required' } }` | The error next to each field in `fields` |
| `401` | `{ ok: false, code: 'not_logged_in' }` | The sign-in prompt. `customerId` was missing, malformed, or not a customer of the store. |
| `403` | `{ ok: false }`, no CORS headers | Nothing readable: the browser blocks the response. The page's origin is not in `SHOPIFY_STOREFRONT_ORIGIN`. |
| `413` | `{ ok: false, code: 'too_large' }` | The file-size error |
| `502`, `503` | `{ ok: false }` | A generic "try again" error |

Field error codes are `required`, `invalid`, `unsupported_type` and `too_large`. They are codes, not sentences, so the theme maps each one to a translated string. Do not show the `error` text from the API to shoppers: it is English only and meant for developers.

The ticket card on screen takes the ticket number from the `200` response and the release date from the same theme setting the form sends. The JPG prints the customer's name from their Shopify customer record.

### Status check

`GET https://<deployment>/api/early-access?customerId=<id>` from a page on a `SHOPIFY_STOREFRONT_ORIGIN` origin answers `{ ok: true, submitted, ticketNumber, ticketImage }`. `submitted` is `true` only when the customer has the `early-access` tag **and** a value in the `EARLY_ACCESS_CUSTOMER_METAFIELD` metafield, so removing either one in admin lets that customer take the quiz again. `ticketImage` is the Shopify CDN URL of the stored ticket JPG, or `null` while Shopify is still processing it. The theme calls it every time before opening the popup, and when `submitted` is `true` it shows the final step with the ticket from `ticketImage` instead of question 1. It reads one customer and writes nothing.

| Status | Body | Meaning |
| --- | --- | --- |
| `200` | `{ ok: true, submitted }` | The answer |
| `400` | `{ ok: false }` | `customerId` missing or malformed |
| `403` | `{ ok: false }`, no CORS headers | The page's origin is not in `SHOPIFY_STOREFRONT_ORIGIN` |
| `404` | `{ ok: false }` | Not a customer of the store |
| `502`, `503` | `{ ok: false }` | Shopify failed or the deployment is not configured; the theme then shows question 1 |

### Ticket image

`lib/ticket-image.js` builds the Figma card (node `EA Sign-up / Pass`, 400 x 247) as SVG and renders it at 2x with resvg, then encodes it as a JPG with jpeg-js:

| Element | Source | Style |
| --- | --- | --- |
| FLY HUMAN FLY logo | `assets/ticket/fly-human-fly.png`, exported from Figma | 106 x 24 at the top left |
| EARLY ACCESS TICKET | Fixed text from the design | The Future HOKA Medium 12, right aligned |
| Customer name (Trinetra in Figma) | The customer's first name; when it is empty or cannot be drawn, the last name; then the part of the default email before `@`; with none of these the line is left out | The Future HOKA Black 32. A longer name shrinks to fit the card, down to 20; past that it is cut with an ellipsis. |
| TICKET NO. / ticket number | The ticket number the API builds | Label The Future HOKA Mono 12 at 85%, value The Future HOKA Medium 16 |
| OPENS / release date | The `release_date` form field | Same as the ticket number, right column |

Background `#e1ff04` (HOKA citrus), text black. The JPG is uploaded as `early-access-ticket-<customer id>.jpg` with the alt text `Early Access ticket <number>`.

Making the image never blocks the submission. When the release date has characters the ticket font cannot draw (the font covers Latin and Latin Extended-A; see below), or rendering or upload fails, the answers are still saved, `ticketImageSaved` is `false`, and the worker logs say why under `[ticket]`. The entry then keeps the ticket image from the previous submission, if there was one.

The fonts are The Future HOKA Medium and Black and The Future HOKA Mono Regular from the theme's `assets/*.woff2`, converted to TTF (resvg cannot read WOFF2) and subset to Latin, Latin-1, Latin Extended-A, curly quotes, dashes, bullet, ellipsis and the trademark sign, with their family names restored:

```bash
pip install fonttools brotli
pyftsubset TheFutureHOKA-Medium.woff2 --flavor= --output-file=TheFutureHOKA-Medium.ttf \
  --unicodes="U+0020-007E,U+00A0-017F,U+2013-2014,U+2018-201F,U+2022,U+2026,U+2122" --layout-features=kern,liga
```

The worker cannot read files at run time, so `npm run ticket-assets` turns everything in `assets/ticket/` into base64 strings in `lib/ticket-assets.js`. Never edit that file by hand; change a source file, run the script, and commit both. If the font coverage changes, change `SUPPORTED_TEXT` in `lib/ticket-image.js` to match.

### Reading the answers in Liquid

Off by default. The metaobject definition is created with storefront access `NONE`, so `customer.metafields.early_access.submission.value` is empty in Liquid and the entries are visible only in admin.

Liquid can read a metaobject only when its definition has storefront access, and that same setting lets the Storefront API list every entry of the type with the public storefront token. That would expose every customer's ticket number, answers and screenshot URL to anyone who queries it. Keep it off unless that is acceptable.

If it is, turn on Storefronts access for `Early Access submission` in Settings > Custom data > Metaobjects, then:

```liquid
{%- assign submission = customer.metafields.early_access.submission.value -%}
{%- if submission -%}
  {{ submission.ticket_number.value }}
  {{ submission.ticket_image.value | image_url: width: 800 | image_tag }}
  {{ submission.yearly_distance_km.value }}
  {{ submission.goal.value }}
  {%- for surface in submission.surfaces.value -%}{{ surface }}{%- endfor -%}
  {{ submission.yearly_distance_screenshot.value | image_url: width: 400 | image_tag }}
{%- endif -%}
```

## Security

- **The API trusts the `customerId` the browser sends.** That is the same trust model as the Notify Me call to the commerce backend: KwikPass gives the theme a customer ID but no token the API can verify. Anyone who knows or guesses a customer's numeric ID can therefore send answers, and a screenshot, in that customer's name and replace what the customer submitted. Accept this only because the data is low value: quiz answers, never personal details. If KwikPass can issue a verifiable session token, or customers move to Shopify customer accounts (where an app proxy signs `logged_in_customer_id`), switch to that.
- What limits it: the browser `Origin` must be in `SHOPIFY_STOREFRONT_ORIGIN` or be the myshopify.com origin, so other websites cannot post from a shopper's browser, and a request with no `Origin` is refused. A script outside a browser can still fake the header. The ID must be a real customer of the store, checked with the Admin API before anything is uploaded or written, so random IDs create no entries or files.
- The request cannot choose which entry gets updated: the entry handle is built from the customer ID.
- The `200` response carries the ticket number, so whoever sends a known customer ID learns the first letter of that customer's first name, or of their last name or email when they have no first name. Nothing more of the name or email, and no phone or address, is ever returned.
- Screenshot uploads are limited to PNG and JPG up to 2 MB, checked by file signature.
- The ticket image holds the customer's first name, or part of their email address, in a Shopify Files image whose URL is public to anyone who has it (see Known limits). The URL is long and random and is only shown in admin, but it is personal data outside admin access control.
- The ticket image prints the `release_date` text the form sends, so a script that posts for a known customer ID can put up to 24 Latin characters of its own under OPENS on that customer's ticket. It is escaped before drawing, so it cannot change the image beyond that text.
- Metaobject entries are not readable from the storefront (storefront access `NONE`).
- Errors returned to the browser are short and generic. Shopify responses and stack traces go to the function logs only (Vercel or Cloudflare Workers).
- No secret value is ever rendered, returned or logged. `/api/test` reports `set`, `missing` or `invalid`.

## Development

```bash
npm test        # node:test suite, Shopify calls stubbed
npm run check   # syntax check of every source file
```

Node 24 on Vercel (`engines` in `package.json`). Handlers use the Web `Request` and `Response` signature (`export default { fetch }`), so the tests call them directly without a server.

| File | Responsibility |
| --- | --- |
| `worker.js` | Cloudflare Workers entry: copies bindings into `process.env` and routes paths to the `api/` handlers |
| `api/early-access.js` | Origin and CORS check, input parsing, response codes |
| `lib/early-access.js` | Reading and validating the form and the customer ID |
| `lib/early-access-store.js` | Metaobject and metafield schema, customer and name lookup, entry upsert, customer link |
| `lib/files.js` | Screenshot upload to Shopify Files |
| `lib/ticket-number.js` | Ticket number from the customer's name and ID |
| `lib/ticket-image.js` | Draws the ticket from the Figma design and returns it as JPG bytes |
| `lib/ticket-upload.js` | Picks the name for the ticket, renders and uploads it; never throws, so a ticket problem cannot block the answers |
| `lib/ticket-assets.js` | Generated by `npm run ticket-assets` from `assets/ticket/`: fonts and logo as base64 |
| `scripts/build-ticket-assets.js` | Writes `lib/ticket-assets.js` (`npm run ticket-assets`) |
| `lib/definition-sync.js` | Plans the field changes that bring an existing metaobject definition in line with the registry |
| `scripts/sync-definitions.js` | Creates or updates the metaobject and metafield definitions (`npm run definitions`) |

### Dependencies

| Package | What it does | Where | If removed |
| --- | --- | --- | --- |
| `@cf-wasm/resvg` | resvg (Rust SVG renderer) compiled to WebAssembly, with loaders for Cloudflare Workers (`workerd` export condition) and Node | `lib/ticket-image.js` | The worker no longer builds. Remove `lib/ticket-image.js`, `lib/ticket-upload.js` and the `saveTicketImage` call in `lib/early-access-store.js` with it. |
| `jpeg-js` | Pure JavaScript JPEG encoder for the rendered pixels | `lib/ticket-image.js` | Same |

Together they add about 0.9 MB gzipped to the worker (1.1 MB in total, under the 3 MB Workers Free limit). Rendering one ticket takes about 30 to 100 ms of CPU, more than the 10 ms a Workers Free request may use, so the worker needs the Workers Paid plan.

`vercel.json` has a single rewrite from `/` to `/api` so the endpoint index renders at the root. File paths under `api/` are the router; do not add routing rewrites.

## Known limits and open items

- The popup UI itself is built in the theme, not in this repo.
- The progress bar in the Figma screens still has five segments (its component note says "4 questions + details") while the header says "Question 1 of 3". The theme should show three steps unless design says otherwise. The ticket screen says the customer will be notified by email: sending that email is not part of this API.
- Question 1's subtitle in Figma still reads "Pick your average, then add a screenshot of a recent run.", left over from the weekly question. The screenshot is optional in the API; if design makes it mandatory, set `required: true` on `yearly_distance_screenshot` in `lib/early-access-store.js`, make it required in `lib/early-access.js`, and run `npm run definitions`.
- Ticket numbers are not guaranteed unique. Two customers whose IDs end in the same five digits and whose names start with the same letter get the same ticket. Entries never clash, because each is keyed by its handle `customer-<id>`, but admin search by ticket can then return more than one entry. Raise `TICKET_DIGITS` in `lib/ticket-number.js` to make that rarer.
- Shopify Files URLs are public. Anyone who has a screenshot or ticket image URL can open it. If they must stay private, store them somewhere access-controlled instead.
- A new submission updates the customer's entry. A new screenshot replaces the `yearly_distance_screenshot` reference; a submission without one keeps the previous reference. `screenshotSaved` says whether a screenshot was uploaded in this request. Replaced screenshots stay in Shopify Files.
- Every submission that makes a ticket image uploads a new JPG. The entry then points at the new one; earlier ticket images stay in Shopify Files until deleted there, like replaced screenshots.
- The ticket labels (EARLY ACCESS TICKET, TICKET NO., OPENS) and the logo are fixed in `lib/ticket-image.js` and `assets/ticket/`, matching the Figma design, not the theme's pass settings. Changing them needs a code change and `npm run ticket-assets`.
- The ticket font covers Latin scripts only. A first or last name in Devanagari, for example, is skipped for the next fallback (last name, then email); with nothing drawable the ticket has no name line. A release date the font cannot draw gets no ticket image rather than blank glyphs.
- `GET /api/test` is public and makes one Admin API call per request, as the service contract requires. Put it behind Vercel Firewall rate limiting if it gets traffic.
- Adding the tag is part of the save: when Shopify refuses it the response is `502` although the entry is already saved, and the popup asks the shopper to try again. Sending again is safe; the tag is only added once. The API never removes the tag, also not when an entry is deleted in admin.
- An earlier version of this API wrote eight flat `early_access.*` customer metafields. If `npm run definitions` from that version ran on a store, those definitions are no longer written to and can be deleted in admin.
- The ticket format with a leading letter needs the new `ticket_number` regex. Run `npm run definitions` and grant Name and Email access (step 1) before deploying this version; with the old regex `^IN-[0-9]{5}$` Shopify rejects every `AIN-...` value and submissions answer `502`.
- The theme form and this API change together: a form from the old four-question popup has no `yearly_distance_km`, so it gets `400 invalid_answers`, and its old fields are ignored. Deploy order: `npm run definitions`, then the API, then the theme with the three-question popup, then optionally `npm run definitions -- --prune`.

### Verify on a development store before launch

Not confirmed against a live store yet:

1. The theme's Early Access API endpoint setting holds the worker URL, not `/apps/early-access`, and a submission from the Coming Soon page answers `200`.
2. `metaobjectUpsert` accepts the `file_reference` straight after `fileCreate`, while the file is still processing. If it does not, the API needs to wait for `fileStatus: READY` first.
3. On an existing entry, `metaobjectUpsert` without `yearly_distance_screenshot` keeps the previous screenshot rather than clearing it.
4. The customer page in admin shows the pinned `Early Access submission` metafield linking to the entry.
5. If a submission gets `403`, the worker logs show `unexpected origin <value>`. Add that value to `SHOPIFY_STOREFRONT_ORIGIN`.
6. On a store that already has the old definition, `npm run definitions` adds the required `ticket_number` field and makes it the display name in one call. If Shopify refuses a new required field while entries exist, the whole update is rejected and nothing changes: delete the old test entries, or add the field as optional in admin, then run it again.
7. With Name access granted (step 1), a submission from a customer with a first name answers `200` with that letter in front of `IN-`, and the entry's display name in admin matches it.
8. With Email access granted (step 1), a submission from a customer with no first or last name answers `200` with the first letter of their email in front of `IN-`. If the function logs show "not approved to access" `defaultEmailAddress`, Email access is missing and every submission answers `502`.
9. After a submission the customer page in admin shows the `early-access` tag next to the customer's other tags, and Customers > filter Tagged with `early-access` lists everyone who finished the quiz.
10. A submission answers `200` with `ticketImageSaved: true`, and the entry's `Ticket image` in admin shows the customer's first name (or the email part before `@` for a customer without a name), the ticket number and the release date. With `ticketImageSaved: false`, the worker logs show the reason under `[ticket]`.
11. The worker runs on Workers Paid. On Workers Free the render goes past the CPU limit, and Cloudflare can stop the request with error 1102, failing the whole submission.
