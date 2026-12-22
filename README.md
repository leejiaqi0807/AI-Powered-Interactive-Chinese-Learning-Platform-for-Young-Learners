# MandarinSpark

A desktop web app for beginners learning Mandarin. There are two roles: **learners** and **admins** (the MandarinSpark
team). Learners get a learning path with XP, ranks, streaks and badges, a level check and a personal learning plan, a
practice library (flashcards, listening, tracing, drag & drop, matching, typing and Revision), an AI helper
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

- Git and a desktop browser. The first build downloads Maven, Java dependencies, npm packages and, for browser tests, Chromium. Allow access to GitHub, Maven Central, the npm registry and the Playwright download servers.
- JDK 21 with `java` and `javac` on `PATH`. If set, `JAVA_HOME` must point to the JDK directory. Use the included Maven wrapper. On Unix, install `unzip` and either `sha256sum` or `shasum` to verify the pinned Maven ZIP. On Windows, `mvnw.cmd` calls Windows PowerShell.
- Node.js 22.18 or newer **within 22.x** with npm and npx. Run `java -version`, `javac -version`, `node -v` and `npm -v` to check. In PowerShell you can use `npm.cmd` and `npx.cmd` throughout.
- MySQL 8 with `utf8mb4`, enforced CHECK constraints and a MySQL client. Use MySQL 8.4 to reproduce the tested setup. Use a local instance where you can create a database and users. The [database setup](#1-prepare-mysql) includes a Windows option for starting an isolated instance.
- The core app works without paid services. [AI providers](#ai-providers), [pronunciation](#pronunciation-and-handwriting) (including FFmpeg), [live calls](#live-video-with-xiaomei) and outgoing email require additional configuration. See [Tests and checks](#tests-and-checks) for the optional audio tests.

Clone the default branch and open the project directory. Start each new terminal in this directory.

```sh
git clone https://github.com/leejiaqi0807/AI-Powered-Interactive-Chinese-Learning-Platform-for-Young-Learners.git MandarinSpark
cd MandarinSpark
```

For persistent development use [Running locally](#running-locally). For a catalogue with sample classes and learner accounts use [Demo data](#demo-data). Both use the same frontend.

<details>
<summary>Optional Windows check with empty dependency caches</summary>

Start with a new clone and fresh terminals. Choose an unused cache directory for each independent install.
Set the same paths in each PowerShell terminal for that install before running Maven, npm or Playwright.
The tools populate these directories on demand. Leave other projects' caches intact.

```powershell
$cache = Join-Path $env:LOCALAPPDATA 'MandarinSpark\packages'
$env:MAVEN_USER_HOME = Join-Path $cache 'm2'
$env:MAVEN_OPTS = '-Dmaven.repo.local="' + (Join-Path $cache 'm2\repository') + '"'
$env:npm_config_cache = Join-Path $cache 'npm'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $cache 'browsers'
```

</details>

## Backend profiles

All profiles apply the versioned Flyway migrations in `backend/src/main/resources/db/migration/` in order.
V2 adds the `IN_APP` delivery status for support replies and preserves existing delivery records.
V3 lets Xiaomei keep a forgotten goal hidden across profile renames. It adds a nullable, account-specific
fingerprint so a forgotten goal needs no copy of its title in the memory table.
V4 indexes chat and support histories by message ID within each conversation to preserve the order of
questions and replies across server clock changes. It leaves message content and timestamps intact.
V5 widens `learning_mistakes.your_answer` to 356 characters so a learner can submit all the tiles in a
Drag & Drop exercise, including the extra tiles, and review the full attempt later.
V6 extends the level check index so each step can load the first published question for each skill and
difficulty at each level, together with questions the learner has already answered.
V7 adds an optional request ID to class enrolments. The learner page uses it to recognise its own join
after a lost response. Existing enrolments keep their IDs and have no associated request.
V8 adds distinct HSK 3 and HSK 4+ choices to learning plans. Existing placements and assessment records are preserved.
V9 adds two bands to the question bank. The startup seeder adds Units 9–12 and the advanced questions once.
It preserves edited content, skips occupied higher bands and leaves a custom advanced path intact if it would
conflict with the new units. V10 stores the required starting level per plan. Older plans keep their original
sequence until a new plan version is built. V11 adds a nullable last-review time and a queue index for Revision items.
Existing Revision items start with no review time. Their answers, counts and XP history stay intact.
Hibernate validates the mappings after migration. For a new installation, point `DB_NAME` at an empty database. Persistent profiles preserve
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

### 1. Prepare MySQL

Use a running local MySQL server. The backend defaults to `DB_HOST=localhost` and **`DB_PORT=3307`**.
If your server listens on 3306, substitute 3306 in the client command and in every backend, demo and test terminal.
Keep MySQL running while you use the app.

<details>
<summary>Optional Windows setup with a fresh MySQL 8.4 ZIP distribution</summary>

Extract MySQL and put its `bin` directory on `PATH`. Choose an unused directory and a free port.
Run MySQL from an ASCII-only working directory. On Windows a non-ASCII working directory can cause
`CreateProcess Failed (267)` on server startup. The examples use `LOCALAPPDATA` for this purpose.
If that path contains non-ASCII characters, choose a private ASCII-only path for the working and data
directories in both blocks. The project itself can stay in a separate directory.
Run the following initialization **once**. Store the temporary root password printed by MySQL privately.

```powershell
Set-Location -LiteralPath $env:LOCALAPPDATA
$data = Join-Path $env:LOCALAPPDATA 'MandarinSpark\mysql'
if (Test-Path -LiteralPath $data) { throw 'Choose an unused data directory.' }
New-Item -ItemType Directory -Path $data -ErrorAction Stop
mysqld.exe --no-defaults "--datadir=$data" --initialize --console
if ($LASTEXITCODE -ne 0) { throw 'MySQL initialization failed.' }
```

Start the server in this terminal. Repeat only this block on subsequent starts.

```powershell
Set-Location -LiteralPath $env:LOCALAPPDATA
$data = Join-Path $env:LOCALAPPDATA 'MandarinSpark\mysql'
mysqld.exe --no-defaults "--datadir=$data" --bind-address=127.0.0.1 --port=3307 --mysqlx=OFF --performance-schema=ON --console
```

Wait for `ready for connections`. Open the client below in another terminal using the temporary password.
As your first SQL statement set a new, unique root password with
`ALTER USER 'root'@'localhost' IDENTIFIED BY 'REPLACE_ROOT_PASSWORD';`.
To stop this dedicated server after stopping the app, use `mysqladmin --protocol=TCP -h 127.0.0.1 -P 3307 -u root -p shutdown`.

</details>

Connect as the database administrator over TCP. Enter the password at the prompt.

```sh
mysql --protocol=TCP -h 127.0.0.1 -P 3307 -u root -p
```

Check the instance and create the empty database and local application user once. Replace the password markers
in these instructions with different, private values. Use the same `REPLACE_DB_PASSWORD` value in SQL and the backend.
The grants here and below [escape literal underscores](https://dev.mysql.com/doc/refman/8.4/en/grant.html) for MySQL's default `partial_revokes=OFF`.
If `@@partial_revokes` is 1, use plain underscores in the grants.

```sql
SELECT @@port, @@datadir, @@partial_revokes;
SHOW DATABASES;
CREATE DATABASE ai_chinese_learning CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'aichinese_app'@'localhost' IDENTIFIED BY 'REPLACE_DB_PASSWORD';
GRANT ALL PRIVILEGES ON `ai\_chinese\_learning`.* TO 'aichinese_app'@'localhost';
```

If the database or user already exists, check ownership before proceeding. For a fresh install use unused names
and match `DB_NAME` and `DB_USERNAME` to them. Exit the client with `exit`. Flyway creates the tables on first start.

### 2. Start the backend

Use one of the following blocks. Environment variables apply to the current terminal. Spring reads them from the
process environment. A repository-root `.env` file is not loaded automatically. Keep credentials out of Git.

**Windows PowerShell** (the packaged jar supports paths with spaces or Chinese characters)

```powershell
cd backend
$env:DB_PORT = '3307'
$env:DB_USERNAME = 'aichinese_app'
$env:DB_PASSWORD = 'REPLACE_DB_PASSWORD'
$env:DEFAULT_ADMIN_EMAIL = 'admin@example.com'
$env:DEFAULT_ADMIN_PASSWORD = 'REPLACE_ADMIN_PASSWORD'
.\mvnw.cmd -DskipTests package
if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
java -jar target/mandarinspark.jar --spring.profiles.active=local
```

**macOS or Linux**

```bash
cd backend
export DB_PORT=3307 DB_USERNAME=aichinese_app DB_PASSWORD='REPLACE_DB_PASSWORD'
export DEFAULT_ADMIN_EMAIL=admin@example.com DEFAULT_ADMIN_PASSWORD='REPLACE_ADMIN_PASSWORD'
./mvnw spring-boot:run
```

Keep this terminal open. Rebuild the jar after editing backend code. The first start creates the admin only
when both admin values are set and the email address is unused. Providing just one value fails startup.
After creation you can omit both. Changing the variables leaves the existing password and roles intact.

### 3. Start the frontend

In another terminal from the project root, install the locked dependencies and start Vite.

```sh
cd frontend
npm ci
npm run dev
```

Open http://localhost:5175 using the exact host Vite prints. On some systems `localhost` binds to `::1` only.
For IPv4 use `npm run dev -- --host 127.0.0.1` and open http://127.0.0.1:5175 consistently, including in any
`FRONTEND_BASE_URL` and live-call settings. The frontend requires port 5175 and exits if it is in use. The local and demo backends listen on 8081 by default.
To stop either server press Ctrl+C
in its terminal. To restart, start MySQL, rerun the backend command with the database variables, then run
`npm run dev` from `frontend`. Repeat `npm ci` when the lockfile changes.

### 4. Verify the first start

1. Visit http://127.0.0.1:8081/api/v1/health directly and http://localhost:5175/api/v1/health through Vite.
   Both should return `data.status` of `UP`. With no provider configured, `data.ai` is `UNAVAILABLE`.
   If only the second request fails, check the Vite host and `VITE_API_PROXY_TARGET`.
2. Wait for the initial seed to finish in the backend log. A health response can precede the last seed transaction.
   Sign in at `/auth` with the admin email and password and open the dashboard. Sign out and register a learner.
3. Open Learn and Practice. A fresh local installation has 12 Learn units (10 published), 100 level-check
   questions (99 published) and 31 practice sets.
   The [Classes catalogue](http://localhost:5175/classes) should show 7 classes on a new local installation.
   Open *First meetings in Mandarin*, join as a learner, open *Greetings across the day* and press **Play video**.
   Verify that the video plays in the lesson, then try the flashcards, tracing, matching and five-question quiz.
4. Change the learner's display name and restart the local backend. Sign back in to verify persistence.
   In MySQL, `SELECT version, success FROM ai_chinese_learning.flyway_schema_history ORDER BY installed_rank;`
   should show every migration through V11 with `success=1`.

### Choosing a starting level

In **How much Mandarin do you know?**, choose **Pre-HSK**, **HSK 1**, **HSK 2**, **HSK 3** or **HSK 4+** and
select **Continue** to go directly to **What do you want to get better at?**. Only **Not sure** starts the adaptive
check of up to eight questions. After the result, continue to focus selection or go back to change the level.
A self-selected level is saved without test answers, assessed skills or a test date.

The standard catalogue gives each choice a starting point.

| Choice | First step |
| --- | --- |
| Pre-HSK | Unit 1, pinyin and tones |
| HSK 1 | Unit 1 as a quick sound review, working toward HSK 2 |
| HSK 2 | Unit 5, time and completed actions |
| HSK 3 | Unit 9, getting around town, followed by everyday requests and a checkpoint |
| HSK 4+ | Unit 11, planning a team project, followed by discussing choices and trade-offs |
| Not sure | Begin with a short HSK 1 question and adapt to the answers |

Only confirmed plans change the live path. Earlier levels are optional review. They earn credit only when
completed. Lessons and checkpoints from the starting level onward still unlock in order. Units 7 and 8 start
as drafts and are hidden until an administrator publishes them. HSK 3 and above share the highest hint tier.

The check estimates a starting point for this platform. It does not certify HSK proficiency. It samples up
to eight skills, covering HSK 1–4. Two correct skills establish a foundation. For each higher band, correct
answers at or above it count in favour and missed answers at or below it count against. Placement requires
at least two distinct successful skills and at least 60% positive evidence for that band. The strongest band
is shown as HSK 4+. The check needs questions for at least three distinct skills. If fewer are available,
choose a level manually during setup. An incomplete retake leaves the current plan unchanged.

The server signs each mark as the learner answers. Edits to earlier questions cannot change the result
when the learner saves the plan. If a displayed question or its answer key changes before submission,
restart the check. Simply withdrawing the question still lets the learner finish answering it.
Going back and choosing a specific level discards the assessment and its suggested focus.

When only optional reviews are available, Home and Learn indicate that lessons are being prepared.
Restoring a required unit makes it available again under the usual prerequisite rules.

Use **My learning plan** to take the check later. If the result differs, choose whether to keep the current
level or apply the result. Applying a change rebuilds the plan and preserves real completions and XP.
To verify the flow in a disposable environment, run `npm run test:e2e -- 05-student-setup` from `frontend`
with the end-to-end prerequisites below.


### Local course library

The `local` profile installs [seven Mandarin classes](backend/src/main/resources/courses/mandarin.json) across the five
catalogue topics. Each has two units of two lessons. The library includes 140 phrases with pinyin and English glosses,
84 activities and 140 quiz questions. It adds no accounts, attempts or progress. For a fresh installation the
[public catalogue API](http://localhost:5175/api/v1/public/classes?page=0&size=10) returns `data.totalItems` of 7.

| Class | Recommended after Learn unit | Approximate study time |
| --- | ---: | ---: |
| First meetings in Mandarin | 1 | 71 min |
| Mandarin for the classroom | 3 | 67 min |
| Planning a weekend with friends | 3 | 73 min |
| Ordering tea and dining out | 4 | 67 min |
| Shopping from market to mall | 4 | 66 min |
| From the airport to your hotel | 5 | 82 min |
| Your first week at work | 6 | 66 min |

Starter, Beginner and Elementary correspond to suggested Learn units 1–2, 3–4 and 5–6. They are guides, with no
enrolment restrictions. Estimated study time rounds the combined active video length up to whole minutes and adds
10 minutes per lesson for practice and the quiz. When a duration is unknown, the estimate is omitted.

- The import runs in one transaction on an empty class catalogue. Any existing class, including a draft or archive,
  prevents import. A database marker preserves edits and deletions after installation. Subsequent starts leave the
  material alone. To try the initial content again, use a separate empty development database.
- For an initially blank catalogue set `COURSE_LIBRARY_ENABLED=false` before starting the backend. Keep the option
  set while the catalogue is empty. The separate demo, test and production profiles do not install this library.
- Videos use the [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) on demand.
  Each lesson credits its channel. The application stores the public video ID and duration. Playback requires a browser
  with access to YouTube and its media servers. Allow scripts from `https://www.youtube.com`, frames from
  `https://www.youtube-nocookie.com` and the site origin in the HTTP Referer if you add a reverse proxy or browser policy.
  No YouTube API key is required. The player records viewing on completion. A blocked or removed video can be reported
  from the lesson and does not block the practice activities or quiz. Availability depends on the publisher and region.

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

Text and image providers must return a single JSON response no larger than 1 MiB, including metadata.
The client rejects duplicate keys, trailing data, nesting deeper than 64 levels and more than 50,000 JSON tokens.
The same structural limits apply to generated JSON such as quizzes and stories. The pronunciation client also
rejects duplicate fields and trailing JSON in both the WebSocket frame and any embedded score document.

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
uses it. The running backend reads `app.ai.api-key-file` when it needs the default key. An explicitly configured `AI_API_KEY` takes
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
the app, such as `http://localhost:5175`, to its allowed origins. Then enter the public deployment ID in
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

### Disposable database setup

For the demo or automated tests, use a separate MySQL account on a dedicated local instance. The application
account above has access only to the persistent database. Check `SHOW DATABASES;` first. **All five names
below must be reserved for disposable data**. Startup or testing can remove their contents.
Run these grants once as the database administrator, using the same underscore convention as in
[Prepare MySQL](#1-prepare-mysql). Use a different password from the local application account.

```sql
CREATE USER 'aichinese_check'@'localhost' IDENTIFIED BY 'REPLACE_CHECK_PASSWORD';
GRANT ALL PRIVILEGES ON `ai\_chinese\_learning\_demo`.* TO 'aichinese_check'@'localhost';
GRANT ALL PRIVILEGES ON `ai\_chinese\_learning\_e2e`.* TO 'aichinese_check'@'localhost';
GRANT ALL PRIVILEGES ON `ai\_chinese\_learning\_test`.* TO 'aichinese_check'@'localhost';
GRANT ALL PRIVILEGES ON `ai\_chinese\_learning\_test\_reset\_check`.* TO 'aichinese_check'@'localhost';
GRANT ALL PRIVILEGES ON `ai\_chinese\_learning\_test\_schema\_check`.* TO 'aichinese_check'@'localhost';
GRANT SELECT ON performance_schema.data_locks TO 'aichinese_check'@'localhost';
```

Set these values **in each demo, Maven test or Playwright terminal** from the project root.
Use a separate terminal for each so your persistent backend keeps its own credentials.

```powershell
$env:DB_PORT = '3307'
$env:DB_USERNAME = 'aichinese_check'
$env:DB_PASSWORD = 'REPLACE_CHECK_PASSWORD'
```

```bash
export DB_PORT=3307 DB_USERNAME=aichinese_check DB_PASSWORD='REPLACE_CHECK_PASSWORD'
```

### Demo data

Stop the local backend on 8081. Keep the frontend running or start it as in [Start the frontend](#3-start-the-frontend).
Follow [Disposable database setup](#disposable-database-setup) first. Use the same terminal for the database
variables and one of the following blocks. Each demo start rebuilds `ai_chinese_learning_demo`.

```powershell
cd backend
$env:DEFAULT_ADMIN_EMAIL = 'admin@fyp.local'
$env:DEFAULT_ADMIN_PASSWORD = 'REPLACE_DEMO_ADMIN_PASSWORD'
$env:DEMO_STUDENT_PASSWORD = 'REPLACE_STUDENT_PASSWORD'
.\mvnw.cmd -DskipTests package
if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
java -jar target/mandarinspark.jar --spring.profiles.active=demo
```

```bash
cd backend
export DEFAULT_ADMIN_EMAIL=admin@fyp.local DEFAULT_ADMIN_PASSWORD='REPLACE_DEMO_ADMIN_PASSWORD'
export DEMO_STUDENT_PASSWORD='REPLACE_STUDENT_PASSWORD'
./mvnw spring-boot:run -Dspring-boot.run.profiles=demo
```

Wait for the [public catalogue](http://localhost:5175/api/v1/public/classes?page=0&size=1) to show `data.totalItems` of 8.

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
| `SERVER_PORT` | `8081` for local and demo | backend HTTP port. Update `VITE_API_PROXY_TARGET` if you override it. |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `localhost`, `3307`, `ai_chinese_learning` | MySQL server and database |
| `DB_CONNECTION_TIME_ZONE` | `%2B08:00` | URL-encoded fixed offset for MySQL `DATETIME(6)` storage and session timezone (`forceConnectionTimeZoneToSession=true`), decoupled from `APP_DEFAULT_TIME_ZONE`; changing it on an existing database requires migrating stored timestamps |
| `DB_USERNAME`, `DB_PASSWORD` | empty (`local`: `aichinese_app` / placeholder) | database credentials |
| `DB_SSL_MODE`, `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | `DISABLED` (`prod`: `REQUIRED`), `true` (`prod`: `false`) | MySQL transport encryption and key retrieval (`prod` refuses anything weaker than `REQUIRED`, `VERIFY_CA` or `VERIFY_IDENTITY`) |
| `DB_MAX_POOL_SIZE`, `DB_MIN_IDLE` | `30`, `2` | connection pool |
| `DEMO_DB_NAME` | `ai_chinese_learning_demo` | disposable database for `demo` (Playwright sets its own) |
| `TEST_DB_NAME` | `ai_chinese_learning_test` | disposable Maven test database and prefix of the two scratch databases |
| `JWT_SECRET` | none (`local`/`demo` have development values) | At least 32 UTF-8 bytes. HMAC key for access tokens, the run ID and start time used by per-set hint limits, and signed adaptive level-check answers; also the source of the key that encrypts the AI keys saved in Admin › AI › Providers. Changing it signs everyone out, makes open lessons/sets ask to be reopened before the next hint, requires restarting any in-progress level check, and makes saved AI keys unreadable until an admin enters them again |
| `JWT_EXPIRATION`, `JWT_REFRESH_EXPIRATION` | `900000` (15 min), `604800000` (7 days) | token lifetimes in ms, from 1 second to 3650 days |
| `JWT_REFRESH_COOKIE_NAME`, `JWT_REFRESH_COOKIE_SECURE`, `JWT_REFRESH_COOKIE_SAME_SITE` | `mandarin_spark_refresh`, `false`, `Strict` | refresh-token cookie |
| `APP_CORS_ALLOWED_ORIGINS` | `http://localhost:5175,http://127.0.0.1:5175` outside production | comma-separated exact origins allowed to call the API with credentials |
| `APP_SECURITY_FORWARDED_TRUSTED_PROXIES` | empty | proxy IPs/CIDRs whose `X-Forwarded-For` is trusted (loopback always is); the resulting client address feeds the per-IP rate limits |
| `REGISTER_REQUESTS_PER_WINDOW`, `FORGOT_PASSWORD_REQUESTS_PER_WINDOW` | `100`, `10` | requests per 15-minute window: sign-ups per client IP; forgot-password requests per IP and per e-mail address. The first limit also caps sign-up confirmation links per IP, and sign-in attempts and session refreshes per IP at three times its value (every page load and every renewal of the 15-minute access token counts, so raise it when many learners share one address). The second limit also caps reset-password link checks and submissions (per IP), e-mail change links (per IP and new address) and their confirmations (per IP), admin invite links (per IP), Help page messages (per IP and address), learners' support requests (per account), learners' AI response reports (per account) and admins' AI provider connection tests (per account) |
| `APP_DEFAULT_TIME_ZONE` | `Asia/Singapore` | zone of the platform day (streaks, daily goals, plan weeks, the scheduled jobs below) |
| `APP_SCHEDULING_ENABLED` | `true` | background jobs: the admins' daily summary e-mail (from 8:00 platform time, once a day, when AI reports or support requests are waiting), the learners' daily-goal reminder (from 19:00, once a day) and the weekly Revision reminder (Mondays from 10:00, at least 5 items waiting); the tests switch them off |
| `COURSE_LIBRARY_ENABLED` | `true` (local only) | Install the [local course library](#local-course-library) once on an empty class catalogue |
| `DEFAULT_ADMIN_EMAIL`, `DEFAULT_ADMIN_PASSWORD` | empty | first admin account (see above) |
| `DEMO_STUDENT_PASSWORD` | `DemoStudent123!` | non-blank password for demo learners, up to 72 UTF-8 bytes (`demo` profile) |
| `UPLOAD_DIR`, `RECORDED_VIDEO_UPLOAD_DIR` | `./uploads`, `./uploads/recorded-videos` | file storage |
| `MAX_SUPPORT_SCREENSHOT_FILE_SIZE`, `MAX_AI_AUDIO_FILE_SIZE`, `MAX_AI_IMAGE_FILE_SIZE`, `MAX_VIDEO_FILE_SIZE`, `MAX_REQUEST_SIZE` | `5MB`, `10MB`, `10MB`, `200MB`, `201MB` | Screenshot, audio, image, video and whole-request limits. Leave space in the request limit for form fields and headers. Screenshots and videos stream to disk (limit 10GB). AI uploads occupy heap memory. Size them for concurrent requests and Base64 expansion. Startup rejects audio limits over 2047MB and image limits over 1535MB to keep array lengths representable. |
| `AI_ENABLE_REAL_PROVIDER` | `true` (`demo` and the tests: `false`) | kill switch of every real AI provider call: `false` makes every AI feature unavailable, whatever Admin › AI › Providers saved |
| `AI_PROVIDER`, `AI_API_BASE_URL`, `AI_API_KEY`, `AI_MODEL_NAME` | `openai`, the provider's own endpoint, empty, the provider's default model | Server default text and image provider, used by the features Admin › AI › Providers leaves on the server default. `openai` uses Responses for text and handwriting photos. `anthropic` uses Claude through the Anthropic Messages API for text and handwriting photos (an empty base URL means `https://api.anthropic.com`, given without `/v1`). An empty `AI_MODEL_NAME` means `gpt-5.6-luna` for `openai` and `claude-opus-5-5` for `anthropic`; `deepseek` and `openai-compatible` need one. `deepseek` and `openai-compatible` use text-only Chat Completions. An empty base URL means `https://api.deepseek.com` for `deepseek` and `https://api.openai.com/v1` for `openai`; `openai-compatible` has no endpoint of its own and needs `AI_API_BASE_URL` (without it the server default is unavailable). The base URL must be `https` (plain `http` only to localhost) without credentials, query or fragment. Locally, `app.ai.api-key-file` can also point to a file containing the API key (ignored when `AI_API_KEY` is set) |
| `AI_EFFORT` | `low` | Claude only: `low`, `medium`, `high`, `xhigh` or `max`, how much Claude thinks before answering; empty sends none (for models without the setting). Claude's thinking gets 4096 tokens on top of `AI_MAX_OUTPUT_TOKENS`. On models that support it, a declined request is retried server-side on Anthropic's recommended fallback model |
| `TENCENT_SOE_SECRET_ID`, `TENCENT_SOE_SECRET_KEY`, `TENCENT_SOE_APP_ID` | empty | server default of the Tencent Cloud New Age pronunciation assessment. Requires a CAM SecretId, SecretKey and numeric Tencent Cloud account AppID |
| `TAVUS_DEPLOYMENT_ID` | empty | server default public Tavus Embed deployment of the live video call in Talk with Xiaomei (1 to 100 letters, digits, `-` or `_`); the frontend reads the effective deployment from the public platform settings |
| `AI_FFMPEG_PATH` | `ffmpeg` | FFmpeg executable for decoding pronunciation uploads |
| `AI_TIMEOUT_SECONDS` | `30` (allowed 1–40) | provider response deadline in seconds. Pronunciation clips streamed at playback speed get their duration plus five seconds in addition to this deadline. Audio decoding has a separate 15-second timeout |
| `AI_MAX_OUTPUT_TOKENS`, `AI_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_DAY` | `1200` (allowed 1–4000), `10`, `100` (at least 1) | AI output size and limits per user; values out of range stop start-up |
| `SMTP_ENABLED`, `SMTP_PROTOCOL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | `false`, `smtp`, empty, `587`, empty, empty, empty | outgoing e-mail (`smtp` with required STARTTLS, or `smtps` with implicit TLS) |
| `FRONTEND_BASE_URL` / `PASSWORD_RESET_BASE_URL` | `http://localhost:5175` / `${FRONTEND_BASE_URL}/reset-password` | links for password resets, email confirmation, invites, support replies and admin summaries |
| `VITE_API_BASE_URL` (frontend build) | `/api/v1` | API base URL of the built frontend |
| `VITE_API_PROXY_TARGET` (frontend dev) | `http://127.0.0.1:8081` | where the Vite dev server proxies `/api/v1` |

### Production checklist

The `prod` and `production` profiles check these settings at startup.

- Set `DB_SSL_MODE` to `REQUIRED`, `VERIFY_CA` or `VERIFY_IDENTITY`. HikariCP overrides via
  `spring.datasource.hikari.jdbc-url`, `spring.datasource.hikari.data-source-properties.sslMode` or
  `spring.datasource.hikari.data-source-class-name` must enforce one of these modes too.
  Production locks `allowPublicKeyRetrieval` and `spring.flyway.baseline-on-migrate` to `false`.
- Use private passwords for the database and bootstrap administrator. Production rejects the `REPLACE_*_PASSWORD` examples in this guide.
- Set `JWT_SECRET` to a deployment-specific random key of at least 32 UTF-8 bytes. Production rejects the local, demo and test signing keys. Set `JWT_REFRESH_COOKIE_SECURE=true`.
- List explicit public `https` origins in `APP_CORS_ALLOWED_ORIGINS`.
- If configuring an AI server default, use a supported `AI_PROVIDER` and the provider's endpoint or a public
  `https` `AI_API_BASE_URL` without query or fragment. With an `AI_API_KEY`, use printable characters without
  spaces and specify `AI_MODEL_NAME` unless the provider has a default model. The `openai-compatible` provider
  also requires `AI_API_BASE_URL` when a key is set.
- Set `SMTP_ENABLED=true` with `SMTP_HOST`, a valid sender address (`SMTP_FROM` or an e-mail address in `SMTP_USERNAME`),
  and a public `https` `PASSWORD_RESET_BASE_URL`. SMTP authentication is enabled by default and requires `SMTP_USERNAME`
  and `SMTP_PASSWORD`. The configured protocol (`smtp` by default, or `smtps`) must use required STARTTLS or implicit
  TLS with server-identity verification. The guard rejects `mail.smtp.ssl.trust`, `mail.smtps.ssl.trust` and custom
  socket factories for the active protocol.

Admins can configure every AI feature at runtime in **Admin › AI › Providers** without a server default.
Production requires public `https` base URLs. The server checks that their host names resolve only to public
addresses when saving and before each use, including **Test connection**. This check uses the JVM's DNS cache
and rejects unresolved names, loopback, private, link-local, ULA and other reserved ranges. Keep outbound
firewall rules for internal networks because DNS answers can change between the check and the connection.

Swagger UI (`/swagger-ui.html`) and the OpenAPI JSON (`/v3/api-docs`) are disabled in production.

For production CORS origins, the AI provider and password-reset links, startup checks the HTTPS scheme, port and
destination. Localhost names, private IP literals, link-local addresses and multicast addresses are rejected.
Configure a publicly reachable DNS name for each service. Startup does not resolve DNS names (only the base URLs saved in
Admin › AI › Providers are resolved, as described above).

Build the jar from `backend` with `./mvnw -DskipTests package` (Windows `.\mvnw.cmd -DskipTests package`)
and run `java -jar target/mandarinspark.jar --spring.profiles.active=prod` with the production environment.
Set `DB_USERNAME`, `DB_PASSWORD` and the database connection variables explicitly. For the first administrator,
use both bootstrap values and a unique password of at least 8 characters and at most 72 UTF-8 bytes.
Keep uploaded files on persistent storage.

Run `npm ci` and `npm run build` from `frontend`. Serve `frontend/dist` at the site root over HTTPS.
Route `/api/v1` to Spring with the prefix intact. Fall back to `index.html` for client routes such as `/auth`
so a refresh or an email link works. For a separate API origin, set `VITE_API_BASE_URL` to the complete API base
including `/api/v1` **before** building. Allow the **frontend** origin in `APP_CORS_ALLOWED_ORIGINS` and check
that the refresh cookie's SameSite policy permits the deployment.

## Tests and checks

See [the desktop system review](SYSTEM_REVIEW.md) for the workflows covered, the expected outcomes and the limits of local verification.

### Backend

Use [Disposable database setup](#disposable-database-setup) and keep MySQL running. Enable Performance Schema
(`SELECT @@performance_schema;` should return 1). The concurrency tests observe row locks via `performance_schema.data_locks`.
The suite creates and drops `<TEST_DB_NAME>_reset_check` and `<TEST_DB_NAME>_schema_check`.
For simultaneous Maven runs give each its own `TEST_DB_NAME` and matching grants on all three databases.

Run from the repository root in the terminal where you set the test credentials.
Set `AI_FFMPEG_PATH` to include the synthetic audio decoder tests. Omit that line to skip those tests without FFmpeg.

```powershell
cd backend
$env:AI_FFMPEG_PATH = (Get-Command ffmpeg.exe).Source
.\mvnw.cmd test
```

```bash
cd backend
export AI_FFMPEG_PATH="$(command -v ffmpeg)"
./mvnw test
```

The suite includes `SchemaResetTests` and `MySqlMigrationSmokeTests`. These check reset safeguards,
JPA mappings and MySQL enforcement of case-sensitive enums, generated unique keys, foreign keys, CHECK constraints,
64-bit quiz score bounds, JSON columns and composite index order. To run only those tests from `backend`,
use `./mvnw test -Dtest=SchemaResetTests,MySqlMigrationSmokeTests` or
`.\mvnw.cmd test "-Dtest=SchemaResetTests,MySqlMigrationSmokeTests"` in PowerShell.

### Frontend

From the project root, run `npm ci` in `frontend` once per fresh clone before running any frontend checks.

```sh
cd frontend
npm run lint
npm run format:check
npm run test:unit
npm run build
```

The build runs `vue-tsc` and writes `frontend/dist`.

### End-to-end

Open a new terminal at the project root with the [disposable credentials](#disposable-database-setup).
Keep 8185 and 5185 free. Run only one Playwright suite at a time on the same MySQL instance.
Playwright builds the executable jar in `backend/target-e2e` and starts the `demo` backend on port 8185.
It overrides `DEMO_DB_NAME` with **`ai_chinese_learning_e2e`** and rebuilds that database.
The Playwright server uses `REGISTER_REQUESTS_PER_WINDOW=200` because all browser contexts
share a single loopback IP. This provides a test budget of 600 refreshes per 15 minutes.
The application's default remains 100 registrations and 300 refreshes per IP in that window.
Vite builds a fresh production frontend in `frontend/test-results/site` and serves it on port 5185.
The usual `frontend/dist` build stays intact. No manually started app is needed.

```sh
cd frontend
npx playwright install chromium
npm run test:e2e
```

After a full run, select `ai_chinese_learning_e2e` in a MySQL client and run
[desktop-regression.sql](backend/src/test/resources/desktop-regression.sql). These read-only checks cover
the demo data and the actions in this suite. Expect six practice types and zero mismatches on all 36 checks.
They include the XP ledger, quiz scoring, plan steps, course membership, notifications, AI reports and support.

#### Local mail, AI and dual-role workflows

Run these checks separately after recording the SQL results. Each Playwright invocation rebuilds
`ai_chinese_learning_e2e`. The PowerShell commands below start a loopback SMTP receiver on port 25285
and a local Responses API fixture on port 25816 for their respective specs. Both run in memory and use test credentials.
The mail tests exercise links generated by Spring and wait through the real one-minute resend limit.
The provider checks cover a failed turn, saved history, report review, notifications, typed conversations,
quiz and story generation, a synthetic handwriting response and review of a draft quiz question.
The dual-role spec uses the `mysql` client on PATH and loopback MySQL. It temporarily adds the second role
to its newly registered test account in the disposable database and removes it in a cleanup step.
Each flag selects one spec. Set all three to run them together.

```powershell
# From frontend, in a fresh test terminal with the disposable MySQL credentials.
$env:E2E_LOCAL_MAIL = '1'
$env:E2E_LOCAL_AI = '1'
$env:E2E_LOCAL_ROLES = '1'
try {
    npm.cmd run test:e2e
} finally {
    Remove-Item Env:E2E_LOCAL_MAIL, Env:E2E_LOCAL_AI, Env:E2E_LOCAL_ROLES
}
```

#### Published curriculum

Use a separate run with the other local flags unset and `mysql` on PATH. This check reads the published
answer key from the loopback demo database, then registers a new learner and uses the browser to complete
the lessons, reviews, bonuses and checkpoints. It checks the saved totals against MySQL after each stop.
Another learner joins Everyday Conversations, completes the four lessons and checks that progress
survives leaving, rejoining and an administrator archiving and restoring the class.
The same run builds a new class in the browser, publishes it, checks catalogue visibility and joins it.
It also checks a learner follow-up after staff reopen a closed support request.

```powershell
# From frontend, using only the disposable Playwright database.
$env:E2E_LOCAL_CURRICULUM = '1'
try {
    npm.cmd run test:e2e -- --reporter=list
} finally {
    Remove-Item Env:E2E_LOCAL_CURRICULUM
}
```

Run the [curriculum checks](output/audit/curriculum-postconditions.sql) on `ai_chinese_learning_e2e`
before starting another suite. The expected counts correspond to the published demo units.

For repeatable coverage checks use `E2E_AUDIT=1` with the Playwright list reporter for route paths and
desktop widths. Query strings are omitted. For Vue mounts set `VITE_AUDIT_COMPONENTS=1` before
`npm run test:unit -- --disableConsoleIntercept --reporter=verbose`. With `E2E_CONTROL_AUDIT=1` set
for Playwright or Vitest, the test build records control locations and event types. Leave this
flag unset for ordinary builds. From `backend`, run `./mvnw test -Daudit.routes=true` to log matched
MockMvc routes, methods, response statuses and the workspace access checks.
The [audit report](output/audit/current/README.md) distinguishes these measurements from workflow assertions.

On Linux hosts missing browser system libraries, use `npx playwright install --with-deps chromium` with
permission to install the OS packages. The suite uses a real MySQL database and browser with external providers
and email disabled by default. Actual mailbox delivery, live video calls and real model responses require
separate credentials and checks.

## Notes

The web client reuses the same `operationId` and payload when retrying an unconfirmed action. A new action
gets a new UUID. The server keeps receipts for practice answers and completion, creating classes, units, lessons,
activities, quizzes and questions, plan builds, goal edits, level check retakes, support submissions, learner
reports of AI answers and requests to send or resend admin invitations.

### Lesson activities and quiz attempts

Learner and editor lesson responses contain a single nullable `quiz`. The editor reports `checklist.quizReady`.
Send the open attempt's `updatedAt` as `expectedUpdatedAt` on each answer save, clear or discard. Saves and clears
return the current timestamp. Saving an identical answer keeps it unchanged. On a conflict,
`GET /api/v1/students/classes/quiz-attempts/{attemptId}/state` returns
that exact session or its submitted result. A discarded attempt returns 404. Reading state never starts a retake.
On quiz submission, the web client sends `expectedAnswers` with each question ID and its chosen option ID or typed
answer. If another tab changed the open attempt, the server returns 409 and leaves it open for review. A request
without a body still grades the saved answers. Retrying a submitted attempt returns its existing result.

**Save and leave** waits for the last answer and returns to the lesson without grading or deleting the attempt.
**Resume quiz** restores the saved answers. Navigating away inside the app also waits for pending edits. If a text
save fails, the learner can retry or explicitly leave with only the server's copy. **Discard attempt** removes
the open attempt and leaves previous results intact.

When publishing an edited quiz with no submitted attempts, the server matches unchanged questions and their
options one-to-one, even after a reorder. It keeps the saved answers for those questions and clears only answers
to removed or changed questions. A question change advances every open attempt's version, including empty attempts.
Reload that attempt before saving again. Once anyone has submitted, the published questions remain locked.

`GET /api/v1/students/classes/quizzes/{quizId}/attempts` accepts zero-based `page` and `size`. It lists only the
current learner's submissions, newest first, with the score and submission time. The newest submission wins a tie
for best percentage. Members can review their results after a class or a previously published lesson is archived.

Activity requests send `characters` for tracing, `pairs` for matching and `cards` for flashcards. Send
`cards: []` explicitly to use the lesson's key phrases. When playing an activity, pass its `revision` as
`expectedRevision` for completion, matching checks and matching hints. Reload on a content conflict. Reuse the
same `operationId` for an unconfirmed completion or matching check. Use a new one for a deliberate repeat.

### Home, learning plans and practice

Home offers the next unfinished, published lesson in a joined class, checking the most recently joined class first.
The plan's weekly tasks include `CLASS_NEXT` for the first joined class in road map order with an available next
lesson. The task links directly to that lesson. Completed plans report zero days behind.
Class work does not award XP. When no lessons count towards a learning plan, its status is `NO_LESSONS` and
`daysBehind` is zero. The plan keeps its steps and recalculates progress when lessons become available.

If an earlier unit returns to the published path, completed lessons stay available for review. New lessons
require all earlier mandatory stops. Home, Learn and the plan use the same next prerequisite. Archived joined
classes retain completed credit and read-only access, with no unfinished work scheduled.

For a self-selected level, send the matching `selfLevel`, `skipped: true` and `answers: []` without a
`runToken`. For `NOT_SURE`, call `POST /api/v1/students/level-check/next` with the start level from
the setup options. Return all answers in order with the most recent `runToken` on each subsequent call.
Use the final token and answers with `skipped: false` only after receiving a result. A response with
`done: true` and no result means there are too few questions. Skip the write and offer manual placement
or return to the existing plan. Each token is valid for 24 hours from issuance. After upgrading from v1
to v2 tokens, restart any unfinished check. Saved plans and their learning history are unaffected.

Setup saves a draft. “Start my path” activates it without changing its ID. “Set up later” discards the displayed
draft. For edits from setup, send `draftOnly: true` in the request body and the displayed draft's `basePlanId`
in the body for `PUT /api/v1/students/plan/goal` or the query for `PUT /api/v1/students/plan/class-pick`.
If another tab has activated the draft, the server returns HTTP 409. Reload the plan before editing it again.
Omitting `draftOnly` preserves the previous behaviour and allows changes to an active plan.

Send the plan ID as `basePlanId` when editing a goal or retaking the level check. A retake with an
`operationId` requires the ID from `plan.id` in the overview that started it. If HTTP 409 reports an update in
progress, wait and retry. If the plan has changed, reload it first. A receipt identifies the saved plan version.
It cannot restore a discarded draft or replace a newer goal.

Practice set details include `revision`. Pass it as the `expectedRevision` query parameter on `check`, `check-pairs`, `complete`,
`hint` and typing `candidates`. On HTTP 409 for a changed set, fetch the latest version and start a new run.
After a lost response, retry the same Learn or Practice submission with its original `operationId` and payload.
While the receipt is retained, the submitting account can recover the result even if the content was withdrawn.
Matching sends each pair to `POST /api/v1/students/practice/matching/sets/{id}/check` as soon as the learner
chooses a meaning. Each word gets three attempts per run. Every miss goes to Revision immediately, even if the
learner later matches the word. After three misses the board reveals and locks the correct pair. Correct answers
also lock their pairs. Once all pairs match, `complete` scores the first answer for each word using a separate
operation ID. The whole-board `check-pairs` endpoint remains available to older clients.

A first flashcard review earns the set's XP even if some cards need more work. The set counts towards skill
completion only after a fully correct run. Other practice types also require a fully correct run to award XP.
After a saved result, retrying a failed list refresh reads only the catalogue. It cannot resubmit the attempt.
For a reading goal, Home and the weekly plan move from unfinished flashcard sets to unfinished matching sets.

`GET /api/v1/students/progress/skills` includes each skill's published `total`. A zero total means no content
is available for that skill. The `weakest` field identifies the lowest completion rate among available skills
after the first completion. Use `nextPractice` for the action when present. If there are lessons left but no
matching practice set, link to Learn. These percentages measure completion, not proficiency.

`GET /api/v1/students/progress/overview?month=YYYY-MM` returns `calendar.xpByDay` grouped by platform date and
source for the displayed month. A day can have XP without meeting the target. Use `goalDays` for the streak,
including days when the learner raised the goal after reaching it.

The Revision tab at `/student/practice/revision` lists missed questions and flashcards marked “Still learning”.
Old bookmarks and reminders using `/student/practice/mistakes` redirect to Revision with their filters and page intact.
Single-item links use `/student/practice/review?revisionItemId=…`. Older links with `mistakeId` open the same item.
`GET /api/v1/students/mistakes` accepts zero-based `page`, `size` and optional `source` (`LEARN` or `PRACTICE`).
The page total follows the filter. Source counts cover the entire Revision list. Pass the same `source` to
`GET /api/v1/students/mistakes/review` to review that group. Add `mistakeId` to request one specific item.
Only omit the ID when requesting a batch. A supplied ID must be a single positive integer. Blank, repeated,
malformed and out-of-range values return HTTP 400. Source names are case-insensitive.

A cleared, inaccessible or out-of-filter item returns an empty review. A batch contains up to 20 items.
New and newly missed items come first, then the least recently reviewed. Ties favour confident wrong answers,
then the oldest error. Finishing a batch rotates skipped items without changing the original answer or error count.
Leaving an unfinished batch does not rotate it. The first daily reward for clearing an item is shared across sources.
Send the corresponding `context[].wrongCount` as `expectedWrongCount` with each check, hint and answer in
the final batch. If the same item has changed in another tab, checks and hints return HTTP 409.
Completion leaves the newer item untouched and grades the remaining answers. The response reports the number
of outdated answers skipped in `changed`, with `learnLeft` and `practiceLeft` adding up to the overall `left`.
The review page offers the next batch for the selected source, then a link to the other source when applicable.
If a later question disappears or changes while the learner is answering it, they can omit it and finish the
remaining questions. Each submitted answer keeps its own original version.

For flashcards, Revision excludes other meanings of the same word and pinyin from the wrong answers.
A set needs at least one distinct wrong answer for each prompt. The editor checks this when saving.

Lessons, Revision and the six practice activities ask before leaving unfinished work. An unfinished
practice set starts over on the next visit. Items already saved to Revision stay on the list. When browser
storage is available, tabs sharing the signed-in account receive a change marker and reload the relevant data
from the API. This covers progress, class activity and membership, plan changes, AI usage and notification
reads or undo. The marker contains no answers, account details, messages or scores. An open plan editor keeps
the version being edited. It catches up after the draft closes or a pending class selection settles.

`GET /api/v1/students/rewards` returns `platformDay` and `nextDayInMillis` alongside XP and streak.
The interval ends at the next midnight in `APP_DEFAULT_TIME_ZONE`, including days with an offset change.
The desktop app uses it to refresh day-dependent views and AI availability without restarting a practice run.
Returning to the dashboard after at least one minute in the background also refreshes counts and open
read-only views. Other devices do not receive browser storage events.

A perfect review of a lesson or unit review first completed before the current platform day earns 10 XP. The
server awards this once per lesson for up to three different lessons per day. Checkpoints and bonus chests are
excluded. Daily reviews count toward the goal and streak and leave first-completion progress unchanged.

### Invitations, account changes and support

For a pending admin invitation, pass its original ISO `sentAt` as the `expectedSentAt` query parameter when
resending, cancelling or undoing a cancellation. If another admin has replaced the link, HTTP 409 tells the
client to reload the list. A retry of the same resend keeps both `operationId` and `expectedSentAt`.
The server confirms a retry only while the exact invitation is pending. After an upgrade, older receipts
that lack a send time return HTTP 409. Check the pending list before starting another invitation.

For a pending email change, pass the `pendingChangeId` shown by Account as the `expectedChangeId` query
parameter when resending or cancelling. A resend returns a new id, even for the same address. On HTTP 409,
refresh the pending change and let the user review it before taking further action.

With email disabled, existing links remain valid. Password reset, email change and admin invitation forms
explain the pause before sending. Pending changes and invites can still be cancelled. Both known and unknown
addresses receive the same password-reset response. The daily admin summary keeps the day available until
mail resumes, and Account retains the saved preference.

Learners can read their own requests at `/student/support`, including those sent from a lesson. The public Help
form always creates a visitor request, even when the email matches an account. Visitors receive replies by email.
Keep the request number on the confirmation screen for enquiries, including while delivery is paused.
With mail enabled, SMTP acceptance publishes a learner reply to the inbox. Unconfirmed email attempts remain
open for staff attention. With mail disabled, learners receive replies in the inbox and visitor replies wait.

For learner follow-ups and closures and for staff replies, send the last visible message's ID as `lastMessageId`
and the request's `updatedAt` as `expectedUpdatedAt` alongside `operationId`. This detects a close and reopen
even if the last message is unchanged. Keep the same operation ID when retrying an unconfirmed write.
On HTTP 409, refresh the conversation and let the author review the draft before sending it again.

When a learner message has `hasScreenshot: true`, the owner can open the image with
`GET /api/v1/users/me/support/{number}/attachments/{messageId}` even after closure. Both identifiers must
match a message belonging to that learner. Staff use the separate admin attachment endpoint.

Help, learner Support, Admin Support and AI review ask before navigating away with unsent text. The learner's
new request also protects a subject or attachment on its own. Request and report drafts live only in the open
page, keyed by record ID. Reloading, leaving or losing access clears them. If another reviewer closes the
record, the editor can still show the local draft for copying separately from the saved reply.
Admin Support keeps unsent replies per request while the page is open. Sending a reply or solving that request
clears its draft. Pass the request's `updatedAt` as `expectedUpdatedAt` when solving or reopening it. Undo uses
the timestamp returned by the solve action and is offered only after an acknowledged write. The admin Users
page uses the account detail's `updatedAt` the same way for deactivation and reactivation. Review the latest
details after HTTP 409, even if the status looks unchanged.

An answered request closes automatically after seven days. A learner follow-up before the deadline reopens the
same request in the support queue. Learners can also close their own requests and read the history afterwards.
Staff replies and solves send `lastMessageId` to prevent acting on an outdated conversation. Retrying an
acknowledged reply with the same `operationId` returns the current thread.

### Content editing and class membership

Admins create and publish classes in **Admin › Content › Classes**. A lesson needs a video, key phrases,
all three activities (Flashcards, Tracing, Matching) and a quiz of exactly five questions. Admins must check
every AI-drafted question before publishing. A class needs four to six published lessons across exactly two
units, with at least one published lesson in each unit.

The admin Practice library, Learn units and level check questions return `updatedAt` in both lists and details.
Pass it unchanged as `expectedUpdatedAt` when changing the publication or archive status. Use the timestamp from
the write response for Undo. If that response is lost, a later read can confirm the current status but cannot
identify who made the change, so the page omits Undo. A change since the last view returns HTTP 409. Content
edits still use `expectedRevision`. Learners answering a question do not invalidate its publication timestamp.
The practice and level check editors confirm before closing an unsaved draft. Changing a new practice
activity's type after entering items requires confirmation and retains the title and HSK level.

Treat each practice `itemKey` as an opaque string. When an admin reorders or replaces questions, the server
matches unchanged questions first, then matches the same characters and meaning or the same listening audio
text and correct option. Each old key can be used only once. New items get new keys, keeping old Revision items and
hints separate. Listening and typing read legacy JSON without a key by using its original zero-based position.
The next edit persists the matched keys. Records already overwritten by a past edit cannot be reconstructed
from their positions alone.

Class details use a revision of the editable fields. Read `detailsRevision` from the class page and send it as
`expectedRevision` when saving details. A stale write that changes a value returns HTTP 409. Repeating the
already-saved values succeeds.

Class pages, units and lesson editors also return `updatedAt`. Pass the relevant timestamp unchanged as
`expectedUpdatedAt` on class status changes, draft deletion, unit renames and all lesson edits. Class timestamps
include changes to units and lessons. Saving unchanged lesson content preserves its timestamp. When saving
details before a status change, send both preconditions, then use the returned timestamp for the next request.
A stale timestamp returns HTTP 409. If a lost save response requires reloading a lesson, review it again before publishing.

When creating a unit, lesson, activity, quiz or question, reuse the same optional `operationId` after a lost
acknowledgement. A replay returns the current class or lesson editor. The quiz editor retains unconfirmed
AI questions for retry or discard.

For a learner joining a class, send a fresh UUID as `requestId`. The join response and the class page's
`enrolment` identify the active membership. Offer Undo only if the returned request ID matches. Send its
`id` as `expectedEnrolmentId` when leaving or undoing a join. The server returns HTTP 409 if the learner
has since left and rejoined. A delayed replay of the original successful join cannot recreate a membership
after leaving. Use a fresh request ID to rejoin. Progress stays available after rejoining.

### Ask SparkBot history

`GET /api/v1/ai/chat/history` returns only the signed-in learner's saved answers, newest answer ID first.
Pages start at zero and default to five answers, with a maximum of ten. The server pairs each answer with the
preceding question in the same conversation and masks direct identifiers again when reading older records.
The history works when the AI provider is unavailable or the daily limit has been reached. Reporting an answer
uses its `chatMessageId` so the server can attach the original question and answer. When displaying older reports,
the server applies the current masking rules to the description, question and answer without rewriting the stored report.

New chat ends the current conversation in the editor and keeps saved answers. After explicit confirmation,
`DELETE /api/v1/ai/chat/history?latestAnswerId=...` clears all of that learner's SparkBot chats. Use the first
answer ID from page zero. A newer saved answer causes HTTP 409 and requires a fresh review and confirmation.
An already empty history accepts a retry. Submitted reports and usage counts remain. A tab with a removed
session retains the unsent question for the learner to send in a new chat.

### AI settings and hint rules

The AI safety switches, public AI notice and AI provider settings are read from the shared database. Once an admin
saves a change, subsequent requests on every backend instance can use it.

The admin AI settings, hint rules and each feature in Admin › AI › Providers have independent revisions.
Read `revision` from the GET response and send it as the `expectedRevision` query parameter on PUT.
For `PUT /api/v1/admin/ai/providers/{feature}`, a feature never saved starts at revision 0. A competing
change returns HTTP 409 so the editor can load the saved values. Retrying values that already match succeeds
without another audit entry.

For `POST /api/v1/admin/ai/providers/apply-to-all`, the admin page sends the source feature in `from`, its revision in
`expectedRevision` and a JSON object mapping target feature names to their revisions. A stale or missing revision for
any target that would change cancels the whole copy with HTTP 409. Older clients that omit the body check only the source.

### Account and notification behaviour

Accounts can have the learner role (`STUDENT`), the admin role or both. An account with both roles opens
the admin dashboard by default. On Account, the link under This device opens the other workspace.
A direct link can open either workspace with its own navigation.
Admin accounts cannot delete themselves.

Signing out ends the session in that browser. Changing the password ends all other sessions while issuing a fresh
session for this browser, and invalidates outstanding password-reset and e-mail-change links. Resetting a forgotten
password ends all sessions and invalidates outstanding e-mail-change links. A learner can request a fresh reset link
afterwards. Deleting the account also ends all sessions.

Account settings save a changed display name and daily goal independently. The language switch saves the
account's preferred language. `PUT /api/v1/users/me/profile` accepts a display name, a preferred language, or both.

The email templates use `backend/src/main/resources/i18n/emails*.properties` (English, Malay and Chinese).
In-app notifications are separate from account emails, support replies and the daily admin summary.
Delivery starts after the business transaction commits. The server logs delivery failures and keeps the
submitted support request, AI report or published content. The notifications page translates the stored
English text via `frontend/src/utils/serverMessageRows/notifications.ts`. Update the matching row when the
backend wording changes. Frontend tests check this catalogue against the backend.

Learner notifications link to the specific support request or reviewed AI report. A report remains readable
under `/student/ai/ask?report=<id>` when the AI provider is off or the report is past the first history page.
