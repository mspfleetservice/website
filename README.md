# MSP Fleet Service

## What this is

This repository builds and runs the three web applications of MSP Fleet Service, a fleet repair shop in Bloomington, Minnesota.

| Application | What it is | Who uses it | Source | Build |
|---|---|---|---|---|
| The site | The public home page, its 404 page and `robots.txt` | Anyone | `src/pages/`, `public/` | `dist/site/` |
| The customer app (`portal`) | One customer company's receipts | The shop's customers | `src/apps/portal/pages/`, `public-app/` | `dist/portal/` |
| The admin app (`admin`) | The customer list, one customer with its login and receipts, and "Add customer" | The shop administrator | `src/apps/admin/pages/`, `public-app/` | `dist/admin/` |

All three are static pages built with [Astro](https://docs.astro.build) from one project, and each is served by its own AWS Amplify Hosting app on its own host. The two apps call one JSON API on AWS Lambda behind an Amazon API Gateway HTTP API. People sign in on Amazon Cognito's managed login pages, which are served on the shop's own domain. Records are in Amazon DynamoDB and receipt files in a private Amazon S3 bucket. The site calls nothing and loads nothing from another origin.

The repository, `mspfleetservice/website` on GitHub, is public. The production approval relies on that: on GitHub Free, required reviewers are only available for public repositories ([GitHub, deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)). No secret, no customer data and no address of the msp-prod administrator is ever committed. The repository has no GitHub secret either; the deploy jobs read only the variables of their GitHub environments. AWS account IDs and role ARNs are not secrets, so they are in the repository.

## Hosts

Each environment is its own AWS account, and everything of it is in `us-east-1`. The organization's management account, `msp-mgmt` (985741826046), holds billing and sign-in only, never a workload.

| | msp-prod | msp-dev |
|---|---|---|
| AWS account | `msp-prod`, 409880114366 | `msp-dev`, 896370295939 |
| Data | The shop's real data | Test data only: invented customers, test PDFs and the test mailboxes |
| Site | `mspfleetservice.com`; `www.mspfleetservice.com` answers 301 to it | `dev.mspfleetservice.com` |
| Customer app | `portal.mspfleetservice.com` | `portal.dev.mspfleetservice.com` |
| Admin app | `admin.mspfleetservice.com` | `admin.dev.mspfleetservice.com` |
| API | `api.mspfleetservice.com` | `api.dev.mspfleetservice.com` |
| Customer sign-in | `auth.portal.mspfleetservice.com` | `auth.portal.dev.mspfleetservice.com` |
| Staff sign-in | `auth.admin.mspfleetservice.com` | `auth.admin.dev.mspfleetservice.com` |
| Invitations come from | `service@mspfleetservice.com` | `service@dev.mspfleetservice.com`, with Reply-To `service@mspfleetservice.com` |
| Amazon SES | Production access | The sandbox: mail goes only to the verified test addresses `developer@`, `aws-dev@` and `admin@mspfleetservice.com`, and to the SES mailbox simulator (`success+<label>@simulator.amazonses.com`), so a test customer can be created without a real mailbox; nobody can read its invitation, so it signs in once a developer sets its password with Cognito's [AdminSetUserPassword](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminSetUserPassword.html), a temporary one for a first-sign-in test |
| Alarm mail | `aws-prod@mspfleetservice.com` | `aws-dev@mspfleetservice.com` |
| Search engines | The site is indexed; the two apps send `X-Robots-Tag: noindex` | `X-Robots-Tag: noindex` on every HTTPS answer of all three |
| Deploys | The same tested build, once the owner approves the run | Every push to `main` |

`infra/env/msp-dev.json` and `infra/env/msp-prod.json` hold every value that differs between the two, and `infra/env/shared.json` what both use: the Region, and the GitHub owner and repository with their numeric IDs. They are the only files that write a host name. The builds and the template render read them through `src/lib/site-env.ts`; the API reads the rendered values from its Lambda environment, in `api/src/config.ts`. `site-env.ts` stops with a message naming the field when a rule fails:

- the API host is `api.`, the customer app `portal.` and the admin app `admin.` followed by the site host;
- each sign-in host is `auth.` followed by its app's host. Cognito recommends `auth` for the subdomain and needs the parent of a custom domain to resolve ([Cognito, using your own domain](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-add-custom-domain.html)); the app's host is that parent, and no sign-in host lies under another;
- the only redirect host is `www.` followed by the site host;
- the alert address and the test addresses end in `@mspfleetservice.com`, and msp-prod has no test address;
- `edgeFirewall` is `false`, because no template has a firewall.

Amplify also serves each build at `https://main.<app ID>.amplifyapp.com`. That host is another origin: the API refuses its calls and its pages get no cookie, so it reaches no data. The site's copy carries the canonical link to the shop's domain, and the apps' copies send `noindex`.

## How a request flows

Every API path is on the environment's API host.

| Action | Flow |
|---|---|
| Open the site | The browser gets static files from the site's Amplify app. No request leaves the site's host. |
| A customer signs in | The customer app calls `GET /api/me` and gets 401, so it goes to `GET /api/auth/customer/login`. That answers 302 to `/oauth2/authorize` on the customer sign-in host, with PKCE, `state`, `nonce` and `prompt=login`. After managed login, Cognito sends the browser to `GET /api/auth/customer/callback`. The `auth` function trades the code with the client secret, checks the ID token, finds the customer through its `LOGIN#` link, writes a session, sets the customer session cookie and answers 303 to the customer app's root. |
| A customer sees its receipts | `GET /api/receipts`. The `customer` function checks the customer session and the customer app's origin, and reads only that customer's own partition. Receipts come back newest receipt date first. |
| A customer opens or downloads a PDF | A link to `GET /api/receipts/{receiptId}/file?disposition=inline` or `attachment`. The function checks the session and that the receipt is the customer's, then answers 302 to a presigned S3 GET that lasts 300 seconds. S3 sends the file with `Content-Type: application/pdf`, `Cache-Control: no-store` and, for `inline`, `Content-Disposition: inline` with no file name, or for `attachment`, `attachment; filename="receipt-YYYY-MM-DD.pdf"` with the receipt's date. |
| Sign out | `POST /api/auth/logout` from the app's origin. The `auth` function deletes that app's session, clears its cookie and answers `{location}`. The browser goes there: `/logout` on the app's sign-in host, which sends it to the app's own `/signed-out/`. |
| A customer resets its password | "Forgot your password?" on the managed login page. Cognito mails a code, and the customer sets another password there. No API code runs. |
| The administrator signs in | The same as a customer, with the admin app, `/api/auth/admin/*`, the staff pool, the staff sign-in host and the admin cookie. Managed login asks for an authenticator code every time. The callback also needs an active `ADMIN#` record. |
| A sign-in does not finish | The callback answers 303 to the app's `/signed-out/?error=signin`. A login with no active customer or administrator behind it ends on the app's `/signed-out/no-access/`. |
| The administrator adds a customer | `POST /api/admin/customers`. The `admin` function checks the fields, calls Cognito `AdminCreateUser`, then writes the profile and the login link in one DynamoDB transaction. Cognito mails the invitation through SES. |
| The administrator uploads a receipt | `POST /api/admin/customers/{customerId}/receipts?date=…&title=…` with the PDF as the body. The function checks the size and the PDF markers in memory, stores the file with `If-None-Match: *`, then writes the record. |
| The administrator deletes a receipt | `DELETE /api/admin/customers/{customerId}/receipts/{receiptId}`. S3 adds a delete marker, then the record is deleted. |
| The administrator turns a login off | `POST /api/admin/customers/{customerId}/disable`. The profile becomes `disabled` and `sessionsValidAfter` the current time, which shuts the customer out at once; then Cognito `AdminDisableUser` blocks sign-in and revokes its tokens. `/enable` turns it back on. |
| The administrator sends the invitation again | `POST /api/admin/customers/{customerId}/invitation`: Cognito `AdminCreateUser` with `MessageAction` `RESEND`. |
| A request matches no route | A `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `HEAD` request on a path below the root `/` that no route has, or on a route's path with another method, takes the catch-all route of its method, such as `GET /{proxy+}`, to the `auth` function, because API Gateway picks a full match before a greedy one ([API Gateway, routing API requests](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-routes.html#http-api-develop-routes.evaluation)). It answers 404 `not_found`, the answer of a missing item or of a route of the other role, without reading a header, a cookie, the query or the body, and its log line names the route by that route key, never the path. No route has the method `OPTIONS` or `ANY` and there is no `$default` route, so no route takes an `OPTIONS` request, and API Gateway answers every CORS preflight itself. |

`api/src/routes.ts` holds the route table: each route's method, path, function, role and kind. The template's function events are exactly its rows, plus the six catch-all routes, one for each of `GET`, `POST`, `PUT`, `PATCH`, `DELETE` and `HEAD` on `/{proxy+}`, on the function `routes.ts` names for them.

## Data, and what is deleted when

**The table `site-data`.** One DynamoDB table with the keys `pk` and `sk`, on-demand, with point-in-time recovery, deletion protection and the time-to-live attribute `ttl`. The index `gsi1` holds only the customer profiles, sorted by company name.

| Item | `pk` | `sk` | Holds |
|---|---|---|---|
| Customer profile | `CUSTOMER#{customerId}` | `PROFILE` | The company and contact names, the email, the phone if given, `status` (`active` or `disabled`), `sessionsValidAfter`, the Cognito `sub` and the times it was made and changed |
| Receipt | `CUSTOMER#{customerId}` | `RECEIPT#{receiptId}` | The title, the receipt date, the S3 key, the size, when and by which administrator it was uploaded |
| Login link | `LOGIN#{sub}` | `LOGIN` | The `customerId` of a customer login |
| Administrator | `ADMIN#{sub}` | `ADMIN` | `status`, `sessionsValidAfter` and when it was made; no name and no email |
| Session | `SESSION#{SHA-256 of the session ID}` | `SESSION` | The role, the `sub`, the customer's ID or the administrator's email, and its times; `ttl` is its end |
| Login state | `LOGINSTATE#{SHA-256 of the state}` | `LOGINSTATE` | The app, the PKCE verifier and the nonce, for 600 seconds |

The server makes every customer and receipt ID (UUID v4). A session ID and a login state are 256 random bits; the table holds only their hashes, so reading it never yields a usable cookie. A session ends at sign-out, after 30 minutes idle, or 8 hours after it began.

**The bucket `site-receipts-<account ID>`.** One file per receipt at `receipts/{customerId}/{receiptId}.pdf`. It is private, encrypted (SSE-S3) and versioned, and refuses plain HTTP and any presigned request older than 10 minutes. A lifecycle rule removes a version 30 days after it stops being current, and then the expired delete marker.

| Event | DynamoDB | S3 | Cognito |
|---|---|---|---|
| The administrator deletes a receipt | The record goes after S3 succeeds. | A delete marker. The file stays as an old version for 30 days, then the lifecycle rule removes it. | — |
| An upload fails its check | Nothing is written. | Nothing is written. | — |
| The record of an upload cannot be written | Nothing is written. | The function deletes the file it stored. If that fails too, the file stays with no record, so no link reaches it. | — |
| A login is turned off | `status` becomes `disabled` and `sessionsValidAfter` the current time. Every older session is refused at its next request and deleted, even after the login is turned back on. | Nothing: the receipts stay. | `AdminDisableUser` blocks sign-in and revokes tokens. |
| A login is turned back on | `status` becomes `active`. | — | `AdminEnableUser` |
| A customer is removed for good (runbook below) | Its items are deleted by hand; sessions end by `ttl`. | Its files are deleted by hand, or expire 30 days after their delete markers. | `AdminDeleteUser` |

Each change runs in an order that makes a retry safe. A receipt is deleted in S3 first, so a second try does no harm. A login is turned off in DynamoDB first, so the API blocks the customer even if Cognito must be tried again; it is turned on in Cognito first. A customer is made in Cognito first; when the transaction fails, the function deletes the Cognito user again, and when that also fails, it answers 500 with the code `partial_create` and logs only the user's `sub`.

**Logs.** The three functions log JSON to `/aws/lambda/site-app-auth`, `site-app-customer` and `site-app-admin`, kept 90 days. `api/src/lib/log.ts` writes only a fixed list of fields: never an email, name, phone, title, request body, cookie, token, code, state or presigned URL. The audit events are `signin_ok`, `signin_fail`, `signout`, `customer_create`, `login_off`, `login_on`, `invite_resend`, `receipt_add` and `receipt_delete`, each admin write with the administrator's `sub`. No API Gateway or Amplify access log is kept.

**Deploy files.** The bucket `site-artifacts-<account ID>` holds the packaged function code, and its objects expire after 30 days. A run's `release` artifact on GitHub is kept 30 days.

## Security controls

| Threat | Controls |
|---|---|
| Reading another customer's data | The identity comes only from the server-side session, never from the address or the body. Customer routes read only the partition `CUSTOMER#{the session's customerId}`, and a receipt of another customer gets the same answer as a missing one. S3 keys come only from stored records. Each function's IAM role names the partitions it may touch (`dynamodb:LeadingKeys`), inside the permissions boundary `site-app-boundary`. `api/test/handlers/` proves the rules with the real handlers. |
| One application attacking another | Each application has its own host, so the browser's same-origin policy keeps their pages, storage and scripts apart. The site has `connect-src 'none'` and is not in the API's CORS list. Each role's routes accept only its own app's origin, and each app has its own session cookie. |
| Stealing a session | No token ever reaches the browser: the API is the OAuth client (a backend for frontend). The session cookies `__Host-Http-customer-session` and `__Host-Http-admin-session` are `SameSite=Strict` with a `Max-Age` of 8 hours. The sign-in cookies `__Host-Http-customer-login` and `__Host-Http-admin-login` are `SameSite=Lax` with `Max-Age=600`, so that the browser sends them on the top-level GET redirect to the callback whatever document triggers it; a `Strict` cookie is held back when that navigation comes from a cross-site document ([RFC 6265bis, "Strict" and "Lax" enforcement](https://datatracker.ietf.org/doc/html/draft-ietf-httpbis-rfc6265bis#section-5.6.7.1)). Both kinds are `Secure`, `HttpOnly`, `Path=/` and host-only on the API host. Pages show user data only through `textContent`, and `test/html-sinks.test.ts` refuses HTML sinks in the page scripts. |
| Script injection | Every page has a Content Security Policy: `default-src 'self'`, `base-uri 'none'`, `object-src 'none'`, `form-action 'none'`, scripts and styles only from the page's origin or by hash, and `connect-src` only to the environment's API on the apps. Every HTTPS answer of the three apps, msp-prod's `www` 301 aside (see "The Amplify apps" below), and every answer of the functions has `frame-ancestors 'none'` and `X-Frame-Options: DENY`. No third-party script. |
| Cross-site request forgery | Every fetch route needs the header `X-Portal-Request: 1`, which makes the browser ask first through CORS, and CORS allows only the two app origins. `Origin` must be the route's own app origin, and `Sec-Fetch-Site` must be `same-site` when it is sent. `SameSite=Strict` is only a second layer, because every subdomain of the shop's domain is the same site ([OWASP, CSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)). |
| msp-dev reaching msp-prod | Separate accounts, pools, tables, buckets and roles. The cookies are host-only, so a msp-dev cookie never goes to the msp-prod API, and each API accepts only its own environment's app origins. |
| A look-alike sign-in page | Sign-in is only on the shop's own sign-in hosts, with TLS 1.2 or later; the apps never ask for a password. |
| Guessing passwords | Passwords go only to managed login. No self sign-up, and Cognito does not reveal whether an email exists (`PreventUserExistenceErrors`): "Forgot your password?" answers an active customer and an unknown address alike, and only an invited customer who has never signed in can be told apart, by Cognito's different message after a wrong code. Customer passwords are at least 15 characters with no other rule; staff passwords at least 8 characters, plus an authenticator code at every sign-in. |
| Taking over the administrator | A pool of its own with authenticator (TOTP) codes required, `prompt=login` on every sign-in, an active `ADMIN#` record checked on every request, 30 minutes idle and 8 hours at most. One DynamoDB update cuts an administrator off. |
| A file that is not a PDF | The API does not trust the Content-Type. It checks the size (at most 4,000,000 bytes), `%PDF-` at byte 0 and `%%EOF` in the last 1,024 bytes. Three layers stop a file that is too large: the page refuses a larger file before sending it, the function answers a larger body with 400 `too_large`, and a body whose base64 text no longer fits Lambda's 6 MB request, from about 4.7 MB, never reaches the function: API Gateway answers it itself, with 413 `{"message":"Request Entity Too Large"}`. A PDF is served only from S3's own host, never from an app or the API, so a hostile PDF cannot run on an app's origin. |
| Upload abuse | Only an administrator session can upload. `If-None-Match: *` stops an overwrite, the upload route has its own throttle, and no function may delete an object version. |
| Leaked links | A file link is useless without a session, a presigned GET lasts 300 seconds, no presigned URL is logged, and a temporary password expires after 7 days. |
| Losing data through a template change | The table, the bucket and the two pools have fixed names, `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`. The stack policy `infra/stack-policy.json` denies replacing or deleting them, and the deploy role cannot change it. |
| A compromised deploy or dependency | The deploy jobs install and run no package code. GitHub signs in to AWS through OpenID Connect, and each account trusts only the GitHub environment of its own name in this repository. The CloudFormation role `site-cfn` may create roles only inside `site-app-boundary`. Actions are pinned to commit SHAs, packages to exact versions. |
| Calling the API around its domain | The default `execute-api` endpoint is off: its name still resolves, but it answers only API Gateway's 404, so only the API host reaches the functions. |
| Floods | No firewall: it is a paid resource. The API allows 5 requests a second with bursts of 10, and the upload route and each catch-all route 1 and 2, shared by every caller ([API Gateway, throttling](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html)). The default settings "apply to all routes unless overridden by the `RouteSettings` property for certain routes", and those seven routes have their own ([AWS SAM, AWS::Serverless::HttpApi](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-resource-httpapi.html)). A throttled call shows the page's failure notice, and a failed load offers "Try again". The alarms below mail the alert address. |

Strict-Transport-Security is `max-age=31536000; includeSubDomains` on every HTTPS answer of the three apps, msp-prod's `www` 301 aside (see "The Amplify apps" below), and on every answer of the functions, and every answer of the functions is `Cache-Control: no-store`, as the OWASP REST Security Cheat Sheet asks of "all API responses that may be consumed by browser clients" ([OWASP, REST security headers](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html#security-headers)). A `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `HEAD` request that matches no route goes through the catch-all route of its method to the `auth` function, which answers it 404 `not_found` with the functions' headers, the same answer as a missing item. API Gateway itself answers the rest, without the functions' headers: every CORS preflight, because "API Gateway automatically sends a response to preflight OPTIONS requests, even if there isn't an OPTIONS route configured for your API" ([API Gateway, CORS for HTTP APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html)) and no route takes an `OPTIONS` request; a request of any other method, which no route takes either, since "If no routes match a request, API Gateway returns `{"message":"Not Found"}` to the client" ([API Gateway, routing API requests](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-routes.html#http-api-develop-routes.evaluation)); the root path `/`, which is no child resource of the greedy path `/{proxy+}` ("A *greedy path variable* catches all child resources of a route", [API Gateway, routes for HTTP APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-routes.html)), with the same 404 `{"message":"Not Found"}` (that the greedy path leaves the root out is not stated outright, and is checked on msp-dev with a request to `/`); an oversized body with 413; a throttled request with 429 `{"message":"Too Many Requests"}`; and a request whose call to the function fails with 500 `{"message":"Internal Server Error"}` ([API Gateway, troubleshooting Lambda integrations](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-troubleshooting-lambda.html)). That is a limit of HTTP APIs, which have no custom gateway responses ([API Gateway, choosing between REST APIs and HTTP APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-vs-rest.html)).

## Commands

Run these from the project root. They need Node 24 and pnpm 12.15.0, the version the `packageManager` field in `package.json` names. `SITE_ENV` picks the environment, `msp-prod` when it is not set; `SITE_APP` picks the application, `site`, `portal` or `admin`, `site` when it is not set.

| Command | What it does |
|---|---|
| `pnpm install` | Installs the exact versions in `pnpm-lock.yaml`. |
| `pnpm dev` | Starts the development server for `SITE_APP`. |
| `pnpm build` | Builds the site, the customer app and the admin app for `SITE_ENV` into `dist/site/`, `dist/portal/` and `dist/admin/`. `pnpm build:site`, `build:portal` and `build:admin` build one. |
| `pnpm preview` | Serves the build of `SITE_APP` on port 4321 (`--port` changes it). |
| `pnpm check` | Type-checks the project with `astro check`, and the API with `tsc -p api --noEmit`. |
| `pnpm test` | Runs the Vitest suite: the project `built` over the three builds, which `test/global-setup.ts` makes in a temporary folder, and the project `unit` over everything else, the templates included. |
| `pnpm test:coverage` | The same with coverage, which must be 100 percent. `COVERAGE_INCLUDE`, a comma-separated list of paths, narrows what is measured for a check of a few files. |
| `pnpm validate` | Checks every page under `dist/` with [html-validate](https://html-validate.org) 11.21.1 and the settings in `.htmlvalidate.json`. Run it after `pnpm build`. |
| `pnpm render` | Writes the five stack templates of each environment to `infra/build/<env>/`. |
| `pnpm test:e2e` | Runs the browser tests with Playwright in Chromium and WebKit, at 390 by 844 and 1280 by 800, against the three builds served by `e2e/serve.mjs` on ports 4321, 4322 and 4323. Run it after `pnpm build`. |
| `pnpm test:contract` | Tests the DynamoDB store against DynamoDB local at `DYNAMODB_ENDPOINT`. |
| `pnpm --filter api build` | Bundles the three functions into `api/dist/auth/`, `api/dist/customer/` and `api/dist/admin/`. |
| `pnpm --filter api test:coverage` | Runs the API's unit and handler tests with 100 percent coverage. |
| `node infra/scripts/handler-permissions.ts <path to CloudformationSchema.zip>` | Rewrites `infra/permissions/handler-permissions.json`, the actions `site-cfn` needs for each resource type of `site-app`, from CloudFormation's published resource schemas. |

Every Astro script sets `ASTRO_TELEMETRY_DISABLED=1`, so Astro sends no usage data. Dependencies are pinned to exact versions (`saveExact` in `pnpm-workspace.yaml`), a release must be 7 days old before pnpm installs it (`minimumReleaseAge`), and `pnpm-workspace.yaml` names the only package allowed to run an install script. With `TEST_DIST_DIR` set, the tests use the builds in that folder instead of building their own, and with `TEST_INFRA_DIR` set, the template tests read the rendered templates there; the pipeline sets both, so the tested files are the shipped files. With `TEST_WORKFLOW_FILE` set, `test/workflow.test.ts` reads that copy of the deploy workflow instead of `.github/workflows/deploy.yml`, so a deliberately broken copy can be shown to fail.

## Where things live

| Path | Holds |
|---|---|
| `astro.config.mjs` | The Astro settings: the address of the build's application, its source, public and output folders (`appPaths` in `src/lib/site-app.ts`), the inlined stylesheets and the Content Security Policy. |
| `infra/env/` | The environment files. |
| `src/lib/site-env.ts` | Reads and checks the environment files. |
| `src/lib/site-app.ts` | The three application names, each one's host and its folders. |
| `src/lib/origins.ts` | The four origins of an environment: the site, the customer app, the admin app and the API. |
| `src/lib/build-env.ts` | The environment and application of the running build, from `SITE_ENV` and `SITE_APP`. |
| `src/data/business.ts` | Every business fact: the name, the legal name, the headline, the description, the lede, the specialty, the area, the vehicle classes, the makes, the services, the steps, the hours, the phone, the email, the address and the trademark notice. |
| `src/data/options.ts` | The two switches: the customer login and the two photos. |
| `src/data/sections.ts` | The four page sections of the site: the anchor, the menu label and the heading of each. |
| `src/lib/links.ts` | The `tel:`, `mailto:` and Google Maps directions links, `sitePathHref` for a link to a page of the site, and `portalHref` for the customer app's root. |
| `src/lib/address.ts`, `src/lib/hours.ts`, `src/lib/text.ts`, `src/lib/photo.ts`, `src/lib/structuredData.ts` | The address on one line; times and the words for the open days; lists, capitals and whole parts in running text; the photo checks and widths; the site's JSON-LD. |
| `src/lib/format.ts` | Receipt dates and sizes as the apps show them, and the date input's value. |
| `src/layouts/Page.astro` | The site's document shell: the head, the skip link, the header, the slot for `main`, the footer and the scripts. |
| `src/layouts/AppPage.astro` | The app shell of every page of both apps: the head, the skip link, the phone's bar, the drawer, the sidebar and `main`. |
| `src/components/` | The site's header, footer, menu script, opening hours, photo, whole words, vehicle drawings and service icons, and `Icon.astro`, the interface icons both use. |
| `src/pages/` | The site's home page and 404 page. |
| `src/apps/portal/pages/` | The customer app: the receipts at `/`, `/signed-out/`, `/signed-out/no-access/` and the 404 page. |
| `src/apps/admin/pages/` | The admin app: the customer list at `/`, one customer at `/customer/?id=…`, `/signed-out/`, `/signed-out/no-access/` and the 404 page. |
| `src/scripts/` | The browser scripts: the site's menu (`menu.ts`), the app shell (`app-shell.ts`), the API client and the session line (`api.ts`), and one script per app page (`portal.ts`, `admin.ts`, `admin-customer.ts`, `signed-out.ts`). `src/scripts/entry/` holds the module each page loads, and `no-js.mjs` the inline script that marks a page as scripted. |
| `src/styles/site.css`, `src/styles/app.css` | The site's stylesheet, which the apps use too, and the apps' own, loaded after it. |
| `src/assets/makes/*.svg` | The eight make logos, one file per make, named by the make's id. |
| `public/`, `public-app/` | The favicon and `robots.txt` of the site, and the same two files for the apps. |
| `api/src/` | The API: `routes.ts`, `contract.ts` (the request and answer types the pages share), `config.ts`, `handlers/`, `entry/` (one Lambda entry per function) and `lib/` (sessions, cookies and headers, sign-in, authorization, validation, PDFs, files, the store, users and the log). |
| `api/test/` | The API's unit tests, the handler and authorization tests with in-memory fakes, the DynamoDB contract tests and their fixtures. |
| `infra/*.yaml` | The five stack templates, with `@@KEY@@` render tokens. |
| `infra/lib/render.ts`, `infra/render.ts` | The render and its command. |
| `infra/stack-policy.json` | The stack policy of `site-app`. |
| `infra/branding/` | The settings of the sign-in pages, and the read of Cognito's defaults they are copied from. |
| `infra/test/` | The template and render tests, and their fixture environments. |
| `test/` | The tests of the built pages, the libraries, the page scripts and the single source; `test/global-setup.ts` makes the builds they read. |
| `e2e/` | The browser tests, one folder per application, their fixtures (a fake API among them) and `serve.mjs`, which answers as Amplify does, apart from the 301 that Amplify sends first to a missing page address without its trailing slash. |
| `.github/workflows/deploy.yml` | The pipeline. |
| `.github/dependabot.yml` | Weekly version updates for GitHub Actions and npm, each release 7 days old at least. |
| `DESIGN.md` | The visual system of the site and the apps. |

## Changing a fact

Edit `src/data/business.ts`. Every page of the three applications, their titles, the site's meta description, header, footer and structured data, the app shell, the invitation mails and the help entry read from it. Run `pnpm test` and `pnpm build` after the change.

Each business fact is written there and nowhere else. `test/single-source.test.ts` fails if another file under `src/` or `public/` spells one out: the name and the legal name; the phone number; the email; the street; the city, ZIP code and state name; the specialty; the area; the make names; the service names, the headline and the service lines; the steps; the lede; the trademark notice; the opening times; the day names; and the after-hours drop-off. The one exception is the words for the open days ("seven days a week"), which `src/lib/hours.ts` builds from the days in the data and is the only file allowed to write. The test also fails if a string in the data outside `hours` restates the hours, and if the shop's domain appears in the site, the API or the templates other than after an "@", inside an email address.

A make's name is written only in the data file. Its id, the name in lowercase with spaces as hyphens (`mercedes-benz`), names the logo file, `src/assets/makes/{id}.svg`, and the CSS class `.make-{id}`; the test checks that every id is its name's slug, that there is exactly one logo file per make, and that no logo file carries a make's name in any letter case. A make added without its logo file stops the build with "No logo file for the make …".

The hours are `business.hours`: the open days in week order, and the opening and closing times as `HH:MM` on the 24-hour clock. If the shop closes a day, `days` becomes the open days, and every sentence that names them follows. The legal name is kept in the data file, and the pages do not show it.

## The two switches

`src/data/options.ts` holds what the owner switches on. Each switch is set there and nowhere else, and while it is off (`false` or `null`) the pages show its off state. Both are off in this build, and `test/single-source.test.ts` checks that they are.

- **The customer login.** Set `customerLogin` to `true`. A "Customer login" link then appears last in the site's header menu, with a person icon, and last in its footer menu, on both pages. It leads to the customer app's root of the build's environment (`portalHref` in `src/lib/links.ts`). While it is `false`, nothing about the login renders on the site.
- **The photos.** Each of the two slots, `photos.opening` and `photos.location`, takes `{ image, alt }`:
  1. Create the folder `src/assets/photos/`, which this build does not have, and put the photo in it (for example as `opening.jpg` or `location.jpg`): JPEG or PNG, landscape, at least 2400 by 1600 pixels, with the subject inside the middle 60 percent of the frame, because the crops run from about 0.9:1 to 16:9.
  2. Import it in `src/data/options.ts` and set `image` to it and `alt` to a short sentence that says what the photo shows, such as "A shuttle van on a lift in the service bay." The alternative text does not start with "Photo of", "Image of" or "Picture of".
  3. Build. `src/lib/photo.ts` stops the build with a message that names the slot when the photo is portrait, smaller than 2400 by 1600, or has empty alternative text or text that starts by saying it is an image.

  `Photo.astro` writes AVIF and WebP at 640, 960, 1,280, 1,600, 1,920 and 2,400 pixels wide, with a fallback in the photo's own format. The opening's photo loads at once with high priority, because it is the largest element of the first screen; the location's photo loads lazily. A slot without a photo shows its designed no-photo layout, never a placeholder. `src/assets/` holds only the logos and the photos `src/data/options.ts` imports.

## The site's page

The site is one home page with a menu (Vehicles, Services, How it works, Location), a 404 page and `robots.txt`. It is static HTML with one inlined stylesheet, one inlined module script, one font file, the eight make logos and a favicon. Each page also carries a one-line inline script that marks the page as scripted, and the home page carries its structured data. The site ships no script file, so no app code is in its build.

- **Head.** The language is `en-US`. The title is "MSP Fleet Service | Fleet maintenance and repair in Bloomington, MN", and the meta description "Maintenance and repair for limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint Paul area. Open 6:00 AM to 9:00 PM, seven days a week." Then a canonical link to the site's address, `theme-color` `#000000`, the favicon, one font preload, and JSON-LD of type `AutoRepair`, following [Google's LocalBusiness documentation](https://developers.google.com/search/docs/appearance/structured-data/local-business). The JSON-LD carries what the page shows: the name, the description, the page's `url` (the same address as the canonical link), the phone in E.164 form, the email, the postal address and the opening hours as one `openingHoursSpecification` entry (the open days, `06:00:00` to `21:00:00`, in the `hh:mm:ss` format the documentation asks for). The canonical link and the `url` are built from `site` in `astro.config.mjs`, which reads the environment's site host. There are no Open Graph tags, no `robots` meta, and no `image`, `logo` or `geo` in the JSON-LD.
- **Landmarks.** The `header` is the banner and holds the navigation landmark "Main" at every width, with the panel open or closed. `main` holds five named regions: the opening, named by its `h1`, and the four sections, named by their `h2` headings. The `footer` is the contentinfo and holds the navigation landmark "Footer".
- **Headings.** `h1` "Fleet maintenance and repair"; `h2` "Vehicles we service" with an `h3` for each vehicle class and "Makes we service"; `h2` "Services" with an `h3` for each service; `h2` "How it works"; `h2` "Location and hours" with the `h3` headings Address, Hours, Phone and Email; and in the footer the `h2` headings Address, Contact, Hours and Menu. Nothing is deeper than `h3`.
- **Links.** Nineteen links, in this order, by accessible name:

  | # | Name | Goes to |
  |---|---|---|
  | 1 | Skip to main content | `#main` |
  | 2 | MSP Fleet Service | `/` |
  | 3–6 | Vehicles, Services, How it works, Location | `#vehicles`, `#services`, `#how-it-works`, `#location` |
  | 7, 8 | Call (651) 384-0011 (the header Call, the opening's Call) | `tel:+16513840011` |
  | 9, 10 | Get directions (the opening, the address fact) | the Google Maps directions link |
  | 11, 12 | (651) 384-0011; service@mspfleetservice.com (the facts) | `tel:`; `mailto:` |
  | 13–15 | Get directions; (651) 384-0011; service@mspfleetservice.com (the footer) | the same three |
  | 16–19 | Vehicles, Services, How it works, Location (the footer menu) | as 3–6 |

  With the customer login on, "Customer login" follows link 6 and link 19. The one button is the menu button. No link opens another window or carries `tabindex`, each link's name contains its visible text, and links with the same name always go to the same place. Icons are `aria-hidden`. The phone is a global `tel:` URI (RFC 3966). The email is a `mailto:` URI with the characters RFC 6068 reserves percent-encoded. Directions open `https://www.google.com/maps/dir/?api=1&destination=...` with the address URL-encoded, and the visitor's own location is the start. On the 404 page the menu links lead to `/#vehicles` and the other sections of the home page.
- **Lists.** The menu (4 links), the vehicle classes (3), the makes (8), the services (3), the steps (4, an `ol`, because their order is the information, each number real text in its step) and the footer menu (4). Below 70rem the closed panel is not rendered, so its list appears when the panel opens.
- **Hours.** The opening, the Hours fact and the footer state the hours in one sentence from `OpenHours.astro`, with the times in `time` elements, `datetime="06:00"` and `datetime="21:00"`. The after-hours drop-off note follows in the Hours fact and in the footer.
- **The 404 page.** `src/pages/404.astro` is written to `dist/site/404.html`: the same header and footer, the headline "Page not found", the sentence "There is no page at this address." and a link styled as a button, "Go to the home page". Its title is "Page not found | MSP Fleet Service"; it has no description, canonical link or JSON-LD. Every asset address is root-relative, so the page is styled at any depth. Amplify serves it with status 404 for any path that has no file.
- **Old app paths.** The site answers `/portal`, `/portal/…`, `/admin` and `/admin/…` with 301 to the same path on the customer app or the admin app, and `/signed-out` and `/signed-out/…` with 301 to the customer app's `/signed-out/…`, so an earlier invitation or bookmark still lands.
- **`robots.txt`.** Two lines, `User-agent: *` and `Allow: /`, which [Google's robots.txt guide](https://developers.google.com/search/docs/crawling-indexing/robots/create-robots-txt) describes as allowing the whole site to be crawled. There is no sitemap, so there is no `Sitemap:` line. The apps' `robots.txt` is the same, so a crawler can read their `noindex` ([Google, block indexing](https://developers.google.com/search/docs/crawling-indexing/block-indexing)).

The site has no analytics, embeds, map or cookie banner, and it sets no cookies.

## The logos

The makes are shown as their logos. Each file comes from Wikimedia Commons:

| Make | Source page | License on Commons | Trademark tag on Commons |
|---|---|---|---|
| Ford | https://commons.wikimedia.org/wiki/File:Ford_logo_flat.svg | Public domain | Yes |
| Chevrolet | https://commons.wikimedia.org/wiki/File:Chevrolet-logo.svg | Public domain | Yes |
| Cadillac | https://commons.wikimedia.org/wiki/File:Cadillac_Logo_2021.svg | Public domain (below the threshold of originality) | No tag on the Commons page |
| Mercedes-Benz | https://commons.wikimedia.org/wiki/File:Mercedes-Benz_Star_2022.svg | Public domain | Yes |
| Dodge | https://commons.wikimedia.org/wiki/File:Dodge_black_logo.svg | Public domain | Yes |
| Ram | https://commons.wikimedia.org/wiki/File:Ram_Trucks_2025_wordmark.svg | Public domain | Yes |
| GMC | https://commons.wikimedia.org/wiki/File:GMC-Logo.svg | Public domain | Yes |
| Volvo | https://commons.wikimedia.org/wiki/File:Volvo-Iron-Mark-Black.svg | Public domain | Yes |

Public domain on Commons covers copyright only. The names and logos remain their owners' trademarks, and the footer says so: "Manufacturer names and logos are trademarks of their owners. MSP Fleet Service is an independent repair shop and is not affiliated with these manufacturers." The logos keep their own colors and are shown unaltered.

- **Optimization.** The files were optimized with SVGO 4.1.0, the copy Astro installs. Comments, metadata, editor data, titles and descriptions and the root's `class`, `id`, `version`, `x` and `y` were stripped, and the default preset ran at five decimals with every plugin that moves geometry turned off: `mergePaths`, `convertPathData`, `convertTransform`, `collapseGroups`, `moveGroupAttrsToElems`, `convertShapeToPath`, `removeHiddenElems`, `cleanupNumericValues`, `removeUselessStrokeAndFill`, `removeUnknownsAndDefaults`, `convertColors` and `inlineStyles`. Each of those changed edge pixels, so none ran. `chevrolet.svg` carries a `viewBox` the Commons file lacks, so it scales; every other file keeps its source geometry.
- **Verifying a replacement.** A replacement passes only when its original and its optimized copy, drawn at 1×, 2×, 3× and 8× of the largest box the page draws it in, in Chromium and WebKit, differ in no pixel. The shipped files pass that comparison in all 64 cases. The comparison script is not in the repository.
- **Size limits.** `test/single-source.test.ts` allows no file over 112,000 bytes, Chevrolet at most 34,000, every other make except GMC at most 11,000, and the eight together at most 180,000 bytes. GMC is the heavy one (110,707 bytes): its chrome effect is drawn with many gradients, and making it lighter would mean redrawing it. The test also refuses a script, a style element, a foreign object, an embedded image or any `href` that leaves the file.
- **On the page.** Each logo is an `img` whose alternative text is the make's name, with the `width` and `height` Astro reads from the file, `loading="lazy"` and `decoding="async"`. Astro writes each file unchanged under `/_astro/`.

## The font

The one family is Archivo, from `@fontsource-variable/archivo` 5.3.0, pinned exactly. The site and the apps ship one file, `archivo-latin-wdth-normal.woff2` (90,104 bytes), which holds the Latin subset with both axes, weight 100–900 and width 62–125 percent. The stylesheet's `@font-face` and the preload in `Page.astro` and `AppPage.astro` name the same hashed file, and the face uses `font-display: swap`. Archivo is licensed under the SIL Open Font License 1.1, as the package's `LICENSE` file states.

## The stacks

Each account has five CloudFormation stacks in `us-east-1`. The templates in `infra/` carry `@@KEY@@` tokens, and `pnpm render` writes the deployable copy of each to `infra/build/<env>/<name>.yaml` (`bootstrap`, `identity`, `app`, `domain` and `login`). The templates have no parameters: every value that differs between the environments is rendered from the environment files. `infra/build/` is not committed.

| Stack | Template | Made | Holds |
|---|---|---|---|
| `site-bootstrap` | `infra/bootstrap.yaml` | By hand, once per account | GitHub's OpenID Connect provider; the deploy role `site-deploy`, which may change `site-app` only through change sets with `site-cfn` and cannot change the stack policy or delete the stack; the CloudFormation role `site-cfn`; the permissions boundary `site-app-boundary`; the bucket `site-artifacts-<account ID>`; the topic `site-alerts` with the alert address. Outputs `DeployRoleArn`, `CfnRoleArn`, `ArtifactsBucket` and `AlertTopicArn`. |
| `site-identity` | `infra/identity.yaml` | By hand, before `site-app` | `Certificate` for the site host, the `www` host in msp-prod, and the API host; `PortalCertificate` for the customer app and the customer sign-in host; `AdminCertificate` for the admin app and the staff sign-in host; the SES identity of the mail domain with Easy DKIM, and in msp-dev one identity per test address. No wildcard, so the two accounts' certificates never overlap. |
| `site-app` | `infra/app.yaml` (AWS SAM) | By hand the first time, then by the pipeline | The table, the receipts bucket, the pools `site-customers` and `site-admins` with their clients and managed login branding, the HTTP API on the API host, the functions `site-app-auth`, `site-app-customer` and `site-app-admin` (Node.js 24, arm64, 512 MB, 10 seconds) with their roles and log groups, the Amplify apps `site`, `portal` and `admin` with their `main` branches, rules and headers, and the four alarms. Outputs `AppId`, `PortalAppId`, `AdminAppId`, `DefaultDomain`, `CustomerUserPoolId`, `AdminUserPoolId` and `HttpApiId`. |
| `site-domain` | `infra/domain.yaml` | By hand, after `site-app` | The three Amplify domain associations, each app's own host with its certificate from `site-identity`. A host can belong to one app only. |
| `site-login` | `infra/login.yaml` | By hand, once both app hosts resolve | The custom sign-in domain of each pool (managed login version 2, TLS 1.2 or later). Outputs `CustomerLoginTarget` and `AdminLoginTarget`, the CloudFront names the sign-in hosts point to. Cognito needs a custom domain's parent to resolve, so these come one step after the app hosts. |

**The Amplify apps.** Each is a manual-deploy app with no Git provider, no build settings and no environment variables, deployed from one ZIP. The site has the 301 rules of the old app paths, and in msp-prod the 301 from `www`, in front of its last rule; the two apps have only that last rule. Every HTTPS answer, a 301 or a 404 included, carries `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: strict-origin-when-cross-origin`, though whether msp-prod's `www` 301 carries them as well is not documented; the apps always add `X-Robots-Tag: noindex`, and the site adds it where the environment is not indexed. An `http://` address gets CloudFront's own 301 to `https://`, which carries none of these headers; HSTS has no place there, because a host must not send it over plain HTTP ([RFC 6797, section 7.2](https://www.rfc-editor.org/rfc/rfc6797#section-7.2)). Files under `_astro/` carry `Cache-Control: public, max-age=31536000, immutable`. An HTML page gets Amplify's default, `Cache-Control: public, max-age=0, s-maxage=31536000`, so a browser revalidates it at every load. Each deployment clears the edge cache, so once its job has succeeded a changed page shows at the next load; Amplify documents the clearing only for CI/CD deployments ([Amplify, caching](https://docs.aws.amazon.com/amplify/latest/userguide/caching.html)), and the manual deployments here clear it too.

**Missing pages.** The last rule of each app is `/<*>` → `/404.html` with status `404-200`, which the CloudFormation reference of Amplify's custom rule lists as "a 404 rewrite rule" ([AWS::Amplify::App CustomRule](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-amplify-app-customrule.html)). A path with no file then answers HTTP 404 with that app's own `/404.html` as its body, at the address asked for, never by a redirect to `/404.html`, on all three hosts, so a person sees the app's "Page not found" page and a crawler is told the page does not exist. A missing file such as `/no-such.png` gets that 404 at once; a missing page address without its trailing slash, such as `/no-such-page`, first gets Amplify's 301 to `/no-such-page/`. The rule leaves alone every path that has a file, the rules in front of it and the 301 that adds the slash to a folder's address (`/customer` to `/customer/` on the admin app). The other two choices answer worse: with status `404`, "a 404 redirect rule", Amplify answers with a 302 to `/404.html`, which then answers 200, so a missing page looks found and the address changes; with no rule, Amplify answers a bare 404 with an empty body. The answer to each of the three comes from a check on msp-dev, not from the documentation, which says what each status represents but not what it answers ([redirects](https://docs.aws.amazon.com/amplify/latest/userguide/redirects.html)). `e2e/serve.mjs` answers a missing path with the same 404 and page, without that 301, so the browser tests see the page Amplify serves.

**The user pools.** Both are on the Essentials tier, sign in by email, allow no self sign-up, send their mail through SES from the mail domain, recover a password by verified email only, and have deletion protection. The customer pool needs passwords of at least 15 characters and has no second factor; the staff pool needs at least 8 characters and an authenticator code. A temporary password lasts 7 days.

**The sign-in pages.** Managed login keeps Cognito's words and wears the shop's look, the same on both pools. A page on a sign-in host loads Cognito's own files from Cognito's `*.cloudfront.net` hosts and sets Cognito's own cookies on the sign-in host. The mark `public/favicon.svg`, the site's own icon, is the form logo and the only favicon. The settings are `infra/branding/settings.json`: Cognito's merged default settings, kept unchanged in `infra/branding/cognito-defaults.json` as `aws cognito-idp describe-managed-login-branding-by-client --return-merged-resources` read them for a client with Cognito's look, with only the primary button, the links, the focus ring and the light page ground set to the colors `DESIGN.md` names for them, the form logo switched on, and Cognito's own pictures switched off: the picture behind the form (the page ground is a plain color), the graphics on the form's steps and the ICO favicon. The header and the footer, with their pictures, are off in Cognito's defaults. The render writes both into the two branding resources of `site-app`, the mark in base64, and `infra/test/app-template.test.ts` compares the settings with the defaults key by key, checks that each of Cognito's default pictures is the shop's mark or switched off, and measures their contrast. A change to the look is a change to `infra/branding/settings.json` together with the list of changed settings in `infra/test/app-template.test.ts` (and the token in `DESIGN.md` if it is a new one), and a key Cognito adds is copied from a new read of the defaults.

**The alarms**, each to `site-alerts`, for 5 minutes at a time:

| Alarm | Fires at |
|---|---|
| `site-app-server-errors` | Any 500 that a function reports (the metric `ServerErrors`) |
| `site-app-api-5xx` | Any 5xx answer of the API |
| `site-app-api-flood` | 300 API requests or more |
| `site-app-site-bytes` | 100,000,000 bytes or more served by the site's app. The two apps have no such alarm. |

**The stack policy.** `infra/stack-policy.json` allows every update but denies `Update:Replace` and `Update:Delete` on `Table`, `ReceiptsBucket`, `CustomerUserPool` and `AdminUserPool`. An update that would replace one of them is refused and rolls back instead of losing data ([CloudFormation, protect stack resources](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/protect-stack-resources.html)).

## The pipeline

`.github/workflows/deploy.yml` runs on every push to `main` and can be started by hand (`gh workflow run deploy.yml --ref main`, or the repository's Actions tab). Every action is pinned to a commit SHA. The token may only read the repository's contents.

**`build`** has no AWS credentials. It builds and tests once and makes the one artifact both environments get:

1. Check out the code; set up Node 24 and pnpm; `pnpm install --frozen-lockfile`.
2. `pnpm check`, then `pnpm render`.
3. For msp-dev and then msp-prod: `pnpm build` and `pnpm validate`, then move `dist/` to `build/site/<env>/`.
4. `pnpm --filter api build`.
5. The tests over the shipped files: `pnpm test:coverage` with `TEST_DIST_DIR=build/site/msp-prod` and `TEST_INFRA_DIR=infra/build`, `pnpm test` for msp-dev the same way, then `pnpm --filter api test:coverage`.
6. `cfn-lint` 1.60.1 on the ten rendered templates.
7. `pnpm test:contract` against a DynamoDB local service container pinned by digest.
8. `pnpm test:e2e` in Chromium and WebKit, on the msp-prod builds. A failed run uploads its browser results.
9. Six ZIPs, `build/<app>-<env>.zip` for `site`, `portal` and `admin` in both environments, each holding the contents of its build folder. `build/SHA256SUMS` lists the ZIPs, `api/dist/` and `infra/build/`.
10. The artifact `release`, kept 30 days, with its digest in the job summary.

**`deploy-dev`** runs only on `main`, in the GitHub environment `msp-dev`, one at a time (concurrency group `deploy-msp-dev`). It checks out nothing and installs nothing:

1. Download `release` and check it with `sha256sum -c build/SHA256SUMS`.
2. Sign in to AWS through OpenID Connect with `vars.AWS_DEPLOY_ROLE_ARN`, then check that the account is `vars.AWS_ACCOUNT_ID` and the CLI is AWS CLI version 2.
3. `aws cloudformation package` to `vars.AWS_ARTIFACTS_BUCKET`, then `aws cloudformation deploy` of `site-app` with the role `vars.AWS_CFN_ROLE_ARN`. A failed update rolls back by itself.
4. Deploy the customer app (`PortalAppId`), then the admin app (`AdminAppId`), then the site (`AppId`): create an Amplify deployment, upload the ZIP (the upload address is masked and passed to `curl` on standard input, never in arguments), start it, and wait for `SUCCEED`, checking every 10 seconds for at most 15 minutes. The site goes last, so its redirects never point at an app that does not have the build yet.

**`deploy-prod`** follows `deploy-dev` with the same steps in the GitHub environment `msp-prod` (concurrency group `deploy-msp-prod`). It waits until the owner approves it in the run. Rejecting it fails the run and deploys nothing, and a job left unapproved for 30 days fails by itself ([GitHub, controlling deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments)). A newer pending `deploy-prod` replaces an older pending one, and each deploy job has its own concurrency group, so a `deploy-prod` that waits never holds up msp-dev ([GitHub, concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)).

**The GitHub environments**, which the owner sets in the repository settings:

| Setting | `msp-dev` | `msp-prod` |
|---|---|---|
| Deployment branches | Selected branches: `main` | Selected branches: `main` |
| Required reviewers | None | The owner's GitHub account, with "Prevent self-review" off |
| Variables | `AWS_ACCOUNT_ID` (896370295939), `AWS_DEPLOY_ROLE_ARN`, `AWS_CFN_ROLE_ARN` and `AWS_ARTIFACTS_BUCKET`, from the `site-bootstrap` outputs | The same names with the msp-prod values |

Only the owner approves a deployment, and no script or developer session calls GitHub's `pending_deployments` endpoint. That is a rule, not a control: a developer session holds `AdministratorAccess` on msp-prod.

## Runbooks

Every AWS command runs from the repository root in a developer session: `aws sso login --sso-session msp` signs in through IAM Identity Center as `developer@mspfleetservice.com`, and each command names `--profile msp-dev` or `--profile msp-prod` and `--region us-east-1`, written `<profile>` below. There is no IAM user and no access key. A stack's outputs show with `aws cloudformation describe-stacks --profile <profile> --region us-east-1 --stack-name <stack> --query 'Stacks[0].Outputs'`. A write to msp-prod by hand happens only while creating it or in a runbook for an incident in msp-prod; every code or template change reaches it through an approved `deploy-prod`.

### Creating an environment

Owner steps need the owner's own hands or word: `msp-mgmt`, a mailbox, Porkbun, the GitHub settings or an approval. The developer hands the owner each DNS record as a filled-in row of the table below.

1. Owner, once for the organization: in `msp-mgmt`, IAM console, **Root access management**, enable root credentials management and privileged root actions, then check that the member account has no root credentials ([IAM, centralize root access](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-enable-root-access.html)).
2. Developer: `pnpm render`, then `aws cloudformation deploy --profile <profile> --region us-east-1 --stack-name site-bootstrap --template-file infra/build/<env>/bootstrap.yaml --capabilities CAPABILITY_NAMED_IAM`. Owner: confirm the subscription mail that SNS sends to the alert address.
3. Developer: `aws cloudformation deploy --profile <profile> --region us-east-1 --stack-name site-identity --template-file infra/build/<env>/identity.yaml`, in the background, because it waits for DNS. Read each certificate's records with `aws acm describe-certificate --profile <profile> --region us-east-1 --certificate-arn <arn> --query 'Certificate.DomainValidationOptions[].ResourceRecord'` (the ARNs from `aws cloudformation describe-stack-resources --profile <profile> --region us-east-1 --stack-name site-identity`), and the DKIM tokens with `aws sesv2 get-email-identity --profile <profile> --region us-east-1 --email-identity <mail domain> --query DkimAttributes.Tokens`. Owner: add the validation and DKIM records. If the zone has a CAA record, add `0 issue "amazon.com"`. Leave the mail provider's MX, SPF and DKIM records and any DMARC record as they are.
4. Owner, in msp-dev: within 24 hours, open the verification mail SES sends to each test address and choose its link. In msp-prod: request SES production access in the SES console; the form asks how bounces and complaints are handled, and the answer is the account-level suppression list, checked whenever a customer reports a missing mail ([SES, production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)).
5. Developer: `aws service-quotas get-service-quota --profile <profile> --region us-east-1 --service-code amplify --quota-code L-1BED97F3 --query Quota.Value` must answer at least 3, the three Amplify apps; a younger account may hold fewer ([Amplify, quotas](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.html)). Raising it is an owner request.
6. Developer, once `site-identity` is complete: `pnpm --filter api build`, then `aws cloudformation package --profile <profile> --region us-east-1 --template-file infra/build/<env>/app.yaml --s3-bucket site-artifacts-<account ID> --s3-prefix site-app --output-template-file infra/build/<env>/packaged.yaml`, then `aws cloudformation deploy --profile <profile> --region us-east-1 --template-file infra/build/<env>/packaged.yaml --stack-name site-app --role-arn <CfnRoleArn> --capabilities CAPABILITY_NAMED_IAM --s3-bucket site-artifacts-<account ID> --s3-prefix site-app --disable-rollback`. If it stops in `CREATE_FAILED` because `site-cfn` lacks an action, add the action to `infra/bootstrap.yaml`, update `site-bootstrap` and run the same deploy again ([CloudFormation, stack failure options](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/stack-failure-options.html)). Hand the stack to the pipeline only after `CREATE_COMPLETE`.
7. Developer: `aws cloudformation set-stack-policy --profile <profile> --region us-east-1 --stack-name site-app --stack-policy-body file://infra/stack-policy.json`.
8. Owner: create or fill the GitHub environment of the account, with the variables from the `site-bootstrap` outputs.
9. Developer: `aws cloudformation deploy --profile <profile> --region us-east-1 --stack-name site-domain --template-file infra/build/<env>/domain.yaml --disable-rollback`, in the background. Read each app's target with `aws amplify get-domain-association --profile <profile> --region us-east-1 --app-id <app ID> --domain-name <host> --query 'domainAssociation.[domainStatus,subDomains[].dnsRecord]'`, and the API's with `aws apigatewayv2 get-domain-name --profile <profile> --region us-east-1 --domain-name <API host> --query 'DomainNameConfigurations[0].ApiGatewayDomainName' --output text`. Owner: add the site, `www`, API, customer app and admin app records. A host that served something else before keeps its old records written down, to put back if the host does not answer within an hour. If the customer app's or the admin app's association answers 400 with `The requested domain cannot be used by this AWS account`, an Amplify app in another account of the same Region uses or used that host, and the account has to prove it owns the domain; stop there. The owner adds the TXT record `_amplify-cross-account-ownership-proof-<account ID>.<host>` with the value `This domain is owned by <account ID>` and opens an AWS Support case with the host, the account ID, the Region and the record. Once Support confirms, the step is run again. The site's association in msp-prod also holds `www`, and Amplify verifies an association that holds a subdomain by itself ([Amplify, 400 error for cross-account domain association](https://docs.aws.amazon.com/amplify/latest/userguide/troubleshooting-custom-domains.html#cross-account-domain-association-400-error)).
10. Developer, once `dig +short <customer app host>` and `dig +short <admin app host>` answer with addresses and both associations show `AVAILABLE`: `aws cloudformation deploy --profile <profile> --region us-east-1 --stack-name site-login --template-file infra/build/<env>/login.yaml --disable-rollback`, then read `CustomerLoginTarget` and `AdminLoginTarget` from its outputs. If it stops in `CREATE_FAILED` because Cognito could not resolve a parent yet, retry once `dig` answers with `aws cloudformation update-stack --profile <profile> --region us-east-1 --stack-name site-login --use-previous-template --disable-rollback`; after `ROLLBACK_COMPLETE`, delete it and create it again, since it holds no data. Owner: add the two sign-in records.
11. Developer: wait until `aws cognito-idp describe-user-pool-domain --profile <profile> --region us-east-1 --domain <sign-in host> --query DomainDescription.Status` answers `ACTIVE` for both sign-in hosts. A custom domain can take up to an hour.
12. Developer: start the pipeline (`gh workflow run deploy.yml --ref main`), then make the first administrator (below).

The DNS records, at Porkbun, each with TTL 600. Host is the label only; Porkbun adds `mspfleetservice.com` ([Porkbun, DNS records](https://kb.porkbun.com/article/231-how-to-add-dns-records-on-porkbun)). Keep the validation and DKIM records for good, or certificate renewal and mail signing stop.

| Record | Type | Host in msp-dev | Host in msp-prod | Answer |
|---|---|---|---|---|
| Certificate validation, one per name | CNAME | `_<token>.dev`, `_<token>.api.dev`, `_<token>.portal.dev`, `_<token>.auth.portal.dev`, `_<token>.admin.dev`, `_<token>.auth.admin.dev` | `_<token>`, `_<token>.www`, `_<token>.api`, `_<token>.portal`, `_<token>.auth.portal`, `_<token>.admin`, `_<token>.auth.admin` | `_<value>.acm-validations.aws` |
| DKIM, three | CNAME | `<token>._domainkey.dev` | `<token>._domainkey` | `<token>.dkim.amazonses.com` |
| Site | CNAME in msp-dev, ALIAS in msp-prod | `dev` | (blank) | The site's `dnsRecord` target from Amplify |
| `www` | CNAME | none | `www` | The `www` `dnsRecord` target from Amplify |
| API | CNAME | `api.dev` | `api` | The API's regional name, `d-<id>.execute-api.us-east-1.amazonaws.com` |
| Customer app | CNAME | `portal.dev` | `portal` | The customer app's `dnsRecord` target |
| Admin app | CNAME | `admin.dev` | `admin` | The admin app's `dnsRecord` target |
| Customer sign-in | CNAME | `auth.portal.dev` | `auth.portal` | `CustomerLoginTarget`, a `*.cloudfront.net` name |
| Staff sign-in | CNAME | `auth.admin.dev` | `auth.admin` | `AdminLoginTarget` |

An ALIAS at the apex and CNAMEs below it are what Amplify documents for a DNS provider outside AWS ([Amplify, third-party DNS](https://docs.aws.amazon.com/amplify/latest/userguide/to-add-a-custom-domain-managed-by-a-third-party-dns-provider.html)). If Amplify reports a `certificateVerificationDNSRecord`, add it as well.

### The first administrator

Users are data, not infrastructure, so no template holds one, and no administrator address is written into the repository.

1. `aws cognito-idp admin-create-user --profile <profile> --region us-east-1 --user-pool-id <AdminUserPoolId> --username <admin email> --user-attributes Name=email,Value=<admin email> Name=email_verified,Value=true --desired-delivery-mediums EMAIL`.
2. Read the `sub` attribute from its output and write the record: `aws dynamodb put-item --profile <profile> --region us-east-1 --table-name site-data --condition-expression "attribute_not_exists(pk)" --item '{"pk":{"S":"ADMIN#<sub>"},"sk":{"S":"ADMIN"},"status":{"S":"active"},"sessionsValidAfter":{"N":"0"},"createdAt":{"S":"<ISO time>"}}'`.
3. The invitation arrives through SES. The administrator opens the admin app, which sends them to the staff sign-in, enters the email and the temporary password, chooses a password, then scans the authenticator QR code and enters a code. The callback finds the active record and opens the admin app.

msp-prod has one administrator, the shop administrator, by the owner's decision; the owner names the address. In msp-dev the administrators are test role addresses.

### Deploys and rollback

Push to `main`: msp-dev updates, and msp-prod waits for the owner's approval. Each run deploys the customer app, the admin app and then the site, all from the same tested build. To roll back, re-run the deploy job of the last good run, within 30 days of its first run: a re-run uses that run's commit and its own artifact, deploys all three apps of it, and for msp-prod waits for approval again ([GitHub, re-running jobs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)). Or revert the bad commit and push.

### A stuck stack

The pipeline cannot fix these, and the deploy role cannot delete the stack.

- `UPDATE_ROLLBACK_FAILED`: fix the cause, then `aws cloudformation continue-update-rollback --profile <profile> --region us-east-1 --stack-name site-app`.
- `ROLLBACK_COMPLETE`, which happens only after a failed create: only a delete works ([CloudFormation, stack events](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/view-stack-events.html)). Delete the stack. The table, the receipts bucket and the pools stay, because they are retained; to start from nothing, turn their deletion protection off and delete them, or import them into the stack made again. Then repeat step 6 of "Creating an environment".
- A protected resource that must be replaced on purpose: the developer deploys once by hand with `--stack-policy-during-update-body`, a temporary policy that allows that one change. The pipeline never does this. In msp-prod it needs the owner's word, because it can delete data.

### A lost authenticator

1. `aws cognito-idp admin-delete-software-token --profile <profile> --region us-east-1 --user-pool-id <AdminUserPoolId> --username <email>` ([Cognito, AdminDeleteSoftwareToken](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminDeleteSoftwareToken.html)).
2. End that administrator's open sessions without turning the login off: `aws dynamodb update-item --profile <profile> --region us-east-1 --table-name site-data --key '{"pk":{"S":"ADMIN#<sub>"},"sk":{"S":"ADMIN"}}' --update-expression "SET sessionsValidAfter = :t" --expression-attribute-values '{":t":{"N":"<epoch ms>"}}'`.
3. At the next sign-in, managed login asks the administrator to set up an authenticator again ([Cognito, MFA](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-mfa.html)). Until then no receipt can be uploaded: msp-prod has one administrator.

### Turning off a login

- **A customer:** on the customer's page in the admin app, choose "Turn off login" and confirm. The customer is shut out at its next request and cannot sign in; the receipts stay. "Turn login back on" allows sign-in again, and old sessions stay ended.
- **An administrator, at once:** `aws dynamodb update-item --profile <profile> --region us-east-1 --table-name site-data --key '{"pk":{"S":"ADMIN#<sub>"},"sk":{"S":"ADMIN"}}' --update-expression "SET #s = :d, sessionsValidAfter = :t" --expression-attribute-names '{"#s":"status"}' --expression-attribute-values '{":d":{"S":"disabled"},":t":{"N":"<epoch ms>"}}'`. Every open session of that administrator gets 401 at its next request. Then `aws cognito-idp admin-disable-user --profile <profile> --region us-east-1 --user-pool-id <AdminUserPoolId> --username <email>`.

### Restoring a deleted receipt

S3 keeps a deleted receipt's file for 30 days, but its record, the title and the date, is gone. The simple fix is to upload the receipt again from the shop's software. If the original is lost, the developer finds the delete marker with `aws s3api list-object-versions --profile <profile> --region us-east-1 --bucket site-receipts-<account ID> --prefix receipts/<customerId>/`, removes it with `aws s3api delete-object --profile <profile> --region us-east-1 --bucket site-receipts-<account ID> --key <key> --version-id <marker version>`, downloads the file, and the administrator uploads it again on the customer's page.

### Other backups

- **The table:** a point-in-time restore always makes another table ([DynamoDB, point-in-time recovery](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery_Howitworks.html)). Restore to `site-data-restore`, copy the needed items back into `site-data` with a one-off script in a developer session, check them, then delete the restored table.
- **The pools:** Cognito has no backup, and a rebuilt pool gives every user another `sub`. The table's customer list is the source of truth: after a rebuild, invite each customer again and rewrite each `LOGIN#` item with a one-off script. The stack policy prevents an accidental rebuild.

### Customer accounts

- **A customer's email changes, or was typed wrong:** `aws cognito-idp admin-update-user-attributes --profile <profile> --region us-east-1 --user-pool-id <CustomerUserPoolId> --username <old email> --user-attributes Name=email,Value=<address> Name=email_verified,Value=true`. Setting `email_verified` in the same call skips the verification mail ([Cognito, AdminUpdateUserAttributes](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminUpdateUserAttributes.html)). Then change `email` on the profile item. The `sub`, the link and the receipts stay. If the login still shows "Invited", also use "Send invitation again".
- **A customer did not get the invitation or a reset code:** a customer who has never signed in, whose login still shows "Invited", gets no reset code at all and needs "Send invitation again". Otherwise, check the suppression list: `aws sesv2 get-suppressed-destination --profile <profile> --region us-east-1 --email-address <address>`. An address on the suppression list gets no mail, with no error ([SES, suppression list](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list.html)). Once the customer confirms the address is good, remove it with `aws sesv2 delete-suppressed-destination --profile <profile> --region us-east-1 --email-address <address>` (the case must match), then send again. In msp-dev, also check that the address is one of the verified test addresses.
- **A customer forgets everything:** they call the shop, and the administrator reads the login email on the customer's page. A forgotten password is reset with "Forgot your password?". A lost mailbox needs the email change above first. A customer who never signed in gets "Send invitation again"; a temporary password lasts 7 days, and only the newest invitation's works: an earlier one gets Cognito's "Incorrect username or password."
- **Removing a customer for good:** turn the login off; delete each receipt on the customer's page; `aws cognito-idp admin-delete-user --profile <profile> --region us-east-1 --user-pool-id <CustomerUserPoolId> --username <email>`; delete the `PROFILE` and `LOGIN#` items with `aws dynamodb delete-item`. The file versions expire 30 days later; to remove them at once, delete the object versions under `receipts/<customerId>/` in a developer session. The shop's management software keeps the originals.
- **`partial_create`** in the log: delete the logged `sub` from the customer pool (`aws cognito-idp admin-delete-user` with that user), then add the customer again.

### Alarms

- **`site-app-api-flood`:** look at the API's `Count` metric. To stop all API traffic, set the stage default and the own settings of the upload route and the six catch-all routes to 0; a route's setting overrides the default, so all of them are needed: `aws apigatewayv2 update-stage --profile <profile> --region us-east-1 --api-id <HttpApiId> --stage-name '$default' --default-route-settings ThrottlingRateLimit=0,ThrottlingBurstLimit=0 --route-settings '{"POST /api/admin/customers/{customerId}/receipts":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0},"GET /{proxy+}":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0},"POST /{proxy+}":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0},"PUT /{proxy+}":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0},"PATCH /{proxy+}":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0},"DELETE /{proxy+}":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0},"HEAD /{proxy+}":{"ThrottlingRateLimit":0,"ThrottlingBurstLimit":0}}'`. The two apps are then down and the site stays up. When the flood ends, restore the template's values with the same command, 5 and 10 for the default and 1 and 2 for each of the seven routes, and confirm them with `aws apigatewayv2 get-stage --profile <profile> --region us-east-1 --api-id <HttpApiId> --stage-name '$default'`. A deploy does not restore them: a change set compares the template with the previous template, not with changes made outside CloudFormation ([CloudFormation, drift-aware change sets](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/drift-aware-change-sets.html)).
- **`site-app-site-bytes`:** look at the `BytesDownloaded` and `Requests` metrics of the site's app, and of `PortalAppId` and `AdminAppId` (dimension `App`). The one lever is a firewall, a paid resource, which needs the owner's word first. With it, in the console: create a web ACL in the Global (CloudFront) Region with one rate-based rule, then in the Amplify console choose **Hosting**, **Firewall**, and attach it as an existing AWS WAF configuration ([Amplify, firewall](https://docs.aws.amazon.com/amplify/latest/userguide/getting-started-using-waf.html)). No file in the repository changes. After each deploy while it is attached, check on the same page that it still is. When the flood ends, choose **Actions**, **Disassociate firewall**, then delete the web ACL.
- **`site-app-server-errors` or `site-app-api-5xx`:** read the functions' log groups for the `errorCode` and `errorName` of the failing requests.

### A sign-in page does not answer

`aws cognito-idp describe-user-pool-domain --profile <profile> --region us-east-1 --domain <sign-in host>` shows its `Status` ([Cognito, DomainDescriptionType](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DomainDescriptionType.html)). If it is `ACTIVE`, check at Porkbun that the sign-in host's CNAME still names `CustomerLoginTarget` or `AdminLoginTarget` of `site-login`, and that the app host above it still resolves.

### Upkeep

Dependabot opens version-update pull requests for GitHub Actions and npm every week ([Dependabot version updates](https://docs.github.com/en/code-security/dependabot/dependabot-version-updates/about-dependabot-version-updates)); the developer reviews and merges them. If Dependabot cannot read the lockfile, update the exact pins by hand after `pnpm outdated`. Whenever dependencies are updated, check the [Lambda Node.js runtimes page](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) for the runtime's deprecation, and move to the next supported `nodejs` runtime in one commit.

## Left out on purpose

Not built and not paid for: a vehicle list, repair status, any link to the shop's management software, quote or service forms, payments, messaging, self sign-up, profile editing by customers, more than one login per customer, uploads above 4 MB, malware scanning, and a firewall on the site, the apps, the API or the sign-in pages. The data model leaves room for vehicles and jobs under the same customer partition, and the `LOGIN#` link already allows several logins per customer.

## Design notes

[DESIGN.md](DESIGN.md) describes the visual system: the colors, the type, the layout and its breakpoints, the rules, the drawings and icons, the components of the site and the apps, their states and the motion. Some engineering choices behind it are explained here, because the code alone does not say why.

- **Each application has its own host.** A defect in one cannot read another's pages, storage or cookies, because the browser keeps origins apart ([OWASP ASVS, web frontend security](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x12-V3-Web-Frontend-Security.md)). Amplify's custom headers match URL paths only, so each host is its own Amplify app.
- **The API is the OAuth client.** The browser never holds a token: the API keeps the client secret, trades the code and gives the browser only an `HttpOnly` session cookie, as the IETF's guidance for browser-based apps recommends for a backend for frontend ([RFC 10017](https://datatracker.ietf.org/doc/rfc10017/)).
- **Sign-in stays on Cognito's pages.** The apps send people to managed login on the shop's own sign-in hosts, so passwords, resets, first passwords and authenticator set-up stay in Cognito's code, and people learn to type a password only on the shop's domain ([Cognito, using your own domain](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-add-custom-domain.html)).
- **The apps' pages send `noindex` twice.** The robots meta in `AppPage.astro` and the `X-Robots-Tag` header keep them out of search results, and their `robots.txt` still allows crawling so a crawler can read them ([Google, block indexing](https://developers.google.com/search/docs/crawling-indexing/block-indexing)).
- **The menu is a disclosure, not a menu widget.** Below 70rem the menu button opens and closes the panel as in the [WAI-ARIA APG disclosure navigation example](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/): a real `button` with `aria-expanded` and `aria-controls`. The panel holds ordinary site links, so it has no `role="menu"`, no arrow-key movement and no focus trap, which the APG keeps for application menus. Enter and Space toggle it, focus stays on the button when it opens, Escape closes it and returns focus to the button, focus that leaves the header closes it, following a link closes it, and crossing 70rem resets it to closed.
- **The button sits inside the `nav`.** The button and the panel it controls are both inside `nav[aria-label="Main"]`, as in the APG example and [GOV.UK's service navigation](https://design-system.service.gov.uk/components/service-navigation/), so the Main navigation landmark exists at every width, with the panel closed too.
- **The dim closes on `click`, on the header.** The dim over the page is the header's `::after`, so a tap on it targets the header itself. `src/scripts/menu.ts` closes the panel on `click`, not on `pointerdown`: the dim is still in place when the browser dispatches the click, so the tap never reaches the link under it. The listener sits on the header, not on the document, so the element a tap targets carries the listener: [Apple's Safari event handling guide](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/HandlingEvents/HandlingEvents.html) says that on iOS "If the user taps a nonclickable element, no events are generated", but it does not define clickable, and headless WebKit does not reproduce iOS, so this placement is an engineering choice, not a tested fact.
- **Menu links move to a section by script.** A link of the header menu or the footer menu to a section of the same page is handled by `src/scripts/menu.ts`: it puts the section's fragment in the address (once, however often the same link is pressed), moves focus to the section, and scrolls with `window.scrollTo` from where the page is to the section's top less the page's `scroll-padding-top`, gliding unless the visitor asked for reduced motion. The link's own jump went to the top of the page first on an iPhone and came down from there; desktop engines do not show that, so the cause is not established and the script's move is an engineering choice. The section takes `tabindex="-1"` to be focusable and loses it when focus leaves, as [GOV.UK Frontend's `setFocus`](https://github.com/alphagov/govuk-frontend/blob/main/packages/govuk-frontend/src/govuk/common/index.mjs) does; a focused section shows no focus ring, because it is not a control. Without script, and on the 404 page, the links are plain links.
- **A page that opens at a section lands there at once.** The stylesheet glides only while focus is in the page (`html:focus-within { scroll-behavior: smooth; }`, under `prefers-reduced-motion: no-preference`). A page opened at an address with a fragment, such as a menu link of the 404 page, has no focus yet, so it jumps to the section and stays on it while the font loads; a glide that started before the font arrived stopped short of the section in Chromium.
- **The header row wraps rather than shrinking the name.** From 70rem the name never shrinks and stays on one line, and the bar may wrap to the right (`flex-wrap: wrap; justify-content: flex-end`). When the row has no room, which happens only with the login link shown and wider text spacing ([WCAG 1.4.12](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html)), the Call, or the menu and the Call, moves to a second row at the right instead of overlapping the name.
- **The header is sticky only from 30rem tall, and not without script.** The [Reflow Understanding document](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) asks for sticky parts to become static at small sizes, and [technique C34](https://www.w3.org/WAI/WCAG22/Techniques/css/C34) turns stickiness on with a `min-height` media query, so the header sticks only when the viewport is at least 30rem tall. The page's `scroll-padding-top` is the header's height plus the top safe area plus 1rem, so an anchor jump or a focused element never ends under it ([WCAG 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)). The inline script in `Page.astro` swaps the `no-js` class for `js` before the first paint, as the [GOV.UK page template](https://design-system.service.gov.uk/styles/page-template/) does. Without script the class stays: the menu button is hidden, and below 70rem the links wrap in a row under the name and the header scrolls with the page, so the open links never cover the content. The apps' phone bar follows the same two rules.
- **The header Call keeps its number.** Below 37.5rem the header Call shows only the word Call. The number is visually hidden there, not removed, so the link's name is "Call (651) 384-0011" at every width and still begins with its visible word ([WCAG 2.5.3](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html)). The menu button's word "Menu" is hidden the same way below 25rem.
- **The apps' drawer is a modal dialog.** Below 40rem the "Menu" button opens the native `dialog` `#app-drawer` with `showModal()`, which keeps focus inside, makes the page behind it inert, starts on "Close menu" and closes on Escape ([WAI-ARIA APG, modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/); [HTML Standard, the dialog element](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element)). `src/scripts/app-shell.ts` moves the sidebar into the drawer while it is open and back when it closes, so the page has one sidebar and one navigation landmark. A tap on the dim or choosing a link closes it, as a modal navigation drawer does ([Material Design 3, navigation drawer](https://m3.material.io/components/navigation-drawer/guidelines)); "Sign out" is an action, so the drawer stays open while it reads "Signing out…".
- **The rail's tooltips follow WCAG 1.4.13.** From 40rem to 64rem each entry's words are a tooltip on hover and keyboard focus; the pointer can move onto it, and Escape hides it until focus or the pointer moves to another entry ([WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html)). Each entry's `aria-label` is its text, so its name holds while only its icon shows.
- **The help entry stays in one place.** The customer app's "Call" entry is in the same place on every page of the app, signed in or not ([WCAG 3.2.6](https://www.w3.org/WAI/WCAG22/Understanding/consistent-help.html)).
- **The photo `img` is absolutely positioned.** The layout sizes each photo's box, by a ratio or by the height of the text beside it, and the image fills the box with `object-fit: cover`. Because the image is out of the flow, a photo never sets its band's height, whatever its own size, and the band keeps the height its text gives it.
- **The one row of makes sets each logo's width.** From 72rem the eight logos are a flex row spread with `justify-content: space-between`, so the gaps between them are equal. A row item is as wide as its content, so a percentage `max-width` on the logo has nothing to resolve against, and the Mercedes-Benz and Volvo files, which carry only a `viewBox`, drew 0 px wide. Each logo is therefore `width: var(--logo-w)` with `object-fit: contain`, which keeps its ratio inside its box limit.
- **`role="list"`.** Safari does not expose a list as a list when its `list-style` is `none`, unless it is inside `nav` ([MDN on `list-style` and accessibility](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/list-style#accessibility)), so the styled lists outside `nav` (the bays, the makes, the services, the steps, the receipts and the apps' link lists) carry `role="list"`, and `.htmlvalidate.json` excludes `list` from html-validate's [`no-redundant-role`](https://html-validate.org/rules/no-redundant-role.html) rule.
- **Whole words in running text.** Line breaking allows a break after a hyphen and an en dash ([Unicode UAX #14](https://www.unicode.org/reports/tr14/)), so `src/components/Words.astro` wraps each hyphenated or dashed word in a span with `white-space: nowrap`. It stays plain inline text, not an inline block, so the sentence remains one run for assistive technology. "Saint Paul" is joined by a no-break space in the data, the state and the ZIP code by a no-break space in the markup, and `timeText` in `src/lib/hours.ts` writes a no-break space before AM or PM (some ICU data writes a narrow no-break space there; the function makes the output the same on every Node version).
- **The `tel` class and html-validate.** A phone link carries the class `tel`, which keeps the number on one line with `white-space: nowrap`. html-validate's [`tel-non-breaking`](https://html-validate.org/rules/tel-non-breaking.html) rule asks for no-break characters inside the number instead, which would change the link's text, so `.htmlvalidate.json` exempts the class `tel` from the rule.
- **`address` holds only the street address.** The HTML Living Standard allows no heading inside [`address`](https://html.spec.whatwg.org/multipage/sections.html#the-address-element), so the facts are plain blocks and only the street address, the shop's own contact information, is an `address` element, in the Location section and in the footer.
- **The options build.** The tests build the site a second time with both switches on. `test/astro.options.config.mjs` extends the shipped settings with a Vite plugin whose `resolveId` hands `test/fixtures/options.ts` to every import of `src/data/options.ts`, so the shipped settings and the shipped switches stay unchanged, and the test image never reaches `src/` or `dist/`.
