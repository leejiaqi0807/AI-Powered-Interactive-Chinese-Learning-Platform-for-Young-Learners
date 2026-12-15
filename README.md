# MandarinSpark

A desktop web app for beginners learning Mandarin. There are two roles: **learners** and **admins** (the MandarinSpark
team). Learners get a learning path with XP, ranks, streaks and badges, a level check and a personal learning plan, a
practice library (flashcards, listening, tracing, drag & drop, matching, typing and a mistakes review), an AI helper
(talk partner, Ask SparkBot, quick quiz and story generators, pronunciation and handwriting checks), themed
classes made by the MandarinSpark team, and notifications. Admins create and publish the classes and lessons, run the
learning path and practice library, answer support requests from Help, the learner inbox and class lessons, review
AI reports and settings, manage users and read analytics and the audit log. The
interface is available in English, Bahasa Melayu and Simplified Chinese, and every e-mail is written in its reader's
language: an account's preferred language (set at sign-up and kept current by the language switch), the inviting
admin's language for an admin invite, and for support's reply to a visitor the language of the Help page they wrote
from; English when none is known.

| Part       | Stack                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------- |
| `backend`  | Java 21, Spring Boot 3.5, Spring Security (JWT access token + rotating HttpOnly refresh cookie), JPA, Flyway, MySQL 8 |
| `frontend` | Vue 3, TypeScript, Vite, Pinia, vue-router, vue-i18n; Vitest unit tests, Playwright end-to-end tests |

The frontend calls the REST API under `/api/v1`; in development Vite proxies `/api/v1` to the backend.

## Prerequisites

- JDK 21 (the build enforces `[21, 22)`); Maven comes with the wrapper (`backend/mvnw`, `backend/mvnw.cmd`). On Unix, install `unzip` for the first run so the wrapper downloads the ZIP matching its pinned checksum.
- Node.js 22.18 or newer within 22.x (`frontend/package.json` requires `>=22.18 <23`).
- MySQL 8 with `utf8mb4`. Every profile connects to `DB_HOST` (default `localhost`) and `DB_PORT` (default **3307**).

## Backend profiles

All profiles apply the versioned Flyway migrations in `backend/src/main/resources/db/migration/` in order.
V2 adds the `IN_APP` delivery status for support replies and preserves existing delivery records. Hibernate
validates the mappings after migration. For a new installation, point `DB_NAME` at an empty database. Persistent profiles preserve
the data on restart. If Flyway reports a conflicting schema or checksum, keep that database intact and choose a
separate empty database for this installation.

| Profile | Database | Use |
| --- | --- | --- |
| *(none)* | `DB_NAME` (default `ai_chinese_learning`), credentials from `DB_USERNAME` and `DB_PASSWORD` | Base settings for every environment |
| `local` | Same database, user defaults to `aichinese_app` | Development on 127.0.0.1 with a development JWT secret |
| `demo` | `DEMO_DB_NAME` (default `ai_chinese_learning_demo`) | Rebuilds and seeds demo data on startup with external AI and email disabled |
| `test` | `TEST_DB_NAME` (default `ai_chinese_learning_test`) | Rebuilds the schema for each Spring test context |
| `prod` / `production` | Same as the base profile | Deployment with startup checks for unsafe settings |

**Use separate disposable databases for demo and tests.** These profiles create their database if missing and
drop its tables at startup. The reset checks the connected database name and refuses the persistent database,
MySQL system databases and production profiles.

`mvnw spring-boot:run` uses the `local` profile unless `-Dspring-boot.run.profiles=...` says otherwise.

## Running locally

The following SQL creates a database and a user matching the local defaults.

```sql
CREATE DATABASE ai_chinese_learning CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'aichinese_app'@'localhost' IDENTIFIED BY 'a-strong-password';
GRANT ALL PRIVILEGES ON ai_chinese_learning.* TO 'aichinese_app'@'localhost';
```

Backend (port 8080; Flyway creates the tables on first start):

```bash
cd backend
DB_PASSWORD=a-strong-password DEFAULT_ADMIN_EMAIL=admin@example.com DEFAULT_ADMIN_PASSWORD='Choose-A-Strong-1' ./mvnw spring-boot:run
```

On Windows, the packaged application also runs from directories with Chinese characters or spaces. From
`backend`, with your database credentials set in the environment, run these PowerShell commands:

```powershell
.\mvnw.cmd -DskipTests package
java -jar target/mandarinspark.jar --spring.profiles.active=local
```

Rebuild the jar after editing backend code. Use `--spring.profiles.active=demo` for the demo database.

Frontend (port 5174):

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5174. The default admin is created on start-up only when `DEFAULT_ADMIN_EMAIL` and
`DEFAULT_ADMIN_PASSWORD` are both set and no account with that e-mail exists yet.

### AI providers

Every AI feature gets its provider from **Admin › AI › Providers**: Ask SparkBot, Talk with Xiaomei, the quiz and story
generators, learning plans, the admin quiz draft, the handwriting check, the pronunciation check and the live video
call. Each feature uses either the **server default** (the `AI_*`, `TENCENT_SOE_*` and `TAVUS_DEPLOYMENT_ID`
configuration below), its own **custom** settings, or is switched **off**. Custom settings are a provider (`openai`,
`anthropic`, `deepseek` or `openai-compatible`; the handwriting check needs `openai` or `anthropic`), an optional API
base URL (empty means the provider's own endpoint; `openai-compatible` needs one), a model (empty means the provider's
default where it has one) and Claude's effort, plus the API key; the pronunciation check takes a Tencent SecretId,
SecretKey and AppID, and live video a Tavus deployment ID. A save takes effect on the next request on every backend
instance, without a restart. **Use these settings for all text features** copies one feature's custom settings to the
other text features (and to the handwriting check when the provider reads images); features switched off stay off. **Test
connection** sends a short prompt with the saved settings outside the learners' quota and the usage log (at most
`FORGOT_PASSWORD_REQUESTS_PER_WINDOW` tests per admin in 15 minutes).

Saved keys are encrypted in the database (AES-256-GCM, with a key derived from `JWT_SECRET`) and never shown again:
the page only shows the last four characters. Changing `JWT_SECRET` makes saved keys unreadable; the page then reports
the key as unreadable and an admin enters it again. Entering a different provider or base URL also asks for the key
again, so a saved key is only ever sent where it was entered for. `AI_ENABLE_REAL_PROVIDER` (on by default) is the
kill switch: when it is `false`, every AI feature is unavailable whatever is saved.

The server defaults are optional. For a local server default, copy `backend/config/application-local.yml.example` to
`backend/config/application-local.yml` (ignored by git); it keeps the master switch on
(`enable-real-provider: ${AI_ENABLE_REAL_PROVIDER:true}`). When running with the `local` profile from `backend`, that
file optionally imports `ai-local.properties` from `%LOCALAPPDATA%\MandarinSpark\credentials\` on Windows (or
`~/.config/MandarinSpark/credentials/` on macOS/Linux). To read the default key from a private file instead of setting
`AI_API_KEY`, configure `ai-local.properties`:

```properties
app.ai.api-key-file=/path/to/openai-api-key.txt
```

Save your OpenAI API key (the default provider) as the only line of that file. Every feature left on the server default
uses it. The running backend reads `app.ai.api-key-file` on each request. An explicitly configured `AI_API_KEY` takes
precedence over the file.

To make Claude the server default instead, create an API key in the [Claude Console](https://platform.claude.com/),
save it as the only line of its own file, and set the provider in `ai-local.properties` (leave `app.ai.api-base-url`
out, or set it to `https://api.anthropic.com`; the model defaults to `claude-opus-5-5`). Restart the backend after
changing the provider; a new key in the file takes effect on the next request.

```properties
app.ai.provider=anthropic
app.ai.model-name=claude-opus-5-5
app.ai.api-key-file=/path/to/anthropic-api-key.txt
```

### Live video with Xiaomei

In [Tavus PAL Maker](https://maker.tavus.io/), create a PAL with a stock face and set its language to Chinese (`zh`).
Publish an [Embed deployment](https://docs.tavus.io/sections/deployments/embed) and add the exact origin used to open
the app, such as `http://127.0.0.1:5174`, to its allowed origins. Then enter the public deployment ID in
**Admin › AI › Providers › Live call with Xiaomei** (Custom), or set it as the server default with the backend
environment variable `TAVUS_DEPLOYMENT_ID` (restart the backend). No frontend rebuild is needed: the frontend reads the
deployment from the public platform settings. With the ID set, the microphone in **Talk with Xiaomei** starts a Tavus
call in the avatar area. The call uses the selected scenario and updates the transcript on the right. Live calls use the
Tavus account's usage quota.

### Pronunciation and handwriting

- **Pronunciation.** Enable [Tencent Cloud Smart Oral Evaluation (New Age)](https://console.cloud.tencent.com/soenew).
  Enter the SecretId and SecretKey from [CAM API key management](https://console.cloud.tencent.com/cam/capi) and the
  numeric AppID on [Tencent Cloud Account Information](https://console.cloud.tencent.com/developer) in
  **Admin › AI › Providers** (Custom), or set them as the server default with `TENCENT_SOE_SECRET_ID`,
  `TENCENT_SOE_SECRET_KEY` and `TENCENT_SOE_APP_ID`. For a local server default, copy `backend/config/application-local.yml.example` to `backend/config/application-local.yml` and
  set `secret-id`, `secret-key` and `soe-app-id` under `app.ai.pronunciation`. Start the backend from `backend` with
  the local profile to load it.
  Install [FFmpeg](https://ffmpeg.org/download.html) on the backend machine. Keep it on `PATH` or set `AI_FFMPEG_PATH` to the
  executable. The backend decodes WebM, WAV and MP3 to 16 kHz, 16-bit mono PCM. Short clips use the service's
  [recorded-audio mode](https://cloud.tencent.com/document/product/1774/107497) with a single upload and sentence-level
  tone detection. Long targets use paragraph assessment. Clips over a minute are sent at playback speed, up to five minutes.
- **Handwriting.** Choose `openai` or `anthropic` with an image-capable model for the handwriting check in
  **Admin › AI › Providers** (or as the server default with `AI_PROVIDER` and `AI_API_KEY`). When a photo
  is readable, the model grades visible character correctness, strokes and proportions and suggests one change.
  When the photo is unclear, the student can retake it before a score is recorded.

Keep all credentials on the backend. The local profile can also read the server defaults from the private
`backend/config/application-local.yml`. If that file sets `app.ai.api-key` or `app.ai.enable-real-provider` directly,
its value replaces the placeholder in `application.yml`. To keep the environment override, use a placeholder, as the
example file does with `enable-real-provider: ${AI_ENABLE_REAL_PROVIDER:true}`. Files under
`src/main/resources` are packaged into the jar. Keep credentials outside that directory.
The endpoint `POST /api/v1/ai/practice-checks` takes the target and one file. Recent checks store the result without
keeping the audio or photo.

### Demo data

```bash
cd backend
DB_USERNAME=root DB_PASSWORD=... DEFAULT_ADMIN_EMAIL=admin@fyp.local DEFAULT_ADMIN_PASSWORD=... \
DEMO_STUDENT_PASSWORD=... ./mvnw spring-boot:run -Dspring-boot.run.profiles=demo
```

Four learners share `DEMO_STUDENT_PASSWORD` — `student@fyp.local` (Amira Hassan),
`chen.hao@fyp.local`, `zhang.yi@fyp.local` and `nur.aisyah@fyp.local`. The deactivated learner
`zhang.yuxi@fyp.local` cannot sign in. Use `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` for the admin.
The catalogue has eight published classes, one archived class (*Mandarin Foundations*, finished by Amira before it was
archived), and two admin drafts. Demo lesson video links open a YouTube search for the lesson topic. Learners can mark an external video as watched
after viewing it. Uploaded recordings record progress when playback ends. The learner page identifies the video it
showed so replacing it during playback leaves the new recording unwatched. Progress requests must include the displayed
`videoId` from the lesson response. A missing ID returns HTTP 400. If the video has been replaced, HTTP 409 tells the client to reload the lesson. Without
`DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` there is no admin, so demo support requests, admin notifications
and the audit log are skipped (learner notifications are still seeded).

## Configuration reference

The backend reads environment variables through Spring properties in `application.yml` and its profile-specific files.
For example, `JWT_SECRET` sets `app.security.jwt.secret` and `SMTP_HOST` sets `spring.mail.host`. These properties can
also be set directly. Vite reads the `VITE_` variables when the dev server starts or the frontend is built.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `localhost`, `3307`, `ai_chinese_learning` | MySQL server and database |
| `DB_CONNECTION_TIME_ZONE` | `%2B08:00` | URL-encoded fixed offset for MySQL `DATETIME(6)` storage and session timezone (`forceConnectionTimeZoneToSession=true`), decoupled from `APP_DEFAULT_TIME_ZONE`; changing it on an existing database requires migrating stored timestamps |
| `DB_USERNAME`, `DB_PASSWORD` | empty (`local`: `aichinese_app` / placeholder) | database credentials |
| `DB_SSL_MODE`, `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | `DISABLED` (`prod`: `REQUIRED`), `true` (`prod`: `false`) | MySQL transport encryption and key retrieval (`prod` refuses anything weaker than `REQUIRED`, `VERIFY_CA` or `VERIFY_IDENTITY`) |
| `DB_MAX_POOL_SIZE`, `DB_MIN_IDLE` | `30`, `2` | connection pool |
| `DEMO_DB_NAME` | `ai_chinese_learning_demo` | database of the `demo` profile |
| `JWT_SECRET` | none (`local`/`demo` have development values) | HMAC key for access tokens, the run ID and start time used by per-set hint limits, and signed adaptive level-check answers; also the source of the key that encrypts the AI keys saved in Admin › AI › Providers. Changing it signs everyone out, makes open lessons/sets ask to be reopened before the next hint, requires restarting any in-progress level check, and makes saved AI keys unreadable until an admin enters them again |
| `JWT_EXPIRATION`, `JWT_REFRESH_EXPIRATION` | `900000` (15 min), `604800000` (7 days) | token lifetimes in ms |
| `JWT_REFRESH_COOKIE_NAME`, `JWT_REFRESH_COOKIE_SECURE`, `JWT_REFRESH_COOKIE_SAME_SITE` | `mandarin_spark_refresh`, `false`, `Strict` | refresh-token cookie |
| `APP_CORS_ALLOWED_ORIGINS` | `http://localhost:5174,http://127.0.0.1:5174` outside production | comma-separated exact origins allowed to call the API with credentials |
| `APP_SECURITY_FORWARDED_TRUSTED_PROXIES` | empty | proxy IPs/CIDRs whose `X-Forwarded-For` is trusted (loopback always is); the resulting client address feeds the per-IP rate limits |
| `REGISTER_REQUESTS_PER_WINDOW`, `FORGOT_PASSWORD_REQUESTS_PER_WINDOW` | `100`, `10` | requests per 15-minute window: sign-ups per client IP; forgot-password requests per IP and per e-mail address. The first limit also caps sign-up confirmation links per IP, and sign-in attempts and session refreshes per IP at three times its value (every page load and every renewal of the 15-minute access token counts, so raise it when many learners share one address). The second limit also caps reset-password link checks and submissions (per IP), e-mail change links (per IP and new address) and their confirmations (per IP), admin invite links (per IP), Help page messages (per IP and address), learners' support requests (per account), learners' AI response reports (per account) and admins' AI provider connection tests (per account) |
| `APP_DEFAULT_TIME_ZONE` | `Asia/Singapore` | zone of the platform day (streaks, daily goals, plan weeks, the scheduled jobs below) |
| `APP_SCHEDULING_ENABLED` | `true` | background jobs: the admins' daily summary e-mail (from 8:00 platform time, once a day, when AI reports or support requests are waiting), the learners' daily-goal reminder (from 19:00, once a day) and the weekly mistakes reminder (Mondays from 10:00, at least 5 waiting); the tests switch them off |
| `DEFAULT_ADMIN_EMAIL`, `DEFAULT_ADMIN_PASSWORD` | empty | first admin account (see above) |
| `DEMO_STUDENT_PASSWORD` | `DemoStudent123!` | password of the demo learners (`demo` profile) |
| `UPLOAD_DIR`, `RECORDED_VIDEO_UPLOAD_DIR` | `./uploads`, `./uploads/recorded-videos` | file storage |
| `MAX_SUPPORT_SCREENSHOT_FILE_SIZE`, `MAX_AI_AUDIO_FILE_SIZE`, `MAX_AI_IMAGE_FILE_SIZE`, `MAX_VIDEO_FILE_SIZE`, `MAX_REQUEST_SIZE` | `5MB`, `10MB`, `10MB`, `200MB`, `201MB` | Screenshot, audio, image, video and whole-request limits. Set the whole-request limit above the largest file limit to allow for form fields and multipart headers. |
| `AI_ENABLE_REAL_PROVIDER` | `true` (`demo` and the tests: `false`) | kill switch of every real AI provider call: `false` makes every AI feature unavailable, whatever Admin › AI › Providers saved |
| `AI_PROVIDER`, `AI_API_BASE_URL`, `AI_API_KEY`, `AI_MODEL_NAME` | `openai`, the provider's own endpoint, empty, the provider's default model | Server default text and image provider, used by the features Admin › AI › Providers leaves on the server default. `openai` uses Responses for text and handwriting photos. `anthropic` uses Claude through the Anthropic Messages API for text and handwriting photos (an empty base URL means `https://api.anthropic.com`, given without `/v1`). An empty `AI_MODEL_NAME` means `gpt-5.6-luna` for `openai` and `claude-opus-5-5` for `anthropic`; `deepseek` and `openai-compatible` need one. `deepseek` and `openai-compatible` use text-only Chat Completions. An empty base URL means `https://api.deepseek.com` for `deepseek` and `https://api.openai.com/v1` for `openai`; `openai-compatible` has no endpoint of its own and needs `AI_API_BASE_URL` (without it the server default is unavailable). The base URL must be `https` (plain `http` only to localhost) without credentials, query or fragment. Locally, `app.ai.api-key-file` can also point to a file containing the API key (ignored when `AI_API_KEY` is set) |
| `AI_EFFORT` | `low` | Claude only: `low`, `medium`, `high`, `xhigh` or `max`, how much Claude thinks before answering; empty sends none (for models without the setting). Claude's thinking gets 4096 tokens on top of `AI_MAX_OUTPUT_TOKENS`. On models that support it, a declined request is retried server-side on Anthropic's recommended fallback model |
| `TENCENT_SOE_SECRET_ID`, `TENCENT_SOE_SECRET_KEY`, `TENCENT_SOE_APP_ID` | empty | server default of the Tencent Cloud New Age pronunciation assessment. Requires a CAM SecretId, SecretKey and numeric Tencent Cloud account AppID |
| `TAVUS_DEPLOYMENT_ID` | empty | server default public Tavus Embed deployment of the live video call in Talk with Xiaomei (1 to 100 letters, digits, `-` or `_`); the frontend reads the effective deployment from the public platform settings |
| `AI_FFMPEG_PATH` | `ffmpeg` | FFmpeg executable for decoding pronunciation uploads |
| `AI_TIMEOUT_SECONDS` | `30` (allowed 1–40) | provider response deadline in seconds. Pronunciation clips streamed at playback speed get their duration plus five seconds in addition to this deadline. Audio decoding has a separate 15-second timeout |
| `AI_MAX_OUTPUT_TOKENS`, `AI_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_DAY` | `1200` (allowed 1–4000), `10`, `100` (at least 1) | AI output size and limits per user; values out of range stop start-up |
| `SMTP_ENABLED`, `SMTP_PROTOCOL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | `false`, `smtp`, empty, `587`, empty, empty, empty | outgoing e-mail (`smtp` with required STARTTLS, or `smtps` with implicit TLS) |
| `FRONTEND_BASE_URL` / `PASSWORD_RESET_BASE_URL` | `http://localhost:5174` / `${FRONTEND_BASE_URL}/reset-password` | links for password resets, email confirmation, invites, support replies and admin summaries |
| `VITE_API_BASE_URL` (frontend build) | `/api/v1` | API base URL of the built frontend |
| `VITE_API_PROXY_TARGET` (frontend dev) | `http://127.0.0.1:8080` | where the Vite dev server proxies `/api/v1` |

### Production checklist

With the `prod` (or `production`) profile the backend refuses to start unless:

- `DB_SSL_MODE` is `REQUIRED`, `VERIFY_CA` or `VERIFY_IDENTITY` (`allowPublicKeyRetrieval` and `spring.flyway.baseline-on-migrate` are locked to `false`; any HikariCP override via `spring.datasource.hikari.jdbc-url`, `spring.datasource.hikari.data-source-properties.sslMode`, or `spring.datasource.hikari.data-source-class-name` must enforce one of these encrypted modes too);
- `JWT_SECRET` is a deployment-specific key. The production guard rejects documented placeholders and both bundled development keys. Set `JWT_REFRESH_COOKIE_SECURE=true`.
- `APP_CORS_ALLOWED_ORIGINS` lists explicit public `https` origins;
- the AI server default is valid when given: a supported `AI_PROVIDER` and a public `https` `AI_API_BASE_URL` (or the
  provider's own endpoint; `openai-compatible` with an `AI_API_KEY` needs `AI_API_BASE_URL`) without query or fragment,
  and with an `AI_API_KEY` a well-formed real key (printable characters without spaces) and a model (`AI_MODEL_NAME` or
  the provider's default). No AI configuration is required: admins can configure every feature at runtime in
  Admin › AI › Providers, whose saved base URLs must also be public `https` addresses under this profile. Their host
  names must also resolve to public addresses only (not loopback, private, link-local, ULA or other reserved ranges):
  this is checked when the settings are saved and again before every use, including **Test connection**, through the
  JVM's DNS cache. A name that stops resolving makes the requests fail; DNS answers that change between the check and
  the connection are outside this check, so keep outbound firewall rules for internal networks;
- `SMTP_ENABLED=true` with `SMTP_HOST`, a valid sender address (`SMTP_FROM` or an e-mail address in `SMTP_USERNAME`),
  and a public `https` `PASSWORD_RESET_BASE_URL`. SMTP authentication is enabled by default and requires `SMTP_USERNAME`
  and `SMTP_PASSWORD`. The configured protocol (`smtp` by default, or `smtps`) must use required STARTTLS or implicit
  TLS with server-identity verification. The guard rejects `mail.smtp.ssl.trust`, `mail.smtps.ssl.trust` and custom
  socket factories for the active protocol.

Swagger UI (`/swagger-ui.html`) and the OpenAPI JSON (`/v3/api-docs`) are disabled in production.

For production CORS origins, the AI provider and password-reset links, startup checks the HTTPS scheme, port and
destination. Localhost names, private IP literals, link-local addresses and multicast addresses are rejected.
Configure a publicly reachable DNS name for each service. Startup does not resolve DNS names (only the base URLs saved in
Admin › AI › Providers are resolved, as described above).

Build the frontend with `npm run build` and serve `frontend/dist` so that `/api/v1` reaches the backend (or build with
`VITE_API_BASE_URL` pointing at it and add that origin to `APP_CORS_ALLOWED_ORIGINS`).

## Tests and checks

The backend tests require MySQL. Use a dedicated `TEST_DB_NAME` for each concurrent run.
The test user needs access to that database and permission to create and drop the two scratch databases
`<TEST_DB_NAME>_reset_check` and `<TEST_DB_NAME>_schema_check`. With defaults, their names are
`ai_chinese_learning_test_reset_check` and `ai_chinese_learning_test_schema_check`.

```bash
cd backend
DB_USERNAME=root DB_PASSWORD=... ./mvnw test
```

The startup, scheduled job, hint, support and quiz concurrency tests observe row locks. Enable MySQL Performance
Schema and give the test user read access to `performance_schema.data_locks`.

The regular suite includes `SchemaResetTests` and `MySqlMigrationSmokeTests`. These check reset safeguards,
JPA mappings and MySQL enforcement of case-sensitive enums, generated unique keys, foreign keys, CHECK constraints,
64-bit quiz score bounds, JSON columns and composite index order. To run just these database checks, use
`./mvnw test -Dtest=SchemaResetTests,MySqlMigrationSmokeTests` with the same credentials.

Set `AI_FFMPEG_PATH` to an installed FFmpeg executable to include the audio decoder tests, which use synthetic audio.

Frontend:

```bash
cd frontend
npm run lint
npm run format:check
npm run test:unit
npm run build  # includes vue-tsc type checking
```

Playwright builds the executable jar in `backend/target-e2e` so browser tests can run alongside Maven tests.
It starts the `demo` backend on port 8185 with its own MySQL database `ai_chinese_learning_e2e` and Vite on port 5185.
Set `DB_USERNAME` and `DB_PASSWORD` for MySQL before running the suite.

```bash
cd frontend
npx playwright install chromium
npm run test:e2e
```

## Notes

Learner and editor lesson responses contain a single nullable `quiz`. The editor reports `checklist.quizReady`.
Activity requests send `characters` for tracing, `pairs` for matching and `cards` for flashcards. Send
`cards: []` explicitly to use the lesson's key phrases.

Class details use a revision of the editable fields. Read `detailsRevision` from the class page and send it as `expectedRevision` when saving details. A stale changed write returns HTTP 409. Repeating the already-saved values succeeds. When creating a unit, lesson, activity, quiz or question, reuse the same optional `operationId` after a lost acknowledgement. A replay returns the current class or lesson editor. The quiz editor retains unconfirmed AI questions for retry or discard.

The admin AI settings and hint rules each have their own revision; so does each feature in Admin › AI › Providers (`revision`, 0 for a feature never saved, sent as `expectedRevision` on `PUT /api/v1/admin/ai/providers/{feature}`). An API client editing either resource reads `revision` from its GET response and sends it as the `expectedRevision` query parameter on PUT. A competing change returns HTTP 409 so the editor can load the saved values. Retrying values that already match succeeds without another audit entry.

- E-mail texts: the fixed words are in `backend/src/main/resources/i18n/emails*.properties` (English, Malay,
  Chinese). In-app notifications are separate from account emails, support replies and the daily admin summary.
  Notification delivery starts after the business transaction commits. A delivery
  failure is logged and the submitted support request, AI report or published content stays saved. The notifications
  page translates the stored English text using `frontend/src/utils/serverMessageRows/notifications.ts`.
  The frontend tests also check the catalogue against the backend's current wording, so a reworded notification needs
  its row updated.
- Roles: learners (`STUDENT` internally) and admins. Admins make and publish the classes (Admin › Content › Classes);
  a lesson can be published once it has a video, key phrases, its three activities (Flashcards, Tracing, Matching) and
  a quiz of exactly five questions with every AI-drafted question checked; a class once it has two units with four to
  six published lessons. An account with both roles opens the admin dashboard by default. A direct link can open either workspace, with that workspace's navigation. Admin accounts cannot delete themselves.
- Signing out ends the session in that browser. Changing the password ends all other sessions while issuing a fresh
  session for this browser, and invalidates outstanding password-reset and e-mail-change links; resetting a forgotten
  password ends all sessions and invalidates outstanding e-mail-change links. A learner can request a fresh reset link
  afterwards. Deleting the account also ends all sessions.
- Account settings save a changed display name and daily goal independently. The language switch saves the
  account's preferred language. `PUT /api/v1/users/me/profile` accepts a display name, a preferred language, or both.
- The AI safety switches, public AI notice and AI provider settings are read from the shared database. Once an admin
  saves a change, subsequent requests on every backend instance can use it.
- A learning plan built in the setup is saved as a draft and becomes the learner's plan on "Start my path"; "Set up
  later" discards it.
- Operation receipts make retries safe for practice answers and completion, creating classes, units, lessons, activities, quizzes and questions, goal edits, support submissions, learner reports of AI answers, and requests to send or resend admin invitations. The web client supplies the same UUID while retrying an unconfirmed action. A new submission gets a new UUID.
- When email is disabled, requesting a password reset, email address change or administrator invitation leaves existing links valid. Both known and unknown addresses receive the same password-reset response. The daily admin summary keeps the day available until mail resumes, and the Account page shows the pause while retaining the saved preference.
- A perfect review of a lesson or unit review first completed before the current platform day earns 10 XP. The
  server awards this once per lesson for up to three different lessons per day. Checkpoints and bonus chests are
  excluded. Daily reviews count toward the goal and streak and leave first-completion progress unchanged.
- If an earlier unit returns to the published path, completed lessons stay available for review. New lessons
  require all earlier mandatory stops. Home, Learn and the plan use the same next prerequisite. Archived joined
  classes retain completed credit and read-only access, with no unfinished work scheduled.
- Learners can read their own requests at `/student/support`, including those sent from a lesson. The public Help
  form always creates a visitor request, even when the email matches an account. Visitors receive replies by email.
  With mail enabled, SMTP acceptance publishes a learner reply to the inbox. Unconfirmed email attempts remain
  open for staff attention. With mail disabled, learners receive replies in the inbox and visitor replies wait.
- An answered request closes automatically after seven days. A learner follow-up before the deadline reopens the
  same request in the support queue. Learners can also close their own requests and read the history afterwards.
  Staff replies and solves send `lastMessageId` to prevent acting on an
  outdated conversation. Retrying an acknowledged reply with the same `operationId` returns the current thread.
- Learner notifications link to the specific support request or reviewed AI report. A report remains readable
  under `/student/ai/ask?report=<id>` when the AI provider is off or the report is past the first history page.
