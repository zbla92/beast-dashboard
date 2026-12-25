# Clean-machine checklist for macOS

`run.sh` covers Linux only. Run these by hand on a Mac under a throwaway user, with a real Claude login, and write down
what was on screen for each.

Before: a new user with admin rights, logged in at the Mac itself. Note whether Homebrew, git, tmux, Node and Claude
Code are already there, since Homebrew is shared between users.

The command is `curl -fsSL <address of bootstrap.sh> | bash`.

| # | Do | Expect |
|---|---|---|
| 1 | Run the command from a script with no terminal (`ssh -T`) | exit 2, the manual steps, nothing changed |
| 2 | Run it with `sudo` | exit 3, "run this as a normal user" |
| 3 | Run it on a Mac without Homebrew | exit 3, Homebrew's command, "then run this command again" |
| 4 | Answer "n" to "Install what is missing?" | exit 5, the commands to run by hand, nothing changed |
| 5 | Run it and answer yes | sign-in works, the welcome chat starts by itself, the service runs, the link opens |
| 6 | `curl -s localhost:8787/api/state` | answers |
| 7 | Open the dashboard | the first-run card is there, its folder step done |
| 8 | Open a new terminal and run `claude`, `bd-chat --help` | both start |
| 9 | Run the command again | it offers the update, and the update finishes |
| 10 | In a new terminal: `cd ~/beast-dash && ./install-mac.sh --update` | finishes |
| 11 | Log out and in, then restart the Mac | the dashboard comes back by itself |
| 12 | Give a projects folder outside home that does not exist, then run the command again | the welcome goes on, the answers are applied |
| 13 | Close the lid on a MacBook during a chat | note what happens to the chat |

On macOS there is no linger and no Tailscale install step: Tailscale comes from the App Store.
