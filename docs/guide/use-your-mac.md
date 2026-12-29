# Use your Mac from a Linux machine

Xcode, the iOS simulator and code signing exist only on macOS. If Beast Code runs on a Linux machine and you also have a
Mac, every chat can build, test and sign on that Mac. The chat, its files, git and its history stay on the Linux
machine; the Mac gets a copy of the working tree and runs the command.

Nothing is installed on the Mac, and no second dashboard runs there. It needs ssh, the developer tools and, for iOS
work, Xcode.

## Turn it on

Wake the Mac, then press **Settings → Connection → Connect a Mac → Start the agent**. A new chat opens and the agent does
the rest:

1. It finds the Mac on Tailscale or on the local network. You type no address.
2. It signs in. If the Mac does not know this machine yet, you get one line to paste into Terminal on the Mac. The line
   also copies your user name there, so you only paste it back into the chat. If the Mac does not answer, the agent tells
   you where to turn on **Remote Login**.
3. It checks git, Xcode, the logged-in user and the sleep settings, and says what is ready, what is missing and how to
   fix it.

Only the chat started with that button can connect a Mac; any other chat is refused. After a restart of the dashboard
the button has to be pressed again. **Test** in the same place repeats the check later, and offers the agent when
something is wrong. Without git the
Mac is not connected. Without Xcode or a logged-in user it is, with less it can do.

The line you paste holds the public half of this machine's ssh key. If the machine had no key, one is made in `~/.ssh`.
The private half is never shown or sent. A key with a passphrase cannot be used, because nobody is there to type it;
name another key for the Mac in `~/.ssh/config`.

New chats know that a Mac is connected. A chat that is already running learns it when its Claude process next starts.
**Disconnect** in the same place turns it off. The copies on the Mac stay until you delete them.

## What a chat can run

You don't type these yourself; ask the chat to build the app. `bd-mac --help` has the details.

| | |
|---|---|
| `bd-mac run -- <command>` | send the working tree, run the command in the copy, stream its output |
| `bd-mac run --gui -- <command>` | the same in the session of the logged-in user: codesign, archive, upload |
| `bd-mac pull` | bring files changed on the Mac back into the working tree |
| `bd-mac shot` | save a screenshot of the booted simulator |
| `bd-mac get <path>` | copy a file or folder from the Mac |
| `bd-mac wait`, `bd-mac status` | wait until the Mac answers, or ask whether it does |

Each working tree has its own copy in `~/beast-mac` on the Mac. Uncommitted and new files are sent too. Files that git
ignores, such as `Pods`, `node_modules` and `.env`, are not: they are made once on the Mac, and they stay there, so the
next build is fast. Submodules are not sent.

A file somebody edited in the copy is never overwritten. The next run stops and asks for `bd-mac pull`.

## When the Mac sleeps

A command keeps the Mac awake while it runs, but closing the lid still puts it to sleep. When the Mac does not answer,
the chat is told so within about a minute and can go on with other work or wait for it. Nothing wakes the Mac by itself.

To let chats use a MacBook while you are away, plug it in, leave the lid open and turn on **System Settings → Battery →
Options → Prevent automatic sleeping on power adapter when the display is off**. The screen still turns off and locks.
Builds run on a locked Mac. If signing waits or fails there, unlock it.

## What asks and what does not

**Every chat gets a shell on your Mac, as your user, and does not ask before it runs something.** That includes builds,
`sudo` if the Mac allows it without a password, certificates and uploads to TestFlight. Connect a Mac only if you are
fine with that. The dashboard refuses a chat that tries to connect one.

One thing asks: a command that deletes files outside its own copy shows a card with the command and the paths, and
waits up to 10 minutes for **Allow**. Temporary folders and Xcode's `DerivedData` are free. A bot is refused without a
card.

That check reads the command. It stops mistakes, not an attacker: a script that deletes files inside itself is not seen.

## Exit codes

A command's own exit code is passed on. These are from `bd-mac`, with a line that starts with `bd-mac:`.

| Code | Meaning |
|---|---|
| 90 | no Mac is connected |
| 91 | the Mac is asleep or offline |
| 92 | the copy on the Mac was edited, run `bd-mac pull` |
| 93 | you declined, or did not answer in time |

## When something is off

- **It does not answer.** Wake the Mac, check Remote Login, and check that Tailscale runs on both machines.
- **Another identity than before.** The Mac was reinstalled, or another machine has its name. If you know why, run the
  `ssh-keygen -R` line the screen shows.
- **codesign fails with `errSecInternalComponent`.** The command ran without `--gui`, or nobody is logged in on the
  screen of the Mac.
- **Xcode asks for its license.** Run `sudo xcodebuild -license accept` on the Mac.
