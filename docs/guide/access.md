# Access — read this before exposing anything

**There is no login screen.** The dashboard drives Claude sessions that run commands as your user; whoever
can reach the port owns the machine. Its only protection is *who can connect*:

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

Another private network (a WireGuard net, a LAN)? Add its prefix to `allowedPrefixes` in
`state/settings.json`, e.g. `["10.8.0."]`. Do **not** put the dashboard on a public IP or behind
a plain reverse proxy.

The IP check alone would still let any web page open in your laptop's or phone's browser (which *is*
on the tailnet) talk to the dashboard. So it also only answers to its own names — `localhost`, IP
addresses, `*.ts.net`, short host names — and refuses requests from any other origin (another host
*or another port*, `Sec-Fetch-Site: cross-site`). Reach it by another DNS name (e.g. `devbox.local`, `devbox.lan`)? Add that to
`allowedHosts` in `state/settings.json` and restart (`systemctl --user restart beast-dash`).

The dashboard port has no login of its own, so it must never be reachable from outside your tailnet / LAN
(keep the firewall closed).

If the page says *forbidden (unknown Host)*, you open it by a name that isn't an IP,
`localhost` or `*.ts.net` — add it to `allowedHosts` as above.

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
3. Open the HTTPS URL on the phone and laptop → ⚙ Settings → **Push → Enable on this device**.

Plain `http://<ip>:8787` keeps working; only push and the installable app need HTTPS.

On iPhone, add the page to the Home Screen (Share → Add to Home Screen): you get a full-screen
app and notifications. The dark launch picture is taken when the app is added: if yours still starts white, remove it from
the Home Screen and add it again.

<p align="center"><img src="../screenshots/phone-home.png" width="320" alt="Phone: heavy processes, agents, system"></p>

## The iPhone app and Apple notifications

The iPhone app shows this same dashboard over your tailnet. It is built from its own project, on a Mac, and is not
part of this repository. Web push does not work inside it, so its notifications go through Apple (APNs), and nothing
is sent that way until the server has an Apple push key:

1. In your Apple Developer account, create a key for Apple Push Notifications and download the `.p8` file.
2. Put these in `state/apns.env`, readable only by you (mode `0600`):

   | Name | Value |
   |---|---|
   | `APNS_KEY_B64` | the `.p8` file as one base64 line |
   | `APNS_KEY_ID` | the id of that key |
   | `APNS_TEAM_ID` | your Apple team id |
   | `APNS_TOPIC` | the bundle id the app was built with |

**What Apple sees:** which device gets a notification and when, its size, your app's bundle id, a hash that groups
the notifications of one chat, and the generic text *Beast Dash · Open the app*. **What it cannot see:** the real
title and text and the commands. The server encrypts them with a key made on the phone. The hash is made from the chat's
id, so somebody who guesses that id can check the guess.

If the same phone also has web push on for the Home Screen page, every notification comes twice. Open that page →
⚙ Settings → **Push → Disable**.
