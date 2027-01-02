# The guide

Ten minutes, and you know everything you need every day. Details are in the [reference](README.md#reference); you can
skip it until you miss something. The same help is in the app: press **?**.

## What it is

Beast Code runs your Claude Code chats on a machine that stays on, and shows them on your laptop and your phone. A chat
keeps working when you close the laptop. When it needs you, your phone tells you.

Four words cover most of it:

- **Session**: one chat with Claude, in one project. It lives on the server, not in your browser.
- **Mission Control**: the page you start on. The machine, your limits, and what is running.
- **Plan**: work too big for one chat, kept as a list of steps.
- **Bot**: a helper you teach once and ask from any chat.

## First run

[Install](install.md) it, then open the address the installer prints. Mission Control shows a card with four steps, and
each one is ticked when it is really done:

1. **Sign in to Claude.** Press the button, sign in on the page that opens, paste the code back.
2. **Projects folder.** The folder your repositories are in, usually `~/dev`.
3. **First chat.** Write what you want done.
4. **Your phone.** Install Tailscale on it and open the address on the card. Push needs HTTPS, see [below](#on-the-phone).

**Skip setup** closes the card. You can still sign in later with the **Authenticate** button at the top, and choose the
folder in **Settings → Connection**.

## Mission Control

![Mission Control: the machine, what is happening now, limits, spend, what is running and AI health](../screenshots/home.png)

From top to bottom:

- **The machine.** Each row in the CPU picture is one core over the last minutes; bright means busy. Next to it are
  memory, GPU, network and disk. A click on a tile shows the last 24 hours.
- **Now.** How many chats are working, how many need you, what you spent today against a usual day, and what is not
  committed yet.
- **Limits and spend.** How much of the 5-hour and weekly limits is used. The small mark on the bar is how much of the
  time has passed: if the bar is behind the mark, you are fine.
- **Running.** Dev servers and containers with their ports. Click a port to open it, the square to stop it. With
  [Stop idle services](#services-nobody-uses) on, the pin keeps one running.
- **AI health.** Eight numbers that show whether the work with Claude goes better or worse than last week. Click one to
  see what is behind it.

## Services nobody uses

Set **Settings → Tools → Stop idle services** to a number of hours, and what no chat has used for that long is stopped:
processes with a port outside tmux, containers and the Android emulator. You get a push that says what stopped.

**What counts as use:**

- A chat runs a command that names the service (its container, its port, `docker` with its compose project, or `adb`
  and the like for the emulator) or works with files in its folder.
- A chat works in that folder, or a chat that used the service is still busy, for example with a long test. A chat that
  waits for you is not busy.
- Something is connected to a published port, or traffic reaches its containers from outside their own network. The
  dashboard's own health check does not count, and neither do containers talking to each other.
- It works hard on the CPU.

A compose project is one unit: all its containers stay up while one is used, and they stop together, the databases last.
Stopping removes nothing, so data stays and starting it again brings everything back. A database container that would
lose its data by stopping (started with `--rm`, or with its data in memory) is left running.

To keep one running, press the pin on its row under **Running**. The row then says *kept running* until you press the
pin again. Dev servers inside chats and processes without a port are never stopped. On macOS nothing is stopped.

## The session list

On a laptop it is always on the left. On the phone it is the **Sessions** tab. Every session is one line: the project's
icon, the name, and one mark that says what the chat is doing.

| You see | It means |
|---|---|
| orange **Allow**, **Answer** or **Needs you** | Claude needs your yes, has a question card, or waits for a secret, a password or a login |
| red **Failed** | it stopped on an error |
| **Limit** | the usage limit was reached |
| yellow **Question** | its last message asks you something. A hollow mark: you read it and have not answered |
| a green check, **Done** | finished, and you have not looked yet |
| three moving dots and a time | Claude is working, and for how long |
| **Quiet** | it works, but nothing has come from it for a while, often a long command |
| **No signal** | it should be working, but nothing is heard from it |
| **2 agents**, **1 command** or **3 tasks** | its turn ended and it still waits for subagents or commands |
| **queued** | a message of yours is waiting to go out |
| only the age | at rest, nothing for you to do |
| **CPU 34%** | its commands use that much of the processor |
| a small ring that fills up (laptop), green when the plan is complete | how far the chat's plan is; an amber dot on it means the plan waits for you |

**See more without opening the chat.** Rest the mouse on a row, or tap the mark at the right of the row on the phone. A
card says what the chat does now, what it did before, for how long, and which subagents, commands and servers it has.
Looking there does not mark the chat as read. A question that needs no answer goes away with **No reply needed**: on the
phone in that card, on the laptop in a right-click on the row.

The heading of a project counts its chats: how many need you, are done and work. On the phone a session has two lines:
the name and the age, then the word and what matters now, such as what needs your yes, the question, or the last
message. When chats need you, **3 need you** stands at the top right. Tap it to see only those, and **Show all** to go
back.

The order never changes, so a session is always in the same place. Right-click one to rename it,
mute it or put it aside; on the phone open it first and press the sliders button at the top, or swipe its row for
*Rename*. **Snooze** keeps it quiet for an hour or until the morning.

## Start a chat

![New chat: the folder, login, model and effort with the Open chat button, and project search with recent projects](../screenshots/new-chat.png)

Press the large **New chat** button, choose the project and press **Open chat**. An empty chat opens; write what you want
done in your own words and send it. The login, model and effort stand next to the project if you want others than usual.
Without the mouse: type a few letters of the project, press Enter to choose it and Enter again to open.

To carry on with something older, press **Continue an old chat** on the same screen: every past conversation is there,
and the box on top finds one by any word that was said in it ([how](memory.md)). Or press **⌘K** (Ctrl+K), which jumps to any session or project and finds old chats by the same words; `? exact text` searches for that text.

## Read it and answer

![A chat: your message, Claude's answer and the number of steps it took](../screenshots/chat.png)

Your messages are on the right in a dark grey box, Claude's replies are plain text on the left. When Claude
is done, what it ran, edited and wrote on the way is folded into one line above the answer, such as *Worked for 2m 14s ·
6 steps*; click it to see every step, and a step to see its diff or output.

**The bar next to the title** says where the chat is: working or done and for how long, the plan step it is on (or the
next one), and one thing about git: files not committed, commits not pushed, or *All pushed*. *All pushed* is shown only
when that is certain for every repository the chat works in. It says nothing about a deploy. On the phone it is a second
line under the title, without the plan step.

**While Claude works** you have three choices:

- **After the turn**: your message waits and goes out when Claude is done.
- **Send now**: Claude reads it right away. A command or agent that is running goes on in the background. Good for
  "stop, not that file".
- **Stop** (or Esc): ends the turn. Say what to do instead.

**When Claude needs something** a card appears in the chat, and there is always one thing to do on it: allow or deny a
command, choose an answer, or type a key. A key or a password you type on such a card never becomes part of the
conversation. Never paste one into a message. If you do, a card offers to save it to `.env` instead, but it knows only
private keys and tokens with a known prefix, not passwords.

Useful in the message box:

- Drop or paste a file to attach it, or press the clip. It shows as a thumbnail above the text; × takes it off. You can send while it uploads: the message goes out once the file is in. The mic takes dictation.
- `!git status` runs the command right there and gives Claude the output with your next message.
- **↑** brings back what you sent before.
- Select text in a reply and press **Ask Claude** to ask about exactly that part.
- The button next to a table copies it as text or as an image.

For a quick question that should not disturb the work, open a **side chat** (the fork button, or Ctrl/⌘+Shift+L). It
knows the conversation, answers at once and leaves the main chat's work alone; it changes files only when you ask it to.
**Put into chat** brings its answer back.

In the bottom row of the message box you choose the model and how hard it thinks. The short line next to the microphone shows
how full Claude's memory of this chat is. When a piece of work is done, start a new
chat for the next one: it is faster and cheaper than one endless chat.

## See what changed, and undo it

![The changes beside the chat](../screenshots/changes.png)

The folder button opens the changes next to the chat. Click a line of a diff to comment on it; the comments collect at
the bottom of the screen and go to Claude as one message.

Under every turn that edited files there is a line such as *3 files changed +42 −7* with **Diff** and **Undo**. Undo puts
back only the files that turn changed, and **Redo** brings them back. If you edited one of them yourself in the
meantime, that edit goes too; the question before it says so.

**Code** in the menu shows the same for all your repositories at once: what is not committed, what is not pushed. You can
stage, commit and push from there.

## Bigger work: plans

![A plan beside the chat: steps, and one open question](../screenshots/plan-panel.png)

For work that takes several chats, turn on **Settings → Plans** and ask Claude to make a plan. You see the steps next to
the chat, ticked as they are done, and questions for you on top.

At the bottom of the plan is a switch, **Run to the end**. Turn it on and Claude clears the chat and carries on by itself
until all steps are done. It decides small things on its own, writes them down and lists them at the end. Your phone
stays quiet until the plan is finished or stuck. Turn it off and Claude finishes the step it is on, then stops.

When a plan is finished you can archive it, keep it open, or press **Update plan**: write what to add in the message box
and send, and Claude adds the new steps to the same plan.

## Bots

A bot is worth making when you explain the same thing for the third time. Open **Bots → New bot** and write one sentence
about what it should do.

- **Teach it by talking**: "remember that we always use UTC". What it learned is under **Knowledge**, where you can also
  take it back.
- **Use it from any chat**: "ask the db bot how many people signed up today". Only the answer comes back.
- **When it needs a login or a key** it asks on a card in the chat. **Access** shows what it has and removes it.

## On the phone

![On the phone: Mission Control, sessions, a chat, the changes](../screenshots/phone-strip.png)

Everything is there, with four tabs at the bottom and **New chat** in the middle of them. Three gestures save taps: swipe
the title of an open chat for the next or the previous one, swipe a chat in the list to the left for *New chat* and
*Rename*, and hold a message to copy it or ask about it.

When another chat waits for you, the open one ends with a **Next** line: tap it to go straight there, without the list in
between. The number on the back button says how many others wait. A chat at its usage limit is counted there, but
**Next** passes over it, because you cannot do anything in it yet.

**Settings → Sessions → Suggested reply on the phone** shows a possible next message above the box when Claude is done. A
tap puts it into the box; you still press send. It costs one extra request after every turn, so it is off at first.

To get messages when a chat finishes or needs you:

1. On the server run `./bin/enable-https.sh` once and open the HTTPS address it prints on the phone.
2. On an iPhone, add the page to the Home Screen and open it from there.
3. **Settings → Notifications → Push → Enable**.

You get a push when a chat finished or waits for you, unless you are looking at the dashboard, and when the machine is in
trouble: too hot, out of memory, a runaway process. The same page in Settings chooses which ones and sets quiet
hours, and each chat can be muted on its own.

To get a file onto the phone, tell Claude to put it in Downloads and open **Downloads** at the top of the page.

## Settings worth knowing

Everything has a default that works. These are the ones people change:

| Setting | What it does |
|---|---|
| **How Claude works** | rules and preferences for all your chats; the scan suggests what to turn on |
| **Sessions → Bring chats back after a reboot** | off by default; a banner offers it instead |
| **Sessions → Continue after a usage limit** | the chat goes on by itself when the limit resets |
| **Tools → Stop idle services** | stops [services no chat has used](#services-nobody-uses) for hours |
| **Claude accounts** | a second login, for example one for work, and which folders use it |

## When something is wrong

| What you see | What to do |
|---|---|
| *Can't reach beast* | check that Tailscale is on, on this device and on the server |
| no projects | **Settings → Connection → Projects folder** points to the wrong folder |
| a chat does not move | Options → **Advanced** → **Runner log** shows what it is doing; **Stop**, then write again |
| a session says **Limit** | wait until the limit resets, or turn on *Continue after a usage limit* |
| the page looks broken on one device | **Settings → Tools → Cached app → Clear** |
| anything else | **Settings → Tools → Diagnostics → Download** makes one file you can send; it has no messages and no keys in it |

A new version shows a window with what is new. **Update now** lets Claude install it in a chat you can watch.
