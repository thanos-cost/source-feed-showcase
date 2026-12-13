# Operating Source Feed

This page holds the operating detail behind the [README](../README.md). It describes the author's setup on a Mac. Change the paths, times and services to fit yours.

## Projects and profiles

Every visible folder inside `projectsFolder` that is a git repository with a `.git` folder is a project. Linked worktrees, and folders of notes or caches beside the projects, are ignored. You switch a project's feed on or off on the Profiles page. Items per day on the same page sets how many items its edition holds, from 1 to 50, with 5 as the default.

On the next run, a switched-on project without a `source-feed-profile.md` gets one, written by a small AI model (Claude Haiku). The model reads the project's README, context documents, dependency names, recent commit titles from `git` and open issue titles from `gh`. It writes four parts: a summary, search terms, questions and interests, and things to avoid.

The summary and search terms start approved. Once you edit either, public search and item explanations only receive approved text until you approve the edit on the Profiles page.

A profile rewrite is the one exception. When a project has changed a lot, the next run's rewrite request reads the current profile text, approved or not, because rewrites happen without asking. The rewrite keeps your wording where it still fits. The text it replaces goes to the database table `profile_history`. Apart from the profile file, the engine writes nothing in a project.

## Paid features and the monthly cap

Every paid feature is off until you switch it on in `config.json`:

```json
{
  "paid": {
    "profiles": true,
    "notes": true,
    "briefings": true,
    "focusedSearch": true,
    "scoring": true,
    "monthlyCapUsd": 5
  }
}
```

| Switch | What it pays for | Key it needs |
|---|---|---|
| `profiles` | A model writes and rewrites each project's profile. | `ANTHROPIC_API_KEY` |
| `notes` | The two-line "why it matters" note on each selected item. | `ANTHROPIC_API_KEY` |
| `briefings` | A longer briefing, written when you press Read more. | `ANTHROPIC_API_KEY` |
| `focusedSearch` | A model writes searches per project and a web search service runs them. Each project must also be switched on for it on the Profiles page. | `ANTHROPIC_API_KEY` and `PARALLEL_API_KEY` |
| `scoring` | A second ranking stage rates the leading candidates. | `TYPESAFE_API_KEY` |

Keys live in a secrets file outside the repository and the data folder, one `NAME='value'` line per key. The default is `~/Library/Application Support/Source Feed/config/secrets.env`. Pass `--secrets FILE` or set `SOURCE_FEED_SECRETS` to use another file. The page server only reports whether a key is present. It never shows a value.

Each paid request is recorded in a ledger in the database and counts towards one monthly cap, `paid.monthlyCapUsd`, which defaults to 5 US dollars. Before a request, the engine checks the request's worst-case cost against the cap. A request with an unknown cost is held against the cap at its worst case.

When a switch is off, a key is missing, the cap is reached or a request fails, nothing paid happens and items still appear. For profiles, that means a project without a profile has no edition, an existing profile stays as it is, and the run log says why. A failed profile write or rewrite is retried the next day. After three failed days in a row it stops until the project's files or profile change.

A search term the model writes is kept only if it is a short plain phrase with no web address, domain name or email address in it. On a day `git` or `gh` cannot be asked, a project is not checked for change, so an outage never causes a rewrite. An edit you save while a rewrite is being written is kept, and the rewrite waits for the next day.

## Sending items to Desk

Desk is the author's private task app. It is not part of this repository. Each item has a Send to Desk button. The button sends the headline, the link, the note, the source's summary and the briefing, when the item has them, with the project's name and folder. Desk files it as a Work task. The button then shows Sent to Desk, Already on Desk or Desk is down.

Without Desk, the button shows Desk is down and nothing else happens. To send items to your own tool, change `src/engine/send-to-tasks.ts`, which posts JSON to `<deskUrl>/api/source-feed/tasks`. The address is read from `config.json` on every send and defaults to `http://127.0.0.1:7780`:

```json
{ "deskUrl": "http://127.0.0.1:7780" }
```

## Using it on an iPhone through Tailscale

The engine and the page server stay on the Mac. Tailscale gives the Mac a private https address that only devices signed in to your Tailscale account can open. The server keeps listening on 127.0.0.1 only, so nothing is opened to your home Wi-Fi or the internet. The Mac must be on and awake for the phone to load the page.

1. Install Tailscale on the Mac (from tailscale.com or the Mac App Store) and on the iPhone (App Store).
2. Sign in to the same Tailscale account on both.
3. In the Tailscale admin page (login.tailscale.com), open DNS and switch on MagicDNS and HTTPS Certificates.
4. On the Mac, find the Mac's Tailscale name with `tailscale status --self --json | grep DNSName`. It looks like `my-mac.tail1234.ts.net`. Drop the final dot.
5. Add that name to `config.json` in the data folder, then restart the page server:

   ```json
   { "allowedHosts": ["my-mac.tail1234.ts.net"] }
   ```

6. Start the page server with `npm run serve`, or see "Starting the page server at login" below. Then forward the Tailscale address to it with `tailscale serve --bg 4321`. This setting survives restarts. `tailscale serve status` shows it and `tailscale serve reset` removes it. Never use `tailscale funnel`, which would put the page on the public internet.
7. On the iPhone, with Tailscale connected, open `https://my-mac.tail1234.ts.net/` in Safari.
8. To use it like an app, tap Share, then Add to Home Screen. Source Feed gets its own icon and opens full screen. The Mac must still be awake.

The server answers only the loopback names and the names in `allowedHosts`. It accepts writes only from a loopback origin or the `https://` origin of an allowed name, so another website cannot write to it.

## Scheduling with launchd

Two launchd agents are available. Each is off until you switch it on, and switching one off leaves the other alone.

The daily run (label `local.source-feed.daily`) runs `run` at a set time, 07:00 by default:

```sh
node src/cli.ts schedule on --data DIR --at 07:00
node src/cli.ts schedule status
node src/cli.ts schedule off
```

The page server at login (label `local.source-feed.server`) starts the server when you log in and restarts it if it stops:

```sh
npm run build                                          # build the page once, and again after each update
node src/cli.ts serve-at-login on --data DIR --port 4321
node src/cli.ts serve-at-login status
node src/cli.ts serve-at-login off
```

Their output goes to `logs/schedule-output.log` and `logs/server-output.log` in the data folder. Opening the page also starts a run when the last finished run is over six hours old.

## Backups and replay

```sh
node src/cli.ts backup --to FOLDER [--data DIR]       # back up the data folder
node src/cli.ts restore --from FOLDER --data NEWDIR   # restore a backup into a new folder
node src/cli.ts replay [--data DIR]                   # run stored reactions back through the ranking and print a quality number
```
