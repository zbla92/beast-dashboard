# Access — read this before exposing anything

The dashboard drives Claude sessions that run commands as your user; whoever it lets in owns the machine. Two things
protect it: *who can connect*, described here, and [paired devices](#paired-devices), which you turn on yourself. Until
you do, everything that can connect gets in.

- requests from `127.0.0.1` and from the **Tailscale** range (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`)
  are accepted;
- everything else gets `403`.

So the model is: install Tailscale on the server and on your phone/laptop, and reach the dashboard
at `http://100.x.y.z:8787` from anywhere in the world, over WireGuard, with no port open to the
internet. That is what it was built for.

**No Tailscale?** Use an SSH tunnel and open `http://localhost:8787`:

```bash
ssh -L 8787:localhost:8787 myserver
```

Another private network (a WireGuard net, a LAN)? The dashboard listens only on `127.0.0.1` and on the machine's
Tailscale addresses, so it cannot be opened at a LAN or WireGuard address, and `allowedPrefixes` alone does not change
that. Run the SSH tunnel above over that network instead. Do **not** put the dashboard on a public IP or behind
a plain reverse proxy.

The IP check alone would still let any web page open in your laptop's or phone's browser (which *is*
on the tailnet) talk to the dashboard. So it also only answers to its own names — `localhost`, IP
addresses, the machine's own short name and the `*.ts.net` names of its own tailnet — and refuses requests from any other origin (another host
*or another port*, `Sec-Fetch-Site: cross-site`). Reach it by another name (e.g. `devbox.local`, `devbox.lan`, a short name from your hosts file)? Add that to
`allowedHosts` in `state/settings.json` and restart (`systemctl --user restart beast-dash`).

The port must never be reachable from outside your tailnet / LAN (keep the firewall closed), also with paired devices on. Requests that come in through Tailscale Funnel are refused.

If the page says *forbidden (unknown Host)*, you open it by a name that isn't an IP,
`localhost` or the machine's own name — add it to `allowedHosts` as above.

## Paired devices

Each device proves once that it is yours. Without this, any device on your tailnet and any program on the machine can use
the dashboard.

1. On your computer, open ⚙ **Settings → Connection**, press **Connect a phone → Show QR code** and scan it with the phone's
   camera. The code works once, for 5 minutes. **No camera? Type it** shows the address and the code as text.
2. The paired devices are listed below it, each with **Remove**.

To let in only paired devices, run `bin/bd-pair list` in the dashboard's folder on the machine to see who is not paired
and would stop working, then `bin/bd-pair on`. A computer that is not paired then gets a page that asks for a code: take
it from **Show QR code** on a paired device or from `bin/bd-pair`. For the phone app see [The phone app](#the-phone-app).

| State | What happens |
|---|---|
| no device paired | nothing is checked, as before |
| at least one paired | nothing is refused; `bin/bd-pair list` shows the callers that are not paired |
| refusing turned on | `/api/` answers 401 to everything that is not paired, and the page asks for a code |

Turning it on also closes open pages that are not paired and removes push registrations that belong to no paired device,
so turn push on again on a device you paired late.

**Lost a phone?** Remove it, and check that refusing is on. **Remove** then takes effect at once: its open page stops, its
notifications stop, and it has to pair again. While nothing is refused, a removed device still gets in like any other.

**Locked out, or no paired device at hand?** Run `bin/bd-pair` in the dashboard's folder on the machine and type the code
it prints. It always works, because it uses a key only your user can read (`state/local-token`). `bin/bd-pair list` shows
the devices, `remove <id>` removes one, `off` stops refusing.

Good to know:

- The browser keeps a cookie that scripts on the page cannot read. It lasts 400 days and is renewed each time you open the page.
  A device that was not used for 400 days has to pair again.
- After 30 wrong codes in a minute an address has to wait for the next minute. Others can still pair, and the one that guesses
  shows in `bin/bd-pair list`.
- The HTTPS address and `http://<ip>:8787` count as two: pair the one you use. Over plain HTTP the browser also sends the
  cookie to other ports on the same address, so your own dev servers there could read it. HTTPS avoids that, except for
  other HTTPS ports of the same name (`tailscale serve --https=<port>`): serve only programs you trust there.
- The commands in `bin/` and the Claude hooks send the key by themselves. A script of your own on the machine sends it with
  `curl -K <(bin/local-key.sh 8787) http://127.0.0.1:8787/api/state`. The key is sent only when your own user holds the
  port, and works only from the machine itself.
- Any program that runs as your user, including a chat, can read that key. Pairing keeps out other devices and other
  users of the machine, not your own agents.
- Any number of devices can pair. The list is in `state/pairing.json`, without the keys themselves. If that file is
  damaged, everything is refused until you pair again with `bin/bd-pair`.
- Both files are left out of the backups. After restoring one, pair the devices again.

## On a VPS

Same steps. `./install.sh` works on any systemd distro as an unprivileged user; it needs `sudo`
for (linger + the ufw rule) and tells you if it can't. Tailscale on the VPS + Tailscale on the
phone is the whole networking story — the VPS firewall can stay closed except for SSH.

## HTTPS, push notifications and the phone

Push notifications and "Add to Home Screen" as a real app need a secure origin. Tailscale gives
you one for free:

1. Once, in the Tailscale admin console: **DNS → HTTPS Certificates → Enable**.
2. On the server: `./bin/enable-https.sh` — sets up `tailscale serve` so that
   `https://<server>.<tailnet>.ts.net/` is the dashboard. Tailnet-only; nothing is published to the internet.
3. Open the HTTPS URL on the phone and laptop → ⚙ **Settings → Notifications → Push → Enable**.

Plain `http://<ip>:8787` keeps working; only push, the installable page and [the phone app](#the-phone-app) need HTTPS.

On iPhone, add the page to the Home Screen (Share → Add to Home Screen): you get a full-screen
app and notifications. The dark launch picture is taken when the app is added: if yours still starts white, remove it from
the Home Screen and add it again.

<p align="center"><img src="../screenshots/phone-home.png" width="320" alt="Mission Control on the phone"></p>

## The phone app

Beast is a native app for iPhone (iOS 17 and up) and Android (8 and up) that talks to your own dashboard. It has an
overview of the machine and your plans, the list of chats and the chats themselves: reading, sending, queueing and
stopping, photos and files, dictation, answering permission requests and questions, side chats and starting a new chat.
Code, analytics, bots and the dashboard's settings stay on the web page, and the app has a button that opens it.

![The phone app: the overview, the list of chats, a permission request and a diff](../screenshots/phone-app.png)

The app is built from its own project and is not part of this repository. It is still in testing:

- **iPhone:** open <https://testflight.apple.com/join/wHmVn8dr> on the phone. It installs through TestFlight, Apple's app
  for test versions, and anyone with the link can join. **Settings → Connection → Connect a phone → Show QR code → No app
  yet? Get it** shows the link as a QR code.
- **Android:** open <https://beastcode.farmablaz.com/android> on the phone, signed in with its Google account, join the
  test and install the app from Google Play. Anyone can join. The same window has this link too, under **Android**.

It needs two things first, both described above: **Tailscale** on the server and on the phone, and the **HTTPS
address** ([how to turn it on](#https-push-notifications-and-the-phone)). The app does not connect to a plain
`http://` address.

1. On a paired device, or on your computer while nothing is paired yet, open ⚙ **Settings → Connection → Connect a
   phone → Show QR code**.
2. Scan the QR code with the phone's camera, or with **Scan QR code** in the app. The app opens with the address and the code filled in; tap **Connect**.
   Or open the app and type the HTTPS address and the code yourself.

The phone is now one of your [paired devices](#paired-devices). The web page that the app opens in the phone's browser
counts as another one, so with refusing turned on it asks for its own code. If you used the earlier iPhone app, the one
that showed the web page, pair the phone once more in this one.

### Updates of the app

Many changes reach the phone through your own dashboard, without TestFlight or Google Play. After you update the
dashboard it downloads the app update that belongs to the release from GitHub, and a paired phone takes it when it
connects. The change shows the next time the app starts from the beginning. The phone accepts only an update signed by the
makers of the app and made for its build, over an `https` address; one that does not start is taken back. A change in the
native part of the app still comes through the store.

**Settings → Updates** in the app shows its version and the newest one your dashboard knows. **Restart now** starts a
downloaded update at once, and when a version has to come from the store the button opens TestFlight or Google Play.

### Removing a phone

**Disconnect** in the app's settings turns its notifications off, deletes the saved chats and the key from the phone
and removes the phone from the list of paired devices. Without a connection to the server the entry stays: remove it in
⚙ **Settings → Connection**, with **Remove** next to the phone. For a lost phone do the same, and check that refusing is
on.

### Android notifications

Allow notifications when the app asks. The server needs no setup and no Google project: the app uses web push, which
goes through Google, so the phone needs Google Play services. Google sees which phone gets a notification, when and how
big it is, but not the text, which is encrypted for the app. You can allow or deny a permission request, or reply,
from the notification once the phone is unlocked. If Chrome on the same phone also has web push on for the dashboard,
turn that off there, or every notification comes twice.

### The iPhone app and Apple notifications

Notifications on the iPhone go through Apple (APNs), and nothing is sent that way until the server has an Apple push
key. The key must belong to the Apple team that the app was built under, so for notifications on your own server,
build the app under your own team:

1. In your Apple Developer account, create a key for Apple Push Notifications and download the `.p8` file.
2. Put these in `state/apns.env`, readable only by you (mode `0600`):

   | Name | Value |
   |---|---|
   | `APNS_KEY_B64` | the `.p8` file as one base64 line |
   | `APNS_KEY_ID` | the id of that key |
   | `APNS_TEAM_ID` | your Apple team id |
   | `APNS_TOPIC` | the bundle id the app was built with |

**What Apple sees:** which device gets a notification and when, its size, your app's bundle id, a hash that groups
the notifications of one chat, and the generic text *Beast Code · Open the app*. **What it cannot see:** the real
title and text and the commands. The server encrypts them with a key made on the phone. The hash is made from the chat's
id, so somebody who guesses that id can check the guess.

You can allow or deny a permission request, or reply, from the notification once the phone is unlocked.

If the same phone also has web push on for the Home Screen page, every notification comes twice. Open that page →
⚙ Settings → **Push → Disable**.

`GET /api/version` gives an app two numbers, and `api` is raised when the server gains something an app needs.
`apiMin` is raised only when a change breaks apps made for an older number.
