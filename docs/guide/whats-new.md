# What's new

## 4.41.0

- **Every chat shows one mark for what it is doing.** Orange *Allow*, *Answer* or *Needs you* means it waits for you, red
  *Failed* that it stopped, a question mark that it asked something, a green check that it is done. Three moving dots
  and a time mean it works. A chat with only its age is at rest. The same marks are in the list, on Home, in the bar of
  the chat and in the phone app.
- **Rest the mouse on a chat to see what it is doing, without opening it.** A card beside the list says what runs now,
  what came before, for how long, and its subagents, commands and servers. On the phone, tap the mark at the right of
  the row. Looking does not mark the chat as read.
- **A question stays until you answer it.** Reading it is not enough any more: the mark turns hollow and stays. When it
  needs no answer, press *No reply needed*.
- **See which chat eats the processor.** A chat whose commands use a lot shows *CPU 34%* in its row, and the machine card
  on Home says which chats share the load.
- **A project heading counts its chats:** how many need you, are done and work.
- **A chat loads again at once when the phone wakes up.** It could wait up to 30 seconds for a request from before.
- **Less to download after an update, and pull request cards fill in sooner.** Over HTTPS the page is about a fifth smaller,
  and a chat with many pull request links asks for three at a time instead of two.

## 4.40.18

- **A chat is no longer named after a message from another chat.** When another chat wrote first, the name in the list was
  a raw `<cross-session-message` tag. Now it is the text of that message, and your own first message replaces it. A chat
  that already has such a name gets a proper one with your next message in it.
- **Messages from other chats show in the chat again.** You saw the answer but not what it answered. Press the line
  *Message from …* to read the message.
- **A chat that works but waits for you says so.** When a card for a secret, your sudo password, a login or a delete on
  the Mac is open, the list of chats shows an orange dot and *Needs you* beside the working dots, and the chat counts
  as waiting.
- **Deleting on the Mac has Allow and Decline in the phone app too.** The app showed it as a secret, with a field for a
  value and without the paths. The phone gets this by itself from your dashboard.
- **A notification starts with what is needed.** The name of the chat came first, and a long one hid the rest. Now it is
  *Needs permission · chat name*, and a delete on the Mac also says what it is for.
- **The notice *This chat is long* is a card like the others.** It was a bar over the whole width with one big button. Now it
  lines up with the message box, and *Dismiss* is written out.

## 4.40.17

- **Buttons in the Android app take a slower press.** A press that lasted over 0.4 seconds, or where the thumb slid a
  little, did nothing, also on *Restart now* under Updates. The phone gets this by itself from your dashboard.

## 4.40.16

- **The caret in the message box has the right height in Safari.** From the second row on it was taller than the text.
- **Short chat names are no longer cut off in the list of chats.** The text next to the name shrinks first, and a name is
  cut only when it is wider than the whole row.

## 4.40.15

- **See how many installs of Beast Code are in use.** Home shows the number for today, this week and this month, with a
  bar for each of the last 30 days. It is refreshed once an hour. The count began with 4.40.14, so it grows as
  dashboards update. With *Count this install* off, the card is gone too.

## 4.40.14

- **We count how many installs are in use.** Once a day the dashboard sends its version, Linux or Mac, and whether it is
  the first count ever, this week and this month. No ID, nothing about you, your projects or your chats, and the IP
  address is not stored. Switch it off in Settings → Sessions → *Count this install*. See
  [The daily count](install.md#the-daily-count).

## 4.40.13

- **You see which chats have a plan.** The ring of the plan in the list of chats is bigger and in colour: blue while the
  plan runs, amber when it waits for your answer, green when every step is done. It is now also in the list on a phone
  and in the app.

## 4.40.12

- **A background agent's question waits for your answer.** When an agent asked for permission and the chat finished its own
  turn, the card vanished and the agent waited forever. The card now stays until you answer or stop the agent.
- **Not delivered in Codex chats too.** When Codex stops or can't start while your message waits, the message says *Not
  delivered* with *Send again*. Before, it stayed in the queue as if it would still be sent.
- Chats that are already open get both after their next restart.

## 4.40.11

- **An answer no longer vanishes when you reply at once.** When you sent a message within 3 seconds of an answer, that
  answer was hidden until the next one was done. It now stays in the chat.

## 4.40.10

- **Switches in Settings apply at once.** *Save* and *Cancel* show only where there is text to save. Before, *Cancel* kept
  some switches and dropped others. When a switch can't be saved, it goes back and you see the error.
- **Every question is asked in the dashboard's own box**, not in the grey browser dialog.
- **A shorter Options menu in the chat.** *Runner log* and *Restart on new version* are under *Advanced*. *Model* is under
  the message box, where it already was, and on the phone the back button closes the chat.

## 4.40.9

- **The chat stays where you left it.** Writing a long message in Safari, a strip that appears above the message box, a jump
  to a search result and a finger resting at the bottom no longer move the chat or stop it from following the answer.
- **The side chat is steady while it answers.** Your typing, the cursor and selected text stay. Text you typed but didn't
  send is still there when you hide the side chat or open another chat, and a question always goes to the chat you asked it
  in.
- **The list and the open chat say the same.** Both show the same state and the same time for a chat that works, also after
  you allowed something in the middle of a turn. Before, the list could start again at 0 seconds.
- **The same problem is one row.** When a bot or a chat reports it again, the row says how many times.
- **Two chats can't take the same plan step.** `plan start` says which chat already has it, and `--force` takes it over.
- **Backups reach further back.** The newest 7 nightly backups and 3 from updates are kept apart. Before, a day with
  several updates pushed out the older ones.
- **No more see-through cards** in the bot rows, the *Bots at work* box and the question that waits above the chat.
- **App update 27010201.** Scrolling in the phone app stays smooth while other chats work, and the app uses the same rule
  for a working chat as the dashboard.

## 4.40.8

- **Not delivered, with Send again.** When Claude stops or restarts before it took your message in, the message stays in
  the chat with *Not delivered* and a *Send again* button. Before, it vanished. If it did arrive after all, *Send again*
  doesn't send it twice. A chat gets this the next time it starts.
- **Queued messages wait for the usage limit.** They go out after the limit resets, also when the chat was restarted in the
  meantime. Before, they were used up on the limit error.
- **A notification that could not connect is tried again**, twice, and only when it is certain that no device got it.
- **A message that was already sent can't be taken out of the queue.** *Cancel* and *Edit* say so, so the same text doesn't
  go out twice.
- **Bringing chats back after a reboot doesn't stop halfway.** When one chat can't be opened, the rest still come back.
- **App update 27010112.** The phone app shows *Not delivered* too. It stays quiet for the chat you are reading when a link,
  a plan or questions are open over it, and a tap on a notification keeps the chat that is already open.

## 4.40.7

- **Stop says "stopped" only when it stopped.** When the dashboard can't be reached, Stop now shows the error. Before, it
  said "stopped" while Claude kept working.
- **One name for a chat.** The list, the open chat and the messages about it use the same name.
- **Times in the chat list and on a question keep counting.** Before, they stood still until something else changed.
- **Queued messages on the phone.** You read two full lines of the message, with the buttons under it. After *Cancel* you
  have 8 seconds to press *Undo*, which puts the message back in its place.
- **Tidier on a narrow phone.** The top bar stays in one row, a bullet stays next to its link, the copy button no longer
  lies on the code, and small buttons are easier to hit. The bar for a lost connection sits under the header, so it covers
  neither the back button nor the name of the chat.
- **App update 27010111.** The phone app notices a dead connection in 12 seconds, before it could take 45. When it is not
  sure that a new chat started, the button takes you back to the list, so you can't start a second one by mistake.

## 4.40.6

- **A chat cut by a restart goes on by itself.** With *Settings → Sessions → Bring chats back after a reboot* on, a chat
  that was working when the computer went down gets a message after it comes back: check what is already done, don't repeat
  it, and carry on. A chat you stopped, or one that waits for your answer, only comes back.
- **Running out of memory no longer ends the chat.** When a build or a test uses up the memory, only that program is
  stopped and Claude sees that it failed. Before, the whole chat ended with it. Chats that are open now get this too. Linux
  only.
- **The dashboard stays quick under load.** When builds and tests use every core, the dashboard gets its share of the CPU
  first. Linux only.

## 4.40.5

- **App update 27010110: search and filters in Downloads.** In the phone app Downloads moved to the bar at the bottom,
  which shows only icons now. You search the folder by name, tap a kind such as *Images*, *PDF* or *HTML* to see only
  those, and sort by newest, largest or name. Every kind of file has its own icon and colour.

## 4.40.4

- **App update 27010109.** A tighter Mission Control in the phone app: every limit is one line, so the card is less than
  half as tall, and under the title you see how many chats need you, work and are done. The chats that need you come
  first, then the working ones and the plans, and the computer and the spending are below them.

## 4.40.3

- **App update 27010108.** Calmer colours in the phone app: the limit cards are dark again and only the name of the login
  has its colour. In the chats only the name of the project has it.

## 4.40.2

- **App update 27010107.** Mission Control in the phone app opens with the limits of one login, and you swipe sideways, or
  tap a dot, for the next one. The chats that need you come right under it, and the computer after them. Every login has
  the colour it has on the web: on the limits, the spending and the chats. The clock under *Listening* counts again while
  you dictate; it stood at 0:00.

## 4.40.1

- **App update 27010106.** The phone app opens with your chats and numbers as you last saw them, in full colour. While it
  fetches the new ones, the dot at the top sends out a ring, and it turns green when everything is current. After four
  seconds the top also says when that state was saved. Only a lost connection turns the screen grey.

## 4.40.0

- **Attach longer videos.** A file you attach to a chat can now be up to 500 MB instead of 100 MB, and a slow upload is
  no longer cut off after 5 minutes.
- **App update 27010105, from TestFlight or Google Play.** In the phone app, *Photos* is now *Photos, videos*, so you can
  send a video to a chat. On the iPhone, the chat menu opens again after you swipe it away while it is still opening.
  This one is a new build, so the app sends you to the store for it.
- **Every chat notification opens its chat.** When several had waited while you were at the computer, they came as one,
  *3 sessions need you*, which opened only the list. Now each chat sends its own, and a tap opens that chat.

## 4.39.1

- **App update 27010104, from TestFlight or Google Play.** When the phone app closed a menu at the same moment as you
  swiped it away, the whole app could shut down. This one is a new build, so the app sends you to the store for it.

## 4.39.0

- **A chat opens where you start reading.** That is your last message, so you read a long answer from its start. If you
  already read the answer, it opens at what came since. A chat you left scrolled up opens where you left it.
- **Old background updates fold.** A short update from a background task goes under one line, *2 earlier updates*, once
  a newer one follows. Answers to your messages, questions and failures stay in sight, and Find still reaches the rest.
- **App update 27010103.** The phone app does both too.

## 4.38.0

- **Usage limits follow your work.** The 5-hour and weekly numbers now move while your chats are working, not only every
  15 minutes. Claude and Codex report them with their answers, so nothing extra is asked. Limits per model still
  refresh every 15 minutes.
- **App update 27010102.** The phone app shows the same live numbers, and works out your pace from the moment each
  number was read.

## 4.37.3

- **App update 27010101.** The phone app connects with one wait less, so your chats are live a moment sooner when you
  open it or come back to it. You notice it most on a slow network.

## 4.37.2

- **No more banner after the server sleeps.** Port forwards come back by themselves. If one is stuck, press *Rebuild all*
  under **Settings → Tools → Tunnels**.
- **The unused *SSH user* setting is gone.** *SSH host alias* stays for the copied ssh commands.

## 4.37.1

- **Happy New Year! 🎉** The clock just struck midnight, so this release brings no changes, only good wishes. Thank you
  for using Beast Code. May your 2027 have green gates, short chats and limits that never run out. 🥂

## 4.37.0

- **What no chat uses is stopped.** With *Stop idle services* on, the dashboard now goes by what your chats work with,
  not only by traffic and CPU. The row under *Running* says how long it has left, *stops in 40m*.
- **A whole stack stops together.** A compose project is one unit, and its databases go last. Your data stays. Before,
  containers that only talked to each other kept the whole stack up.
- **A restart of the dashboard keeps the clock.** It no longer starts again from zero each time.
- **The Android emulator too.** One that no chat has used is closed like any other service.
- **Keep running.** Press the pin on a row and it is never stopped for being unused.
- **The dashboard asks Docker for less.** Stopped containers are listed only when something changed, so an idle
  machine stays cooler.

## 4.36.0

- **Shorter or simpler, with one tap.** Point at an answer and press *Shorter* or *Simpler*, and Claude writes it again
  that way. On a phone, hold the answer; in the app the two are in the chat menu, for the last answer. What you were
  typing stays in the box.
- **A chat that got too long says so.** After it compacted 3 times by itself, a row above the message box offers
  *Continue fresh*: Claude finishes the step, writes itself a note and goes on with a clean context. Dismiss it once and
  it is gone on every device.

## 4.35.1

- **A link to a file the chat cannot open shows its name.** You saw the raw text `[backlog.md](/path/backlog.md)`. Now
  it is the name with its icon, in grey and not clickable. The full path is in the tooltip.

## 4.35.0

- **Fewer moments without the dashboard.** An update that only changes the page or the guide no longer restarts the
  dashboard. It stays up, and open pages load the new version as before.
- **A tap during a restart is not lost.** Mute, snooze, rename, model and settings are sent again until the dashboard
  answers, for 15 seconds. Anything that starts, sends or deletes is still sent only once, and the message now says that
  it was cut off and to check before you try again.
- **The phone app reports its errors to your dashboard.** They land in the same log as the errors of the web page, and
  go nowhere else.
- **The error log is readable again.** A harmless browser notice about resizing no longer fills it.

## 4.34.1

- **A link to a folder works in the chat.** You saw the raw text `[shop](/path/shop)`. Now it is a link that opens the
  folder with its files. A folder that only holds projects lists those projects.

## 4.34.0

- **A key you gave in another project is one tap away.** The card for a key did not say that another project already has
  one with that name. Now it offers it: *Use the one from shop*. Nothing is taken from another project without your tap.
- **Keep a key for all projects.** Tick *Use in all my projects* on the card and no project asks for it again. A project
  with its own key of that name keeps using that one. `bd-secret --forget NAME --all` drops it.

## 4.33.10

- **Those pictures also show when your dev folder is a link**, or was saved in *Settings* with a slash at the end.

## 4.33.9

- **Pictures and videos show in the chat from any folder in your dev folder.** In a folder that was not a project you saw
  only the text `![caption](/path/picture.png)`. Hidden folders and all other files there stay closed.

## 4.33.8

- **Codex opens the card for a key itself.** It sometimes told you to run `bd-secret` in a terminal, or
  put the key in another file first. It also no longer gets the rule about
  `bd-wait`, which does nothing in a Codex chat.

## 4.33.7

- **The limit bars show where you end up.** The faint part of a bar ends where you will be at the reset if you go on at
  this pace, as in the phone app. The white tick is how much of the window has gone by.
- **The 5-hour limit has an outlook too.** The sidebar says *5h: ~76% at reset*, or the time it runs out.

## 4.33.6

- **The card of a finished plan goes away after *Complete*.** It used to stay at the end of the chat with an *Undo* button.
  *Undo* now shows for 8 seconds in a small message, or in the plan panel when that is open. *Archived* can restore the
  plan any time.

## 4.33.5

- **Killing the chat you are in takes you back.** You land on the page below it, usually Mission Control, and in a phone
  browser on the list of sessions, not on an empty *Pick a session* screen. *Close view* does the same.
- **No false *Kill failed* while the dashboard restarts.** The kill is sent again until the dashboard answers, for 15 seconds.

## 4.33.4

- **The notice about an expired cache is a proper card.** It is as wide as the chat and the message box, says first what
  your next message does, and shows how full the context is. *Compact now* stands out, and on a phone the buttons share
  one row.

## 4.33.3

- **The changes of a turn and undo no longer miss a quick edit.** A file rewritten at the same length in the second it was
  staged or committed was left out of both.

## 4.33.2

- **App update 26123102.** *New chat* on the phone no longer asks for a first message: pick the account, now at the top, and
  a project, and you land in an empty chat and write there.

## 4.33.1

- **App update 26123101.** An HTML file opens as a page on the phone, not as its code: tap its path in a chat or in Downloads.
  Buttons in the page work, links open in the browser, and nothing is loaded from the network. A path with a line number,
  or a file over 2 MB, still shows the text.

## 4.33.0

- **App update 26123014.** The plan screen in the phone app runs a plan **to the end**, clears the chat and continues, and
  tells Claude what to change in the plan. While a plan runs by itself, its chat says so over the message box and has
  **Turn off**. You can keep typing the next message while a file of the last one still uploads.

## 4.32.2

- **New chat here opens the chat at once.** No New chat screen in between: you land in an empty chat with the same folder,
  login, model and effort, and the old one closes. If the new chat does not open, you stay in the old one.
- **A chat without a message shows its model and effort** when it was started with them.
- **App update 26123013.** *New chat here* in the menu of a chat does the same on the phone.

## 4.32.1

- **App update 26123011.** While Claude works, the phone shows only the step it is on; the finished ones wait behind one
  line at the top of the answer, as on the web. A step that did not work out is no longer red.
- **Fixed: a side chat minds its own business.** Opened while the main chat works, it answers your question and no longer
  takes over the main chat's work. Its time counts from your question. While it answers you see the same moving dots as in
  the chat.

## 4.32.0

- **Attached files are tiles.** Files show as pictures and named tiles over the text, with how far the upload is and × to
  stop it. You can send while a file uploads: the message goes out once the file is in. A failed upload has **Try again**.
  On the phone the tiles are one row that you swipe.
- **Side chat as wide as you want.** Drag the handle on its left edge; a double-click brings the usual width back.
- **Settings, Sleep and Shut down in the palette.** They sit in a row at the bottom of **Ctrl+K**. The last two show only
  when they are turned on in Settings, and ask first.
- **App update 26123010.** Swipe a chat to the left to end it and a plan to archive it, with **Undo**. Notifications and
  automatic sending are switches now, and a built-in command leaves your attached files alone.

## 4.31.3

- **App update 26123009.** The charts and bars in Mission Control of the phone app have their usual colour again.

## 4.31.2

- **App update 26123008.** The charts and bars in Mission Control of the phone app are purple for a while.

## 4.31.1

- **App update 26123007.** A small version of the phone app with nothing else new, to try **Restart now** in
  **Settings → Updates**.

## 4.31.0

- **Updates in the phone app.** **Settings → Updates** shows the version of the app and the newest one, and restarts the app
  into a downloaded update. When a version has to come from TestFlight or Google Play, the app says so and opens it. The
  screen itself is the first update that comes through the dashboard: after this release, close the app, open it, and once
  it has connected close and open it again.

## 4.30.0

- **The phone app gets its updates from your dashboard.** Many changes in the app no longer wait for TestFlight or Google
  Play: after you update the dashboard, a paired phone takes the signed app update from it and shows it the next time the
  app starts. It needs app build 26123005 and a dashboard address with `https`.

## 4.29.1

- **Plans opens on the organization of the chat.** A switch at the top shows the plans of that organization or **All** of them,
  and the number on the button counts only the ones of the organization that need you.

## 4.29.0

- **All plans have their own window.** It opens from the plan panel and shows the plans that need you first, with
  **Answer**, **Complete** and **Continue** in the row. The archived ones are in a second tab, to read or restore.
- **Ticks beside the chat show your messages.** Hover one to read it, click it to go there, also when that part of the chat
  is not loaded yet.
- **A pull request link shows a card** with its title, author and state when you hover it.
- **The working row counts the background work**, for example *3 agents* or *2 agents and 1 command*. A single one still
  goes by its name.
- **New chat here closes the chat you open it from**, and asks first when that chat is still busy.
- **A shorter Options menu.** *Settle*, *Show all steps* and the list of subagents are gone from it. *Snooze* stays, and the
  **Code** button lists the changes by turn.
- **An update is quicker**, because Claude no longer runs the tests for it.
- **Fixed: the first question in a side chat** stays on screen while Claude answers it.

## 4.28.0

- **Sign in again when a login expires, from the web or the phone app.** The chat shows a card: open the sign-in page, paste
  the code, and send the unanswered message again. The code stays hidden and a wrong paste is caught. The phone app needs
  build 26123002 for this.
- **Links, files, pictures and videos read better in a chat.** A link has an icon and a short name, and a menu to open or
  copy it. Pictures are bigger and open in a viewer with zoom, copy and a link. A video plays in the same viewer.
- **Background work says what it is doing.** A small tag names the command or agent, *+2* stands for the others, and it
  looks the same whether or not Claude is writing. A click opens the list with **Stop**.
- **Calmer look.** The message box, the plan panel and the menus are dark grey glass. Working chats in the list show three
  breathing dots, and the context is a short line with the token count.
- **The plan panel is a short list of steps** with one progress bar and the percentage. Notes are in each step's sheet, and
  a blocked step names its own question.
- **Recording shows a moving wave**, with one button to throw the recording away and one to finish it. A stopped recording
  always frees the microphone.
- **A message from another chat is one line.** Its text shows on hover or a click. A chat that clears itself shows a small
  row at the end while it does.

## 4.27.1

- **Background work is part of the working row on the web.** While Claude works, the row says for example *Working for
  12m · 1 agent* and there is no second row under the chat. A click on it opens the list with **Stop**.

## 4.27.0

- **Moving dots show what Claude is doing on the web.** Three dots circle while Claude thinks or writes, and turn into a
  square of four while a command runs.

## 4.26.1

- **One row while Claude works on the web.** The extra "thinking…" row is gone: the logo and the time say it, and a
  running command shows above them with its own time.

## 4.26.0

- **Charts, progress bars and diagrams inside an answer**, on the web and in the phone app. Ask for one and Claude makes
  it with the new command `bd-show`. The button above a chart opens it larger.
- **The message box is darker glass** and floats over the chat: only soft colours come through, so typing over a bright
  picture is easy.
- **Quieter working rows.** The logo and the time show while Claude works, a group of steps has one icon, and a finished
  background command is one plain line.

## 4.25.0

- **The back arrow in Code returns to the chat you came from.**
- **Ctrl+Alt+G (Cmd+Option+G on a Mac) opens the chat's repo in Code**, and again goes back to the chat.

## 4.24.1

- **A killed session leaves the sidebar at once.** It used to stay there for a few seconds until the process ended. If it
  survives, it comes back with an error.
- **The installer says to choose Yes on Claude Code's trust question.** Enter alone picks No and exits.

## 4.24.0

- **Glass buttons and message box, on the phone too.** The chat now scrolls behind the message box and the top buttons,
  and shows through them blurred. The tab bar on the phone does the same with the page under it.
- **The Earth is gone.** The background is plain dark, and messages no longer blur what is behind them, so scrolling
  is lighter on the machine, most of all on a phone.

## 4.23.0

- **Going through pictures no longer flashes.** Next and Previous used to close the whole window and open a new one. The
  window now stays, the old picture dims while the next one loads, and the new one slides in.
- **A chat stays at the bottom while Claude writes.** Brushing the trackpad moved the chat by a pixel or two and quietly
  stopped it from following the reply, so new text ran off below the screen. A move that small no longer counts; a real
  scroll up still stops it, and scrolling back to the end picks it up again. In Safari the bounce at the end of the chat
  no longer counts as a scroll up either.
- **A plan runs from a switch, and the chat no longer asks.** The card *Fresh context, same plan* is gone. The plan panel
  has **Run to the end** at the bottom: on, Claude clears and continues by itself; off, it finishes the step it is on and
  stops. Turning it off used to let Claude go on to the end of its turn. *Continue once* is now **Clear and continue** in
  the ⋯ menu. The rules in **Settings → How Claude works** no longer make Claude remind you to clear.
- **Add to a finished plan.** **Update plan** on the *Plan finished* card puts the plan in the message box. Write what to
  add and send: Claude adds the steps to the same plan and opens it again.
- **Pictures no longer download again after an update.** They stay in the browser's own cache on disk. A reload only asks
  whether a picture changed, and downloads it again if it did.
- **Stopping a Codex or API chat no longer takes five seconds.** The dashboard did not recognise it as a chat, waited five
  seconds and then ended it by force.
- **Small fixes.** The full-width side panel says *Waiting on you* when a chat needs an answer. **Copy** also works, or says
  that it failed, over plain http. *Triage beast-dash* is gone from Ctrl+K: it pointed to a file that never shipped.
  A picture or file that changes while it is being sent no longer breaks the answer.
- **Removed:** what was left of the dev-server run menu that went away in 4.0: the restart button, the *Dev server died*
  notification and its banner. A dev server in tmux still shows under Running and can be stopped there.
- **Removed:** the window for choosing a project icon, and the side view of a running chat. An icon you already set keeps
  showing. An old link to that side view opens the chat.

## 4.22.1

- **`/clear` also works in a Codex chat that was already running.** Since 4.22.0 it no longer hangs on *thinking…* in new
  Codex chats; now it does not in older ones either. Reload the page once after the update.

## 4.22.0

- **A message you send is never lost and never sent twice.** When the connection drops while you press send, the message
  stays in the chat as **Not confirmed** until the chat shows it. **Send again** is safe to press: a message that did
  arrive is not taken a second time. A chat that was already running learns this after its next restart.
- **Permission and plan cards show the whole request.** You see the full command or change, with hidden characters
  written out, and **Allow** works only once all of it is there. The card says when a file would be created, deleted or
  moved. With **Deny** or **Keep planning** you can add a note, which Claude or Codex gets right after the refusal.
- **Chats come back after a crash without a restart.** When all chats stop at once while the dashboard is running, they
  come back by themselves, if **Settings → Sessions → Bring chats back after a reboot** is on.
- **Stopping `node` by name no longer stops the dashboard and the chats.** On Linux they now run under their own names,
  `beast-dash` and `beast-chat`. A chat that was already running gets its name after its next restart.
- **Only the answer stays when Claude is done.** Short texts written while working and the steps fold into one line above
  it, such as *Worked for 2m 14s · 12 steps*. Click it to see them. Longer texts stay.
- **`/clear` in a Codex chat no longer hangs on *thinking…*.** The clear itself always worked; the page kept waiting for
  it. A chat that was already running learns this after its next restart.
- **A calmer plan panel.** The title of the plan leads, the last check has its own line, and a finished plan asks once, at
  the bottom: **Keep open** or **Complete plan**. **Edit plan…** moved to the ⋯ menu.
- **An agent connects your Mac.** Press **Settings → Connection → Connect a Mac → Start the agent**. It finds the Mac,
  signs in and tells you what is ready and what is missing. You type no address
  ([Use your Mac](use-your-mac.md#turn-it-on)).
- **The web page and the phone app stay in step.** A new list shows what each of them has and what is still missing
  ([Web and phone app](web-and-app.md)).
- **Faster first start with a long history.** Reading old usage takes about a third of the processor time it did.
- **A new install without Node gets Node 26 LTS.** An existing install keeps its Node.

## 4.21.1

- **Connect a Mac says how to keep the Mac awake.** A sleeping Mac does not answer, so a chat cannot build on it. To use
  it while you are away, plug it in, leave the lid open and turn on **System Settings → Battery → Options → Prevent
  automatic sleeping on power adapter when the display is off** ([Use your Mac](use-your-mac.md#when-the-mac-sleeps)).

## 4.21.0

- **Chats on a Linux machine can use your Mac.** They build, test and sign iOS and macOS apps on it, while the chat, your
  files and git stay where they are. Turn on **System Settings → General → Sharing → Remote Login** on the Mac, press
  **Settings → Connection → Connect a Mac** here, and type `user@host`. If the screen then shows a line to paste, paste
  it into Terminal on the Mac and press **Connect** again ([Use your Mac](use-your-mac.md)).
- **What a chat may do on that Mac.** Every chat runs commands there without asking, also signing and uploads. Only a
  command that deletes files outside its own copy waits for you on a card; temporary files and `DerivedData` are free.

## 4.20.1

- **Stop also stops a command Codex was just about to run.** When you pressed stop at the moment Codex asked for a
  command, the command could still be allowed. Now it is declined.
- **The page no longer shows an error in its log while it starts.** It waits until all its parts are loaded.
- **New pictures in the guide.** They show the new chat, message box and plan panel.

## 4.20.0

- **The phone app is open to everyone on Android.** **Settings → Connection → Connect a phone → Show QR code → No app
  yet? Get it** now has a link and a QR code for iPhone and for Android
  ([The phone app](access.md#the-phone-app)).
- **A chat shows the conversation first.** Replies are plain text, your messages are dark grey, and commands and edits
  are behind a step count below each reply. Answered questions show the whole question with your answer ticked.
- **Panels are cards beside the chat.** The plan, a side chat and files float next to the chat, which glides to its new
  width. The message box is a card too, with its buttons in the bottom row.
- **A darker look.** The side panel, cards and bars are less blue, borders are softer, and the wallpaper behind a chat is
  darker, so text is easier to read.
- **Shut down and sleep start after 4 seconds.** Before, it could take up to a minute.

## 4.19.0

- **You give a key or password once.** `bd-secret` wrote a value only into the file the agent named, so the next chat, a
  worktree or a deleted file meant the same card again. Now the value is also kept for the project in
  `~/.beast/secrets.json` (only your user can read it), and every later chat gets it without asking. You are asked again
  only when a service refused the value, and the card says what failed. The sudo password is never kept.
- **You can see and drop what is kept.** `bd-secret --list` shows the names, `--forget NAME` drops one, and `--once` is
  for a code or a value that should not be kept.

## 4.18.0

- **A plan no longer falls behind the work.** Agents wrote notes such as "the build is uploaded" and left the task open, so
  a finished step still showed as not started. Now a note answers that no status changed and lists the open tasks, a
  commit or push in a chat on a plan does the same, and a new or cleared chat is told first when the statuses may be
  behind. *Loose ends* shows a plan whose step has been in progress for over a day with nothing said about it.
- **A task ends where the agent's work ends.** What only you can check, such as trying it on your phone, is now asked as
  a question under *Waiting on you*. The `dashboard` agent rules say so too; `node bin/agent-rules.js --install dashboard`
  updates them.

## 4.17.0

- **Ctrl+K is sorted into groups.** Before you type, the list has a title over each group: Now, Chats, Servers and
  terminals, Bots, Actions. The single help topics come up only once you type. When diff comments wait in the review
  tray, the tray is at the top.
- **Restarting a chat no longer takes 10 seconds on some Linux machines.** The dashboard could miss that the restarted
  chat was already up and waited the full time.

## 4.16.0

- **There is an iPhone app.** It shows your chats, plans and machine, and you can answer, send photos and start chats from
  it. The setup, this window and **Settings → Connection → Connect a phone** now have the TestFlight link as a QR code, and
  one press later the code that connects the phone. This window offers it only while no phone with the app is paired.
  Android is not open to everyone yet ([The phone app](access.md#the-phone-app)).
- **Connecting a phone is one QR code.** **Settings → Connection → Connect a phone → Show QR code**, scan it with the
  camera or with **Scan QR code** in the app, done. It no longer disappears once some other device is paired, for example
  a phone whose app you deleted, and the limit of 30 devices is gone. Below it are only
  the paired devices, each with **Remove**. The rows for pairing this computer, typing a code, refusing and *Not paired*
  are gone from Settings; `bin/bd-pair on`, `off` and `list` on the machine do the same.
- **Remove works from a computer that is not paired.** It answered 403 with *Only a paired device can do this*, although
  the dashboard refused nobody. While refusing is on, it still takes a paired device.

## 4.15.0

- **Voice input hears the language by itself.** Speak English or Serbian, there is nothing to switch: the EN / SR pill is
  gone from the recording bar (it stays for the browser's own speech recognition, which can't tell). It also works from
  app versions that always asked for English. When it was a close call, a note offers to write the recording down again
  in the other language. `WHISPER_LANGS` in `whisper/whisper.env` sets other languages.
- **Fast Serbian, Bosnian and Croatian without a GPU.** On a machine without an NVIDIA GPU they are now transcribed by
  TinyASR on the CPU instead of Whisper: about three times faster in our test and with fewer mistakes, and the audio
  still never leaves the machine. Run `bin/setup-whisper.sh` once more after the update to get it (35 MB). For ijekavian
  set `WHISPER_LANGS='en,bs'`.
- **The plan circle in the session list is a green ring** that closes as the steps get done, instead of a pie.

## 4.14.1

- **You see at a glance how far a chat's plan is.** In the session list on a laptop, a chat that runs a plan has a green
  circle that fills up like a pie with the steps done: 34 of 36 is almost full. The amber dot still means the plan
  waits for you.

## 4.14.0

- **Fast voice input without a GPU.** On a machine without an NVIDIA GPU (every Mac, most laptops) English is now
  transcribed by Parakeet on the CPU instead of Whisper: a 15 s recording took under half a second instead of about 7 s
  in our test, with the same accuracy, and the audio still never leaves the machine. Other languages stay on Whisper,
  and so does everything on a machine with an NVIDIA GPU. If voice input is already set up, run `bin/setup-whisper.sh`
  once more after the update to get it (it now runs over an existing setup); it downloads about 660 MB.
- **Scheduled messages under a chat stay current.** The box under a chat lists only what still goes out by itself, and
  a message that was sent disappears from it.

## 4.13.1

- **A chat with subagents goes on by itself after a usage limit again.** When a background agent or another session
  reported back after the chat had reached its limit, the chat no longer showed **Limit** and the "continue" after the
  reset was dropped. Such a report no longer counts as a message from you.

## 4.13.0

- **Pair the first device with one press.** While nothing is paired, **Settings → Connection → Pair this device** pairs the
  computer you are on, with no terminal and no code to type. After that only a paired device, or `bin/bd-pair` on the
  machine, makes codes.
- **Connect a phone with a QR code.** On a paired device, **Settings → Connection → Connect a phone → Show QR code** shows
  a QR code, the address and the code, each with a copy button, and the time left. It says when the phone is paired, and
  when a newer code took its place ([Paired devices](access.md#paired-devices)).

## 4.12.1

- **Codex questions show as a card in chats opened before the update too.** Such a chat kept running the old code, so a
  question came as plain text with nothing to tap. After an update an idle Codex chat now moves to the new version by
  itself and keeps its conversation. One that still runs a command or an MCP server stays as it is: end it and open it
  again from the past chats.

## 4.12.0

- **See what is using the machine.** Click CPU, Memory or GPU in Mission Control: under the numbers is a list of the
  programs that use the most, each with its CPU, memory and GPU. Click a column to sort by it. Processes of the same
  program are added up in one row, and Claude Code has a row per project.

## 4.11.1

- **A wide table scrolls sideways on the phone again.** The touch area of the new copy button covered the whole message.

## 4.11.0

- **Send now is read right away.** A command or agent that Claude is running moves to the background and goes on there,
  so your message no longer waits for a long test to end.

- **A chat you come back to later compacts first.** When its prompt cache has expired and it holds at least 100k tokens,
  a card above the box says so, and your next message goes out right after the compact. *Send as is* skips that. Nothing
  compacts without a message from you.

- **A started chat reports back.** `bd-chat new --notify` sends the outcome and the last answer to the chat that started
  it ([From an agent or a script](claude-code.md#from-an-agent-or-a-script)).

- **A chat can clear its own context and carry on.** `bd-clear "<note>"` clears the chat when the turn ends and sends it
  the note ([A chat clears its own context](claude-code.md#a-chat-clears-its-own-context)).

- **A key pasted into the message box is caught before it is sent.** A card saves it to the `.env` of the chat's folder
  and puts only its name in the message. It knows private keys and tokens with a known prefix, not passwords
  ([Secrets](secrets.md#a-key-pasted-into-the-message-box)).

- **Queued messages can change places.** Each one has *Move up* and *Move down*, and they go out in the order you see.
  `/clear`, `/compact` and the message that continues after a usage limit stay where they are.

- **Copy a table from a chat.** The button next to it copies the table as text with even columns, or as an image. A table
  at the very end of a reply no longer shows its last row as raw text.

- **A suggested reply on the phone, if you want it.** When Claude is done, one line above the box offers the next message;
  a tap puts it into the box and sends nothing. It is off, because it costs one extra request after every turn:
  **Settings → Sessions → Suggested reply on the phone**. Chats opened before this update get it once you open them again.

- **Codex questions show as a card.** A question that Codex asks while it goes on working now has its choices to tap, and
  a waiting message says which agent it waits for.

- **⌘K (Ctrl+K) works while you type.** Esc closes only the palette, the cursor goes back into your message, and the list
  no longer jumps while you scroll.

## 4.10.0

- **New name and icon.** Beast Dash is now called Beast Code. Nothing else changes for an existing install. A phone
  that has it on the Home Screen may keep the old name and icon until you add it again.
- **Install with one command.** It checks what is missing, then Claude Code asks a few short questions in your
  terminal, sets the dashboard up and tells you what is still missing. Steps that need your password are shown first.
  See [Install](install.md#quick-start). Nothing changes for an existing install.

## 4.9.1

- **Side chat has its own icon.** Two speech bubbles, so you no longer mix it up with *Fork chat*.

## 4.9.0

- **Heavy processes shows the GPU.** A process that keeps the graphics card at least half busy, such as a render or a
  training run, is now listed on Mission Control with its GPU load, and with its GPU time once that reaches a minute.
  NVIDIA cards on Linux and WSL, first card only. On WSL the driver does not say who uses how much, so several processes
  on the card show its whole load, marked *shared*.

- **The open chat stands out in the session list.** It has a blue outline and a stronger fill, so it no longer looks like
  a chat that is working.

## 4.8.2

- **The setup scan suggests less of what you already have.** It now counts what the dashboard tells every chat, your
  skills, and logins that share one `CLAUDE.md`. When it still suggests a rules set, it is asked to name what is missing.

## 4.8.1

- **Hide the sessions you have not used lately.** *All*, *Active* and *Inactive* above the sessions in the left rail
  filter the list. *Active* is what works now or worked in the last 24 hours. The browser remembers your choice.

## 4.8.0

- **On the phone the session list says what each chat last said.** Every row shows the name and the time, and under it
  what needs your yes, the question, or the last message, so you often know without opening the chat. **Removed:**
  the wide *New chat* button above the list (the one in the tab bar stays), and the dots and the plan circle on a row.
  Swipe a row for *New chat* and *Rename*; the rest is behind the sliders button of an open chat.

- **One tap shows only the chats that wait for you.** *3 waiting* at the top of the phone list leaves only those, in the
  same order. *Show all* brings the rest back.

- **On the phone you go from one waiting chat straight to the next.** An open chat ends with a *Next* line while another
  one waits for your answer, and the back button shows how many others do.

- **A chat says the same thing everywhere.** The title bar, the session list and the phone now agree: *Working*,
  *2 agents*, *Command*, *Queued*, or what it needs from you. On Linux a command left running in the background keeps
  the chat from looking done for up to 30 minutes; a dev server does not.

- **One push per phone, and the real finish always sends one.** An app registered twice got everything twice. The push
  at the end also comes when the chat went on by itself, and when the dashboard was restarting at that moment.
  **Settings → Notifications** lists the registered devices, with *Send test* and *Remove*. If you turn on push in both
  the app and the browser of one phone, you still get two.

- **Find an old chat by any word that was said in it.** The box in *Continue an old chat* and **⌘K** (Ctrl+K) search every
  login and open the chat at that message, and Claude can look things up with `bd-recall`. This needs a small Rust
  program, built once with `bin/recall-build.sh`; without it, titles and prompts are searched as before
  ([Search inside old chats](memory.md)).

- **Allow something for the whole chat.** A permission card can have a third button that says exactly what it covers. It
  holds until the chat restarts and is never written to a settings file. Keys 1 to 9 pick an answer, with Alt while you
  type.

- **What you type stays.** Text and files are no longer lost when you switch chats or a message fails to send, answers
  picked in a question card survive a redraw, and a message says *sent* only once it is.

- **Pair your devices, if you want a second lock.** Each device proves once, with a code from `bin/bd-pair`, that it is
  yours; then you can refuse everything else. Nothing is refused until you turn it on
  ([Paired devices](access.md#paired-devices)).

- **Lighter and faster.** Pages get only what changed, switching back to a chat is immediate, long chats are not read from
  the start again, far less is written to the disk, and a wide screen no longer blurs the wallpaper all the time.

- **A side chat no longer stops by itself.** When tmux answered late, the dashboard took every session for gone and
  closed side chats that were working.

- **A permission card shows the whole command, or the text that would be written.** Before, it could show only Claude's
  own description of it. Characters
  that hide or reorder text are written out, and a notification offers *Allow* only when the whole request fits in it.

- **Looking at a project never runs anything from it.** The status, diffs and history of a repo no longer start programs
  that its git settings or hooks name, and a file that is really a device or a pipe is not opened. Filters set up only in
  the repo itself (git-crypt, nbstripout) are not run either, so files they change can show as changed.

- **The dashboard answers to fewer names.** Short names and `*.ts.net` names have to be this machine's own or its
  tailnet's. If you open it by another name, such as one from your hosts file, add it to `allowedHosts`
  ([Access](access.md)). Requests through Tailscale Funnel are refused.

- **A chat is refused when it answers for you.** On Linux the dashboard takes no answer to a permission request and no `!`
  command from a chat's own commands. It stops the plain way, not a program built to get around it. A bot cannot change bots, their limits or their credentials.

- **Guessing a pairing code stops only the one who guesses**, and lists them under *Not paired*.

## 4.7.5

- **Scrolling back in a chat no longer jumps.** Older messages used to push the chat around while they loaded, most of
  all right after a reload. Pictures in a chat now keep their place before they load.

## 4.7.4

- **A `/clear` no longer empties the chat.** Scroll up and older messages load by themselves, through every conversation
  before it. A line marks where each new one starts; what is above the last line is dimmed, Claude does not see it and
  it costs no tokens.

## 4.7.3

- **The chat's title bar says where things stand.** Next to the title: working or done with the time, the plan step, and
  files not committed, commits not pushed or *All pushed*. On the phone it is a second line under the title. **Removed:**
  the number on the Files button.

- **You see at a glance which chat is working.** In the session list its row is tinted, a ring turns around the icon and
  it says **Working** with the time. The circle that shows how far a plan is was blue and looked like a spinner; now it
  is gray.

- **A finished plan no longer offers to continue.** *Continue once* and *Run plan to the end* stood under *Plan finished*
  although no step was left.

- **Opening a commit in Code shows its changes again.** A click on a commit under *History* said *No changes*, or left
  what was there before.

## 4.7.2

- **New chat: choose, open, then type.** The screen is only for choosing the project, login, model and effort. **Open
  chat** opens an empty chat, where you type as in any other. With the keyboard: a few letters, Enter to choose, Enter to
  open. **Removed:** the message box on the New chat screen.

## 4.7.1

- **Settings says when the rules are saved.** *Add*, *Update* and *Remove* in **How Claude works** did their job without
  a word. Now a short message says what changed and on how many logins.

## 4.7.0

- **New chat opens an empty chat right away.** A large button above the session list, and in the middle of the phone's
  tab bar. Pick the folder, login, model and effort at the top and type; nothing starts until you send the first
  message. All projects are on the screen: search them, or open the tab of a group. *Continue an old chat* is on the
  same screen. **Removed:** the *New session* dialog. The folder no longer changes by itself while you type: *Looks
  like …* offers the switch.
- **Your phone buzzes only when a chat waits for you.** While *Run plan to the end* carries on by itself, the end of a
  step sends no push; one comes when the plan is finished or stuck. A message you queued for when Claude is free holds
  the *done* push too, and a problem an agent only reports stays a card in the dashboard.
- **One push for a question or a permission.** It could come twice, a few seconds apart.
- **Switching to another window for a moment sends nothing.** What was held while you were at the dashboard goes out
  after you have been away for a minute.
- **Home is now Mission Control.** Every CPU core is a row in one picture of the last minutes: bright means busy, and
  pointing at it says which core, when and how much. Memory, GPU, network and disk stand next to it, and one row under
  it says what is happening now. Running and AI health are smaller and stand side by side.
- **The session list is one line per chat.** A small project icon with a state dot, the name, and how long it has been.
  **Removed:** the project headers, the login letters and the second layout (*Cards*).
- **A bot never waits forever.** A question or a permission nobody answers in 10 minutes is declined and the bot carries
  on without it. A call that runs an hour past its budget is stopped, and the chat that called it is told.
- **Easier to read on the phone.** The page fades out behind the buttons at the top, the pinned question and the tab bar
  instead of running through them, and Code names the tab you are on.
- **A long message leaves room for the chat.** With the phone keyboard up the message box takes a third of the screen at
  most and stays scrolled to the cursor.
- **The iPhone app starts dark with the logo.** Remove it from the Home Screen and add it again to get it.
- **Settings knows the iPhone app.** Inside the app, the Push row says the app handles notifications. They need an Apple
  push key on the server first: see [Access](access.md#the-iphone-app-and-apple-notifications).
- **Swipe on the phone.** Swipe the title of an open chat for the next or the previous one, and swipe a chat in the list
  to the left for *New chat* and *Rename*.
- **Hold a message on the phone for its menu.** Copy it, ask Claude about it or select a part of it. Code and links still
  select the usual way.
- **Drag the chat down to close the keyboard** in the iPhone app.
- **Every setting has one place.** *Your setup* moved from Help into Settings as **How Claude works**: the scan, the
  agent rules, the Codex links and your preferences. Its six switches are now only in the other sections, one name each,
  and **Upload guard** joined them under Sessions. Old links open the new page. The *Preferences* rules name the new
  place, so they show as older text until you press **Update** there.
- **A new bot is one sentence.** Write what it should do; the name is made from it and everything else starts on what
  works for most bots. The bot then opens on **Knowledge**, where you teach it.
- **A bot has three tabs.** **Calls** is what it was asked and answered, **Knowledge** what you taught it and the undo,
  **Access** its logins and keys. The gear next to them has the name, the look, the model and archive. **Removed:** the
  four step intro; the `?` on the Bots page opens Help on bots.
- **Expert agents are bots like the others.** A bot that Claude runs as a subagent has a chat, and its numbers and calls
  come from the chats that used it in the last 7 days.
- **A bot asks for its login or key in the chat.** One card, one field, the name already filled in; or a button that
  opens the bot's browser, where you log in yourself. After you save, the chat goes on without you. The value never
  enters the conversation. The Access tab now shows and removes; on a Mac it keeps the form.
- **A new install sets itself up in four steps.** Sign in, projects folder, first chat, phone: one card on Mission
  Control, each step ticked when it is really done. **Skip setup** closes it. An install you already use never shows it.
- **Settings lists only the logins you have.** The *Company* row is gone when there is no second login. *Dev root* is
  now called **Projects folder**, and an empty one offers **New project** instead of a red warning.
- **A guide you read in ten minutes.** [The guide](everyday-use.md) has everything for every day, with new pictures; the
  rest of the documentation is a reference to open when you need one detail. **Removed:** the *Features* page.

## 4.6.2

- **Opus 5.6 and Sonnet 5.6.** Chats, bots and subagents pick them up by themselves once Claude Code is 2.1.354 or
  newer; an older one keeps starting 5.5. If *Update Claude Code automatically* is off, press **Update** on Home.
- **Costs use the current prices.** Opus 5.6 and Fable 5.2 were counted at the higher price of an older version, and
  cache reads on Sonnet 5.5 and 5.6 at double. The last 7 days are counted again after the update; older days in the
  Month and Year charts can stay a little too high.
- **The rules for agents ask for models by alias.** The *Context and tokens* set now tells chats to write `sonnet`, not
  `claude-sonnet-5-5`, so agent files and scripts move to new versions too. If you use that set, update it in Help →
  Your setup.

## 4.6.1

- **The chat shows whether it runs Claude or Codex.** The Claude or GPT icon stands at the bottom of the chat, next to
  the login.
- **`!` runs a shell command in a Codex chat too.** Until now `!git status` went to Codex as a message. It now runs at
  once, with the output and a Stop button on a card, and Codex gets both with your next message, as in a Claude chat.
  Codex chats that were open before the update need a new chat for it.

## 4.6

- **A chat no longer goes empty in the middle of an answer.** When an agent started another Claude from its own chat (a
  script that runs `claude -p`, say), the chat could jump to that other conversation and show "nothing said yet". It now
  stays on its own, and a chat that is already stuck like that comes back by itself. No message was lost.
- **Diagnostics.** When something goes wrong, Settings → Tools → **Diagnostics** downloads one file to send to whoever
  helps you: versions, what each chat was doing and the recent errors. It holds no messages, passwords or keys. See
  [Diagnostics](diagnostics.md).

## 4.5.1

- **A picture named only by its path shows in the chat too.** When a message lists files such as
  `~/Downloads/chart.png`, the link stays and the picture shows small under it. A tap opens it large.

## 4.5

- **A window for a new version.** When a release is out, a window shows what is new in it. **Update now** opens a chat in
  the folder the dashboard runs from: Claude runs the update, checks that the dashboard came back, and if something stops
  it, says what is wrong and asks before it fixes anything. Nothing is installed until you press it.
- **Later means later.** It closes the window on every device for that version. A line on Home keeps the Update button.
- **You can switch it off.** Settings → Sessions → **Tell me about new Beast Dash versions**. The check asks GitHub once
  an hour which release is the latest and sends nothing about you.
- **An update needs no sudo password.** The installer turns linger on only when it is off, and `--update` leaves the
  firewall as the install set it.

## 4.4.1

- **Pictures show in the chat.** An image written as Markdown in a reply, `![chart](~/Downloads/chart.png)`, shows as a
  small picture instead of a link (PNG, JPG, GIF or WebP from a project, Downloads or uploads). A click opens it large,
  and the arrow buttons or keys step through the pictures of that reply.
- **A new login is no longer lost on Save.** A login added in Settings → Claude accounts without a folder was dropped
  while the page said it was saved. It now gets the folder shown in grey, Save creates the folder, and a row it can't
  use is refused with the reason.
- **A new Codex login shows its Authenticate button right away.** The dashboard checks a login when it is saved, and
  Codex logins also when it starts.
- **No false alarms about Codex logins.** Usage alarms no longer say a Codex login is missing the hooks and env of the
  Claude logins.

## 4.4

Without a Codex login only the first four points concern you: chats, settings and limits work as before.

- **Faster search.** Searching all chats uses ripgrep when it is installed and answers in well under a second. A common
  word no longer loses chats: the newest 40 that match are read. Without ripgrep it uses grep as before.
- **Less mobile data.** Coming back to the page downloads about a tenth of what it did, and an open chat where nothing
  happens asks the server about 10 times a minute instead of about 50.
- **Harder to take down.** A malformed request, an unexpected error or a broken line from a chat is logged instead of
  ending the server or the chat. The worktree counts on the project tiles also cost far fewer git processes; a file
  added by hand in a worktree can take up to 5 minutes to show there.
- **The setup scan no longer contradicts itself.** It reads your whole `CLAUDE.md`, up to 60,000 characters instead of
  12,000, and only suggests what to turn on, never what to remove. A button you pressed turns into **✓ Done**. If you
  removed the **Preferences** rules on its advice, add them again in **Help → Your setup**: chats learn your
  preferences only from there.
- **A login can be a Codex login.** Bring your ChatGPT subscription: in Settings → Claude accounts, **More logins** →
  **Add**, pick **Codex** as the kind and a folder like `~/.codex-work`. A chat on it runs the Codex CLI instead of
  Claude Code, in the same chat view, with the same plans, rules, skills and command guards. It needs the `codex`
  command, version 0.164. See [Codex logins](codex.md#setting-one-up).
- **A folder can allow several logins.** Under **Folder logins** each folder has a default login and an **also** tick for
  every other login it allows, Claude and Codex mixed. A new chat there starts on the default, and the login picker
  shows only the allowed ones. A folder with one login works as before.
- **Sign in from the dashboard.** A Codex login that is not signed in gets an **Authenticate** button. The sheet shows a
  one-time code and a link to the OpenAI device page; you enter the code there, with nothing to paste back. If your
  workspace has device codes switched off, sign in on the machine itself, see
  [Setting one up](codex.md#setting-one-up).
- **Limits and models.** Home shows the plan windows of a Codex login, read every 15 minutes; a plan with only a weekly
  window shows no 5-hour bar. A Codex login allowed in the same folder as a Claude login shares its place in the sidebar
  and on Home: the Claude and GPT icons switch between the two, and Claude shows first. The model and effort pickers list what that login offers. **Start the 5-hour window** is
  not offered for a Codex login.
- **Rules and skills reach Codex too.** Codex reads `AGENTS.md` and a `skills` folder in its own folder. **Help → Your
  setup** has a **Codex logins** card whose **Add**, **Update** and **Remove** link them to your Claude rules and
  skills. A real file or folder already there is never replaced. `./install.sh` asks about the same links.
- **Command guards apply.** Every command a Codex chat runs, a subagent's too, passes the same guards as a Claude chat
  (the PreToolUse hooks of your Personal login) before it starts. A block reaches the model with its reason, and a guard
  that asks shows the card. Typing into a running shell is switched off, because it would go around the guards. For the
  same reason a project's `.codex/` folder is not used, and a login with its own Codex `rules/*.rules` files does not
  start a chat until they are moved ([Rule files](codex.md#rule-files)).
- **Where the conversation lives.** A Codex chat is written to `.bd/conversations/` in the project folder. The folder
  gets its own `.gitignore`, so git never sees it. A chat shows in History and Continue last like any other.
- **What a Codex chat doesn't have**: Compact, Update Claude Code, Hand off, Fork chat, Side chat, Changes by turn,
  the `!` shell mode, background tasks and the subagents panel. Bots stay on Claude: a bot call from a Codex chat runs
  on the first Claude login the folder allows.

## 4.3.1

- **Run plan to the end.** The card under a chat on a plan has two buttons. **Continue once** clears the chat and does
  the next step, as before. **Run plan to the end** keeps clearing and continuing by itself until the plan is finished,
  also with every device closed. Claude doesn't stop and doesn't ask: it answers its own questions, tries again after a
  failed step, and at the end lists what it did, what is left for you and every question it decided. Production,
  secrets, deleting data and messages to other people stay with you. A line under the chat shows it is on and turns it
  off; after five tries without a finished step it stops and says so.
- **Fewer pop-ups.** Messages that only said a thing worked (attached, saved, started, committed) are gone. Errors and
  the rest show at the top, so they never cover the message box or Send, and a tap goes through them.
- **A card that waits for you keeps the focus.** While a chat works, a half-typed login, password or answer no longer
  flickers or loses its place, with the next letters landing in the message box.

## 4.3

- **AI health on Home** replaces the Recap: a row of eight status dots that opens into the alarms and a tile each for
  cost per task, rework, interrupts, guard blocks, 3+ compacts, cold cache, Opus subagents and limits, with the change
  against the previous 7 days. A tile opens 28 daily bars, the split per login and the top contributors, and
  `GET /api/analytics` serves it. See [Analytics](analytics.md).
- **Right-click a session in the rail** for its menu: rename, side chat, fork, new chat here, settle or snooze, mark
  unread, mute, move to folder and kill. The rename pencil on each row is gone.
- **The side chat takes attachments**: the clip button, pasting a file or dropping one on the panel.
- **A damaged `~/.claude.json` no longer stops chats from starting**: chats run Claude Code with
  `CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP=1`, so it restores the file from its newest good backup (Claude Code 2.1.348+).
- **Help opens by itself on What's new** after an update or a fresh install, once per version for the whole install.
  Which version was seen is kept on the server, so the laptop and the phone don't both ask. Closing Help marks it seen.
- **Your setup** is a new page in Help: switches for plans, the upload guard, resume after a limit, bringing chats back
  after a reboot and the two Claude Code updates; the agent rules of every Claude login (Personal, Company and the
  logins from Settings → Claude accounts) with **Add**, **Update** and **Remove** per set; and four preferences: when to
  clear, the most subagents at a time, the default subagent model, and whether Claude asks before a large request if it
  should make a plan.
- **The setup scan** reads what's new and what you have today, and lists what to do under **Add**, **Could add** and
  **Not needed**. It is one Claude Sonnet call without tools. Nothing is applied until you press an item's button.
- **A fourth set of agent rules, `prefs`**, is written from your preferences instead of copied from the docs. Changing a
  preference rewrites it in each `CLAUDE.md` that has it. See [Agent rules](agent-rules.md#the-prefs-set).
- **Clear and continue follows your clear preference.** After each task it shows at every natural break in a plan:
  when a chat stops after marking a step done or failed, updating the Next note or asking a question since your last
  message, not only when Claude writes `/clear`. After each phase it shows only when the turn finished a phase, and
  with *Never* only when Claude writes `/clear`.
- **Chats know the dashboard commands.** Every chat the dashboard runs learns `bd-secret`, `bd-sudo`, `bd-wait` and
  `bd-chat` from its start-up prompt, even without the `dashboard` agent rules. Mention a key or password and the chat
  opens the card instead of asking for it in the chat. With Plans on, before a large request it asks on a card whether
  to make a plan; switch that off in Your setup. Bot calls never ask.
- **`bd-chat new --cwd` accepts the Beast Dash folder itself**, so a chat can work on the dashboard's own repo.
- **Removed:** the Recap on Home (what you did today and yesterday, per project) and `GET /api/recap`. Cost and the
  spend chart stay.

## 4.2.1

- **Home warns about the projects folder.** When Dev root does not exist or holds no projects, a card on Home says so
  and opens Settings at that field.
- **The installers stop when the service runs from another folder** instead of starting over with an empty `state/`;
  `--move` copies `state/` into the new folder first. When both folders have state they ask which one to keep
  (`--keep` or `--move`). After every install they warn if the projects folder is missing.
- **`./install.sh --update`** (`./install-mac.sh --update`) updates in place: it refuses on local changes or commits,
  backs up `state/`, pulls fast-forward only and installs again.
- **Agent rules for updating:** AGENT-SETUP says to stop and ask when an update does not go through, and never to
  restore a feature that What's new lists as removed.

Upgrading from 4.2: `git pull --ff-only && ./install.sh` (`install-mac.sh` on a Mac) in the folder the dashboard runs
from, then reload the page. From 4.2.1 on, `./install.sh --update` does it.

## 4.2

- **Peek is wider.** It shows the last turn or the uncommitted changes of the chat's repos with a rail of changed
  files, opens a file at the line you pick, and you resize it by dragging its edge.
- **Peek follows a working chat.** It opens on **Now** with the running tool and each edited file reloading as the
  edit lands; **Follow** stops when you scroll. The live diff of the open turn is also at `GET /api/turn-diff`.
- **Finding your way in Peek:** **Changed** and **Files** in the rail, **Cmd/Ctrl+P** quick open, **N** / **P**
  between changed blocks, **S** for side by side on a wide panel.
- **Better diffs:** changed words are marked inside a line, and the gap between hunks shows how many lines it hides
  and expands in place.
- **Code views** keep line numbers fixed while long lines scroll sideways, and wrap long lines by default.
- **A chat follows a streaming reply** until you scroll up yourself, and picks it up again only at the very bottom.
- **Agent rules come in three opt-in sets:** `dashboard`, `context` (guardrails for context, tokens and
  auto-compact) and `code` (how to write code). See [Agent rules](agent-rules.md).
- **New screenshots** for 4.x; the demo video is gone.

Upgrading from 4.1: `git pull && ./install.sh`, then reload the page.

## 4.1

- **Spend is a line chart** on Home: stacked areas per login, a tooltip with the amount per login, and **Day** (per
  hour, yesterday dashed), **Week**, **Month** and **Year**. Month and Year appear once there is enough history.
  *Models* under the chart opens the cost by model.
- **A smaller limits card.** It fits several logins, and a single login gets larger meters.
- **Bot calls run on the login of the chat that made them.** The bot's own login stays for its chat and for
  teaching, and there is no fallback to another login at a limit.
- **Home cards keep their glass blur on phones**, and a hovered point on the spend chart keeps its tooltip while the
  numbers update.

Upgrading from 4.0: `git pull && ./install.sh`, then reload the page.

## 4.0

The dashboard is now about chats. What only made sense for tmux and terminals is gone.

- **Removed:** the Projects view with its cards and drawer, the dev-server run menu, plans in `docs/<topic>/PLAN.md`
  (use `plan import` to copy one into the store), Tasks, Inbox, Schedule (timed and repeating runs), the Android
  emulator tile, CI watch, and the embedded terminal and plain shells. "After the turn" and auto-resume keep their
  queue. A tmux session that is not a chat shows its pane as a read-only view.
- **Home is analytics.** What is happening now (chats working, agents running, the busiest process, spend against a
  usual day), one machine row with sparklines, one row per login with its limits, and the spend chart.
- **Peek.** The panel beside a chat, in three sizes: Side, Focus (the whole window) and a sheet on the phone. Every
  file reference in a chat opens it at that file and line, with one renderer for every diff and file. **E** edits in
  place and Ctrl/Cmd+S saves, with Compare, Keep mine or Take theirs when the file changed on disk. Ctrl/Cmd+P finds
  or creates a file. Selecting lines offers *Ask about this*.
- **One card per request.** Every question, permission, plan approval, secret, sudo prompt and problem has its own
  card in one frame, and a pill above the composer counts what waits on you.
- **Plans.** A plan records how it ended. A finished plan asks once whether to archive it and is never archived by
  itself. A *Loose ends* block and a Home tile list finished plans and plans nobody works on, and a *Clear and
  continue* card clears the chat and continues from the plan in one tap.
- **Bots.** A bot is always called, never loaded as a skill. The Bots page has one row per bot, with its calls,
  memory, access and teaching.
- **Stop idle services** (Settings → Tools, off by default), a sidebar that can hide Code, Bots and Downloads, and
  voice that speaks English unless you switch the chat to another language.

Upgrading from 3.x: `git pull && ./install.sh`, then reload the page. The installer removes the old terminal service
(`beast-term`; `com.beastdash.term` on macOS). Settings and `state/` from 3.x still load, and the options for removed
features are ignored. Anything that lived in the old Tasks, Inbox or Schedule is not migrated.

## 3.9 – 3.22

- **Bots** (3.15): standing agents with their own chat and memory, called with `bd-bot <name> "<task>"`.
- **Secrets and sudo from a chat** (3.20): `bd-secret` and `bd-sudo` ask on a card and the value never enters the
  conversation.
- **Agents hand work to a new chat** (3.14, 3.19): `bd-chat new` starts a chat, `bd-wait` marks background work a chat
  is waiting for.
- **Prompt-cache countdown, compact point and spend by agent type** (3.11); **continue after a usage limit** (3.12);
  **start the 5-hour window early** (3.13).
- **More than two Claude logins** (3.21), and **sign-in from the dashboard** when a login expires (3.15, 3.22).
- **macOS** (3.17) and a **Shut down** button (3.22).
- **Find in chat, earlier prompts with the arrow keys, image thumbnails, drawing on images** (3.20); **in-app help and
  a sectioned Settings** (3.18); **quiet pushes while you are at the computer** and **a flat session list** (3.19).

## 3.8

- **Plans.** Agents keep multi-step work in a plan outside your repos, through the `plan` command. Sessions show it
  live: phases, tasks, what is next, questions you answer from the panel. Off by default, turn it on in ⚙ Settings →
  Plans. See [Plans](plans.md).
- **Uploads by project.** A file you attach goes to `.pasted/<project>/`, so one project's files don't turn up in
  another project's session. Project folders are kept for 30 days and `_unsorted` for 7. Files already there stay where
  they are and are removed after 7 days. A new hook refuses a search of the whole folder or of another project's folder.
  See [Uploaded files](claude-code.md#uploaded-files).
- **Agent rules.** The dashboard doesn't tell agents how to work, so there is now a ready block for your `CLAUDE.md`:
  uploads, which model does what, plans, when to stop and ask. `./install.sh` offers it, and nothing is added without
  your yes. See [Agent rules](agent-rules.md).
- **Mic without Whisper.** The mic uses the browser's speech recognition right away when `bin/setup-whisper.sh` hasn't
  been run. It used to hold the recording screen for about 90 seconds on Stop and then lose the recording, while the
  service restarted every 5 seconds in the background. If an installed Whisper can't start, the recording stays and you
  can try again, say it again or discard it.
- **New look.** Dark glass over an Earth wallpaper, one line icon set, full-screen on the desktop.
- **Code tab.** One repo at a time, stage, commit, push and branches, stacked diffs.
- **Chat.** `!` runs a shell command, New chat takes attachments and can open empty, a file path in a message opens a
  preview, code blocks have a copy button, Ask Claude on selected text.
- **Phone.** In a chat, Back, the title and the buttons float over the conversation instead of a blurred bar, and the
  gaps between them show the text. A file preview also closes with the round button at the bottom or a tap next to the
  image.
- **Fast open.** The app and the last known state come from the device while it connects.
- **Claude Code stays up to date.** An hourly check, automatic install and an Update button on Home.

Upgrading from 3.x: `git pull && ./install.sh`, then reload the page. Nothing in `state/` needs migrating. A plain
`git pull` leaves out the new hook and the offer of the agent rules.

## 3.0

- **Chat sessions.** A session is a *chat*: a headless `claude -p` that the dashboard drives itself
  and renders as a conversation. Same account, same transcript files, same cards, inbox and push.
  A past conversation can be reopened as a chat (**Continue in chat**, same conversation).
- **New chat** — type the prompt and the project is picked from what you wrote (no tokens spent on
  that); change it with one click. **Resume** searches every past conversation of both accounts.
  The mic works in the dialog.
- **Code view and work in progress.** Every repo with uncommitted changes or unpushed commits, across
  all projects, in one place: per repo, per group of repos, per git worktree branch, or per session.
  Home shows it as one line that opens Code.
- **Checkpoints.** Each Claude turn that edits files gets a snapshot; see what the turn changed and
  undo (or redo) only the files that turn touched.
- **Review tray.** Comment on single diff lines, collect the comments, send them to a session as one message.
- **Fork, settle, snooze.** Fork a chat from where it is; dim a finished session until it needs you
  again; snooze one for an hour or until tomorrow morning.
- **Claude Code version check.** A new Claude Code build is started once as a test before chats
  use it; a broken one is skipped (chats stay on the last good build), and you can pin a version.
  Chats move to a new version on their own, one by one.
- **Project icons.** Found in the project (favicon, app icon, Expo icon, Android / iOS launcher
  icons), a tech glyph otherwise.
- **Chat header and rail.** A context meter, a session menu (new chat, compact, rename, move to
  another folder, kill), a files panel beside the chat, rename from the rail.
- **A new look.** One SVG icon set instead of glyphs, tonal buttons, an indigo primary action.
- **Smaller things.** Battery tile and push, an update button for Claude Code installed with mise,
  an optional Sleep button with a wake alarm, big pastes become a file, links that open New chat
  with a prompt, more settings (see [Configuration](configuration.md)).

Upgrading from 2.x: `git pull && ./install.sh`. Nothing in `state/` needs migrating.
