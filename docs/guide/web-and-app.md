# Web and phone app

The dashboard has two front ends: the web page and the phone app (iPhone and Android). **A chat feature is built on both,
or it gets a row here that says why not.** Change the row in the same change as the feature.

"not built yet" means there is no known reason for the gap.

## Writing and sending

| Feature | Web | App | Why one side does not have it |
|---|---|---|---|
| Send a message, also while Claude works (now or queued) | yes | yes | |
| Attach photos and files | yes | yes | |
| Paste a picture or a file | yes | yes | |
| Attached files show as tiles over the text, not as paths in it | yes, images as pictures | yes, images as pictures | |
| How far an upload is, and × to stop it | yes | yes | |
| Send while a file uploads: it goes out once the file is in | yes | yes | |
| Try a failed upload again | yes | yes | |
| Drop a file, long paste as a file, draw on an image | yes | no | not built yet |
| Dictation, with retry and redo | yes | yes | |
| Dictation: sound when the microphone is ready, stop after silence, send by itself | no | yes | not built yet |
| Draft kept per chat | yes | yes | |
| Queued messages: send now, edit, remove | yes | yes | |
| Queued messages: change the order | yes | no | not built yet |
| Queued messages: undo after removing | yes | no | not built yet; it needs more than the queued row (the outbox, the chat screen and an undo bar). Its rows already show the whole message with named buttons |
| Unconfirmed message: send again or discard | yes | yes | |
| A message Claude never took in says Not delivered, with Send again | yes | yes | |
| Stop Claude | yes | yes | |
| While Claude works: dots that turn into a square for a tool step | yes | yes | |
| Background tasks in the working row, open for progress and time | yes, as a count, one task by its name | yes, as a count | the name is not built in the app yet |
| Stop one background task | yes | yes | |
| Open a subagent from the task list | yes | no | not built yet |
| Read a message from another chat behind its "Message from" line | yes | partly: shows the line, not the message | not built yet |
| Bring back an earlier message with the up arrow | yes | no | not built yet |
| Quote selected text into the message | yes | no | not built yet |
| Run a shell command with `!` | yes | partly: shows the runs, has no shell mode | not built yet |
| Warning before a key or password is sent | yes | no | not built yet |
| Suggested reply | yes | no | not built yet |
| Ask for a reply again, shorter or simpler | yes, any finished reply | partly: the last answer only, from the chat menu | holding a message in the app copies it |
| A chat that compacted 3 or more times says so: continue fresh or dismiss | yes | yes | |

## Reading

| Feature | Web | App | Why one side does not have it |
|---|---|---|---|
| Tool steps, grouped, open for detail | yes | yes | |
| Small loader row while the chat clears itself and goes on with a note | yes | no | not built yet |
| Diffs inside tool steps | yes | yes | |
| Tables: copy as text | yes | yes | |
| Tables: copy as an image | yes | no | not built yet |
| Images and video, several side by side as a grid | yes | yes | |
| Picture menu: open, copy the picture, its link or its path, save | yes | yes, and Share | the share sheet belongs to the phone |
| Picture viewer: zoom, next and previous, caption, copy, save | yes | yes | |
| Links and file paths: icon, short name, menu with the full address | yes | yes, and Share | the share sheet belongs to the phone |
| Charts and other pages Claude makes with `bd-show` | yes | yes | |
| Pull request links: card with state, title and author | yes, on hover and in the menu | yes, in the long-press menu | a phone has no hover |
| Thinking | partly: says it is thinking | partly: says it is working | the transcript stores thinking without its text |
| Fold texts written while working into *Worked for…*, once the answer is in | yes | yes | |
| A chat opens at your last message, or where you left it | yes | yes | |
| Background updates that a newer one replaced fold into one line | yes | yes | |
| Older messages load on scroll, jump to the latest | yes | yes | |
| Your question stays pinned over a long answer | yes | no | not built yet |
| Ticks beside the chat, one per message of yours: read it, jump to it | yes | no | left out on purpose: made for a mouse and a wide window |
| Find in chat | yes | yes | |
| Copy code and selected text | yes | yes, copies a whole block | |
| Copy the last answer with one tap | no | yes | not built yet |
| Report an answer | no | yes | not built yet |
| Side chats (`/side`, `/btw`) | yes | yes | |
| Drag the side chat wider or narrower | yes | no | it fills the screen on a phone |
| Subagents | yes, own view with cost, from a background task | partly: the prompt and answer in the tool step | not built yet |

## Cards and plans

| Feature | Web | App | Why one side does not have it |
|---|---|---|---|
| Question cards | yes | yes | |
| Permission cards: allow, allow for this chat, deny with an optional note | yes | yes | |
| Approve a plan, or keep planning with a note on what to change | yes | yes | |
| The note of a refusal in a Codex chat: Codex gets it as a message right after the refusal | yes | yes | |
| Secret cards, also with the value of another project or for all projects | yes | yes | |
| Delete on the Mac: the paths, the command, Allow and Decline | yes | yes | |
| A chat that works but waits for a card says Needs you in the list | yes | yes | |
| Problem and access cards | yes | partly: shows the text, opens the browser to answer | not built yet |
| Plans: see progress, answer open questions | yes | yes | |
| Plans: a ring with the progress in the list of chats | yes | yes | |
| Plans: make a new one from a chat | yes | yes | |
| Plans: archive a plan, with an undo | yes | yes, by a swipe in Mission Control | |
| Plans: run to the end, clear and continue, update a plan | yes | yes | |
| Plans: read and restore archived ones | yes | no | not built yet |
| Plans: all open plans in one view, drop, keep or continue an abandoned one, undo a Complete | yes | no | not built yet |

## Chats

| Feature | Web | App | Why one side does not have it |
|---|---|---|---|
| Chat list, fixed order, one mark for what each chat is doing, counts per project | yes | yes | |
| What a chat is doing, without opening it | yes, rest the mouse on the row or tap the mark at phone width | yes, tap the mark | |
| No reply needed, for a question that needs no answer | yes | yes | |
| The processor share of a chat | yes | yes | |
| Jump to the next chat that waits | yes, at phone width | yes | the row over the composer is made for a phone; a wide window has no button for it |
| Mark unread | yes | yes | |
| Mute, folders, snooze | yes | no | not built yet |
| Rename, Kill | yes | yes | |
| New chat: project and account, opens an empty chat | yes | yes | |
| New chat: model and effort, continue an old chat, guess the project | yes | no | not built yet |
| New chat here (from an open chat): opens an empty chat with the same folder, login, model and effort and closes this one, asks first when it is still busy | yes | yes | |
| Change model and effort | yes | yes | |
| Context meter and Compact | yes | yes | |
| Clear | partly: a chat has no menu item, type `/clear` | yes, asks first | a chat on the web offers New chat here instead, which closes the chat and asks first when it is still working |
| Restart on a new Claude version, runner log | yes | no | not built yet |
| Sign in to Claude or Codex again when the login expired, then send the unanswered message once more | yes | yes | |
| Search old chats | yes | no | not built yet |

## Around the chat

| Feature | Web | App | Why one side does not have it |
|---|---|---|---|
| Push notifications, a tap opens the chat | yes | yes | |
| Answer from the notification | partly: Allow, Deny, go on; not on iPhone | yes: Allow, Deny, question options | iOS ignores buttons on web notifications; question options: not built yet |
| Notification kinds, quiet hours, mute | yes | partly: on or off | not built yet |
| Usage limits and reset times | yes | yes | |
| Pace: when a limit runs out | yes | yes | |
| Spend at API prices | yes: up to a year | partly: up to 14 days | the older days need their own request, not built yet |
| Analytics, cost by model and subagent | yes | no | not built yet |
| How many installs of Beast Code are in use | yes | no | not built yet |
| Machine load | yes | yes | |
| Ports, containers, stop services, keep one from stopping when unused | yes | no | not built yet |
| Open a file named in a chat | yes | yes | in an HTML file scripts run only on the phone |
| Open a folder linked in a chat | yes | no, its name shows as text | the app has no file browser for projects yet |
| Downloads folder of the server: browse, look at a file, save it to the device | yes | yes | |
| Search Downloads, filter it by kind, sort it | no | yes | not built yet on the web |
| Files of a project: browse, download, edit | yes | no | not built yet |
| Git changes: review, commit, push, undo a turn | yes | no, only the diffs in tool steps | not built yet |
| Settings | yes | partly: server, notifications, auto-send after dictation, link to the web, Updates, What's new, Privacy policy, Disconnect (Leave demo in the demo) | the other settings of the web are not built yet |
| Bots | yes | no | not built yet |
| Pair a device | yes | yes | |
| List and remove paired devices | yes | no | not built yet |
| Demo without a server | no | yes | the web page always comes from a server |

## Where shared things live

- Pure chat logic is in `public/shared-chat.js`. Change it here, then copy it to the app with `bun tools/shared.ts`
  (run in the app repo).
- The fields the app reads are listed in `test/fixtures/app-contract.json`. `test/app-contract.test.js` checks them
  against the real server.
