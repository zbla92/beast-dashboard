# Configuration

Everything lives in `state/` (gitignored) and is edited through ⚙ Settings, which writes
`state/settings.json`. The keys and their defaults are in [`lib/settings.js`](../../lib/settings.js). Keys of
features that are gone (from before 4.0) stay in the file and are ignored:

| Key | Default | What |
|---|---|---|
| `devRoot` | `~/dev` | folder to scan for projects |
| `scanDepth` | `4` | how deep to look |
| `port` | `8787` | HTTP port |
| `sshHost` | `''` | your laptop's ssh alias for this server (copied ssh commands) — see [the ssh config block](install.md#the-ssh-config-block) |
| `publicHost` | auto | host used in generated links (defaults to the Tailscale IPv4) |
| `allowedPrefixes` | `[]` | extra client IP prefixes the access check accepts, e.g. `["10.8.0."]`. It opens no new address: the server listens only on `127.0.0.1` and the machine's Tailscale addresses, so this alone does not make a LAN or WireGuard address work — see [Access](access.md) |
| `allowedHosts` | `[]` | extra host names the dashboard answers to (besides localhost, IPs, the machine's own short name, its own tailnet's `*.ts.net` names and `publicHost`), e.g. `["devbox.lan"]` |
| `autoExpose` | `true` | forward loopback ports onto the tailnet with socat |
| `idleStopHours` | `0` | stop a dev server, process, container stack or emulator outside tmux that no chat has used for this many hours (1 to 72), with one push per sweep; `0` = off. See [Services nobody uses](everyday-use.md#services-nobody-uses) |
| `idleKeep` | `[]` | what is never stopped for being unused: compose project names, container names, `project/label` for a process, or `emulator`. The pin button under Running sets it; a POST replaces the whole list |
| `autoRestore` | `false` | bring Claude sessions back automatically after a reboot, or when all of them stop at once while the dashboard runs; a chat that was cut in the middle of a turn goes on with it |
| `autoResume` | `false` | a chat that hits a usage limit sends "continue" a minute after the limit resets |
| `promptSuggestions` | `false` | on the phone a Claude chat that is done offers the next message above the box; one extra request after every turn, needs Claude Code 2.1.356 or newer |
| `claudeAutoUpdate` | `true` | update Claude Code hourly; off shows an Update button in Mission Control instead |
| `dashUpdate` | `true` | ask GitHub once an hour for a new Beast Code release and show a window with **Update now** — see [Update](install.md#update); `false` sends nothing |
| `countInstall` | `true` | count this install once a day and show the totals of everyone on Home — see [The daily count](install.md#the-daily-count); `false`, or `dashUpdate` off, sends nothing |
| `chatAutoUpgrade` | `true` | move chats to a new Claude Code build once it passes the test start, and idle Codex chats to the current runner after a dashboard update |
| `hiddenNav` | `[]` | sidebar items to hide: `code`, `bots`, `downloads` |
| `accountLabels` | `{personal: 'Personal', company: 'Company'}` | display names of the two Claude logins (`~/.claude`, `~/.claude-company`), and of any other login by its id, Codex ones too |
| `accounts` | `[]` | more logins, e.g. `[{"id": "work", "dir": "~/.claude-work"}]`; `provider: "codex"` makes one a Codex login whose `dir` (named `.codex-<id>`) is its `CODEX_HOME` — see [Codex logins](codex.md) |
| `folderAccounts` | `[]` | the logins a folder and everything under it may use: `{"path": "~/dev/work", "account": "work"}` uses only `work`; add `"accounts": ["work", "cx"]` to allow a set, with `account` the default for a new chat — see [Codex logins](codex.md#folder-logins) |
| `pushContact` | `mailto:admin@example.com` | VAPID contact sent to push services — set it to yours |
| `orgColors` | `{}` | colour per org folder, e.g. `{"work": "#82a8f5"}` (hex or `var(--…)`); unset orgs get one from the palette |
| `orgAccounts` | `{}` | login **New project** suggests for an org, e.g. `{"work": "company"}` |
| `claudeAttach` | `''` | template for *Copy attach command* in the session menu, e.g. `cs {c}{name}` (`{c}` = `-c ` for company sessions, `{name}` = session name without `claude-`) |
| `attachVia` | `ssh` | `ssh` or `mosh` for the copied attach command of other sessions |
| `sleepButton` | `false` | show the Sleep button ([below](#sleep-button-optional)) |
| `shutdownButton` | `false` | show the Shut down button ([below](#shut-down-button-optional)) |
| `notify` | all on | which events push, quiet hours |
| `serverName` | hostname | name in system push titles (*"myserver CPU 92 °C"*) |
| `deviceCache` | `true` | over HTTPS, phones and laptops keep the app files and open without waiting for the network; `false` clears that cache on every device (read on each request, no restart) |
| `plans` | `false` | agents keep plans outside your repos and sessions show them; turning it on links the `plan` command and adds its hook — see [Plans](plans.md) |
| `prefs` | `{clearAfter: 'step', maxSubagents: 0, subagentModel: 'sonnet', planAsk: 'on'}` | set in Settings → How Claude works: when to clear (`step`, `phase`, `off`), the most subagents a chat runs at a time (`0` = no limit), the default subagent model (`sonnet`, `haiku`, `inherit`) and whether a chat asks before a large request if it should make a plan — see [Agent rules](agent-rules.md#the-prefs-set) |
| `seenVersion` | set by the dashboard | the version whose What's new you have seen; Help opens on What's new when the running version is newer, and an install from before 4.3 starts at `4.2.1` |
| `windowStart` | off | per login: send one message at a set time so the 5-hour window starts early (Settings → Claude accounts); not offered for a Codex login |
| `memoryScope` | `own` | whose old chats `bd-recall` reads: `own` = the chats of the login that asks, `all` = every login, so Claude on one login may read text from another — see [Search inside old chats](memory.md#bd-recall) |
| `pastedGuard` | `true` | the hook that stops a search of the whole upload folder or another project's folder; change it in Settings → Sessions or with `node bin/install-hooks.js --no-pasted-guard` or `--pasted-guard` — see [Uploaded files](claude-code.md#uploaded-files) |

**Cached app.** On HTTPS the service worker keeps the app shell, scripts, styles and fonts on the
device, so the page paints at once and a new version is fetched in the background (the page reloads
into it when idle, as before). If one device looks broken: ⚙ Settings → **Cached app on this device →
Clear**, or open `/?reset-cache`. Plain HTTP has no service worker and loads from the server as always.
Pictures stay in the browser's own cache, which checks each one with the server before showing it.

Nightly and before an update, `state/` is tarred into `state-backups/` (also gitignored): the newest 7 nightly
and 3 update backups are kept — download the latest from Settings.
The Apple push key (`apns.env`) and the devices registered for push (`push-ios.json`, `push.json`) are left out: keep the
`.p8` file, and turn push on again on each device after restoring a backup. The [paired devices](access.md#paired-devices)
(`pairing.json`, `local-token`) are left out too, so a restored copy starts with none. Only your user can read both folders.
**Keep both folders out of git**: `state/push.json` holds the VAPID private key and your push
subscriptions.

## Tunnels

**Settings → Tools → Tunnels.** Ports that running projects bind on `127.0.0.1` are forwarded onto the Tailscale IP with
`socat`, so `http://100.x.y.z:5173` opens from any of your devices. **Rebuild all** helps after a resume, and any other
port can be exposed by hand. For the rare service that must be `localhost` on your laptop, `mac/beast-tunnel.sh` opens an
`ssh -L` from there.

## Full screen

In desktop Chrome or Edge over HTTPS, the first click in a full screen window hands Esc to the page: a short Esc closes
dialogs, Downloads and previews and says *Press Esc again to leave full screen*; a second Esc within a few seconds leaves.

## macOS menubar

`mac/beast-menubar.sh` is an xbar/SwiftBar plugin that shows in the menubar how many sessions need you.
With [paired devices](access.md#paired-devices) on, pair it once: `mac/beast-menubar.sh pair <code>`.

## Process probe (optional)

Every tick reads the process table, the listening ports and the GPU.
By default Node walks `/proc`, spawns `ss` and `nvidia-smi`; with a Rust toolchain a small helper
in `probe/` (no crates) does it in under half the time and without blocking the event loop:

```bash
bin/probe-mode.sh build    # cargo build --release
bin/probe-mode.sh rust     # use it (restarts the service)
bin/probe-mode.sh node     # back to the Node path
bin/probe-mode.sh status
```

If the helper fails three times in a row the dashboard falls back to Node on its own; `host.probe`
in `/api/state` says which path is live.

## Project icons

Every project and every org folder gets a tile. Beast Code looks for an icon in the project itself, in this
order: the `expo.icon` of `app.json`, `app/icon.(png|svg)` and `app/favicon.ico` (Next.js), a
`favicon*` / `icon*` / `apple-touch-icon*` / `logo*` file under `public/` or `static/`, `assets/icon.png`,
`src/assets/`, and finally the Android (`mipmap-xxxhdpi/ic_launcher.png`) or iOS (`AppIcon.appiconset`)
launcher icon. SVG wins over PNG, PNG over ICO; files over 512 KB are skipped. Nothing found → a glyph
for the stack (Next, React, Expo, Node, Python, Docker, …).

## Sleep button (optional)

For a desktop that should not run all night: set `sleepButton: true` and ⚙ Settings gets a **Power → Sleep** row. Sleep also appears under the ⌘K (Ctrl+K) list.
It sets an RTC alarm for the next weekday (Mon–Fri 07:00) and suspends the machine; the dashboard shows when
it will wake. It needs passwordless sudo for exactly two commands, e.g. in `/etc/sudoers.d/beast-sleep`:

```
youruser ALL=(root) NOPASSWD: /usr/sbin/rtcwake, /usr/bin/systemd-run
```

## Shut down button (optional)

For a laptop or desktop you switch off at the end of the day: set `shutdownButton: true` and ⚙ Settings gets a
**Power → Shut down** row. Shut down also appears under the ⌘K (Ctrl+K) list. It powers the machine off a few seconds after you confirm (so the answer still reaches
your phone). Nothing switches it back on over the network: someone has to press its power key. Don't turn it on for a
server you can't reach physically.

On Linux it needs systemd. If logind lets your user power off without a password (true for a desktop or laptop you
are logged in to; check with `busctl call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager CanPowerOff`,
it should say `"yes"`), nothing else is needed. Otherwise it goes through sudo with the same `systemd-run` line as the
Sleep button. On macOS it needs `youruser ALL=(root) NOPASSWD: /sbin/shutdown -h now`. If the machine is still on
half a minute later, the row says why and a push tells you.

## Voice input (Whisper)

Optional. `bin/setup-whisper.sh` makes `whisper/.venv` with [faster-whisper](https://github.com/SYSTRAN/faster-whisper)
(plus the CUDA 12 libraries when there is an NVIDIA GPU, or Parakeet and TinyASR when there isn't, see below) and installs
the `beast-whisper` user unit. It is **not** started at boot: pressing the mic starts it (the model loads in 1–3 s while
you already talk — the recording is buffered), and it exits a minute after the last use, so the GPU isn't held.

- Settings in `whisper/whisper.env` (from `whisper.env.example`): model, device (`auto` = GPU if there is one,
  else CPU int8), engine, the languages you speak (`WHISPER_LANGS`, English and Serbian by default), a prompt
  per language (`WHISPER_PROMPT_EN`, none by default; `WHISPER_PROMPT_SR`, falling back to
  `WHISPER_PROMPT`, which also serves every other language), regex fixes for words it keeps mishearing.
- You don't pick a language: the service hears it from the recording and never picks one outside `WHISPER_LANGS`. When
  it was a close call (`WHISPER_HINT_PROB`), a *Was that Serbian?* note offers **Redo** with the kept recording. One
  recording is written in one language. Serbian is written in ekavian; `WHISPER_LANGS='en,bs'` or `'en,hr'` writes
  ijekavian. Only the browser speech fallback can't hear the language: there the **EN** / **SR** pill in the recording
  bar sets it, per chat.
- On a GPU (`large-v3-turbo`) a 30 s recording transcribes in well under a second; idle, the loaded model
  costs a few hundred MB of RAM and ~2 GB of VRAM, nothing else.
- **Without an NVIDIA GPU** (every Mac, most laptops) English goes to NVIDIA's
  [Parakeet v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) on the CPU, through
  [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), instead of Whisper. It runs on the machine like Whisper does; no
  audio leaves it. On 4 desktop CPU cores a 15 s recording takes under half a second instead of about 7 s, with the same
  accuracy. It takes 660 MB on disk. What Parakeet can't make sense of isn't English: Serbian, Bosnian and Croatian then
  go to [TinyASR](https://github.com/dkaraush/tinyasr) (35 MB; GPL-3.0, downloaded by the setup and not part of this
  repo), also on the CPU. On 2 desktop CPU cores a 38 s Serbian recording took about 5 s instead of 14 s, and on
  read-aloud test sentences it got 6% of the words wrong, Whisper 14%. Other languages stay on Whisper, which loads on
  the first such recording; `WHISPER_MODEL='small'` makes those faster and less accurate. Parakeet and TinyASR don't use
  the prompts; the regex fixes still apply. `WHISPER_ENGINE='whisper'` in `whisper/whisper.env` turns both off. An
  install from before 4.15 gets them by running `bin/setup-whisper.sh` again.
- The message box becomes the recording bar: *Starting mic…* until the microphone is really live, then a beep —
  iOS takes a moment (and home-screen apps ask for the mic again after being killed). While you talk, a
  wave moves with your voice. The **X** throws the recording away.
- No streaming: the whole recording goes to Whisper once, on the **check mark**, and the text lands in the message
  box for you to fix and send. One pass over the full audio is more accurate than re-transcribing a
  half-finished recording, and the GPU only works for that one pass.

Without it the mic uses the browser's own speech recognition (Safari / Chrome), right away.

If Whisper is installed but can't start (a broken venv, a model that fails to load), Stop no longer waits it out. The
dashboard notices the service failed and stops it, and the recording stays in the bar with **Try again**, **Say it
again** (browser speech) and **Discard**. For the next 5 minutes the mic uses the browser; **Try again** always tries
Whisper. The unit doesn't restart itself, the dashboard starts it when it is needed.
