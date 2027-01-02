# Changelog

## 0.48.1

### Improvements

- **Claude subscriptions: Jolty now says it is Jolty** when it talks to Claude, instead of the name every app built the same way shares. This can make your 5-hour limit last longer. How much depends on your work.

## 0.48.0

### New

- **See who Jolty is asking.** While a chat asks another model or runs subagents, each one shows under that chat in Live, with its model and its time. A click takes you to it.
- A question to another model is now a card in the conversation: the model, the account, the question, the files and the answer.

### Improvements

- Claude Code and Codex come in their newest versions.

### Fixes

- After a reload (Ctrl+R) the chats that are still working show as working again, not as idle.
- The line above the message box for an agent that works out of sight is now as wide as the box, and in Glass and Frost it has its own background.
- A long command no longer pushes the status line past the message box or hides what Jolty is doing.

## 0.47.0

### New

- **GPT-6.3 Astra hears.** Attach a recording and it listens to it. Attach a video and it gets the frames together with the sound of the same seconds, plus the measured moments at which something is heard, so it can tell whether sound and picture are in sync. A chat can ask it the same way about a file. Works with your ChatGPT account and needs ffmpeg on the PC; a message takes up to 10 minutes of sound, a conversation up to 20.

### Fixes

- Closing Jolty never installs a waiting update over sessions that still work, unless you said so in the question it asks. The update stays for the next time. The same goes for shutting down Windows and for the restart after a restore.

## 0.46.0

### New

- Updates wait for your work. The update button shows what is running: answers, commands in the background, timers, sessions a conversation waits for, scheduled tasks about to start, or you typing. "Update when it is done" is the default; Jolty then restarts by itself, after a short countdown you can cancel. "Restart now" stays, and says what it cuts. The same question comes when you close Jolty with an update waiting, and from the phone.
- After an update everything is where you left it: the open conversations, the text you had started to write, the scheduled tasks, and the link between a conversation and the sessions it started. A conversation that was cut says so.
- The threshold for compacting can be set for one conversation alone: right click the sphere in its header and tick "Own threshold for this conversation". The sessions a conversation starts can have a threshold of their own too, in Settings. Whoever changes nothing keeps the general one.
- A video attached for a model that cannot watch videos now reaches it as still frames with their times, and both you and the model are told that they are frames and that the sound is missing. This needs ffmpeg on the PC.
- **One at a time for programs that allow only one.** When several sessions need the same thing, such as Unity, Blender or Roblox Studio, a chat can now take it by name and give it back. The others see who has it and why, wait in line without using your quota, and go on by themselves when it is free. It is given back on its own when the session's turn ends, when you stop it or when it is closed.
- **Sessions that start from the right place.** When a chat starts another session, it is now told if your folder has uncommitted changes that session will not see, or if the branch is behind the remote. It can start the session from another branch or commit, or take the uncommitted changes along (without ignored files, files that may hold secrets or very large ones). Your folder is never changed.

### Improvements

- A conversation that leads other sessions makes room in its context while it waits for them, so it reads their results at once instead of compacting first. Same summary, same limit, only the waiting moves. It follows the setting "Compact full conversations ahead of time".
- An update leaves what is yours alone: your instructions for every conversation are not told again to the old ones because Jolty's own wording changed, and what you wrote into the AGENTS.md of an extra Codex account is kept beside the refreshed copy instead of being lost.
- The quickest level of computer control has a new name, everywhere: Jolt. The level you chose and your shortcut stay as they were.
- When a chat asks another model for its opinion, it can say how hard that model should think, and the answer may take up to 10 minutes instead of 3.
- Sessions a chat starts, and the builds and tests they run, give way to the game or program you are in when the processor is full. The switch is in Settings, under Sessions started by a chat.
- **Project notes no longer fill up.** The notes that sessions share for a project stay short for whoever starts, while the oldest entries, and whatever a rewrite leaves out, go to an archive instead of being lost. A chat can search it when it needs something old. Notes you already have stay as they are.

### Fixes

- Phone: the whole conversation can be read. The output of a long step used to end after 6,000 characters for good; now the rest comes from the PC when you open the step, and "copy" takes all of it.
- Phone: reading back no longer jumps to the end by itself, long code wraps, wide tables slide sideways with a fade that shows there is more, and an opened step is no longer a small box that scrolls inside the page.
- Phone: a reply that was being written while the conversation loaded no longer shows some words twice.
- Commands a conversation had left running in the background are ended when Jolty closes. They used to stay on the PC with nobody to read them.
- A chat that looks at your accounts no longer says that Gemini needs a key, and the Gemini card offers to connect the account, not a key. What a question to Gemini finds out about its sign-in now shows on the Accounts page too.
- Tools that take long to answer, such as waiting for other sessions or asking another model, no longer end with "The operation timed out": the engines are told how long Jolty may need.

## 0.45.1

### Fixes

- NanoGPT and other API endpoints answer again when many MCP servers are connected. The request was refused with "Tool specification exceeds 1048576 bytes limit"; tools are now loaded as they are needed, like on Claude, and all your servers stay on.
- A refused request shows the provider's own message instead of "Claude error: unknown".

## 0.45.0

### New

- Volt is redrawn: black ink on calm surfaces, new typefaces, and the bright volt only where something needs you or runs right now. It comes in three versions: Volt, Volt Light on paper, and Volt OLED with true black. If you used Volt, you get the new one by itself.
- The look from before stays, as the theme Legacy. You pick a theme from a list with small previews, in Settings, General.
- Every conversation shows the logo of the AI it runs on, whoever serves the model: Claude, OpenAI, Gemini, DeepSeek, Kimi, GLM, Qwen, Meta, Hunyuan and over forty more. While the AI works the logo turns into the Jolty bolt. It turns amber when it waits for you.
- Abliterated and uncensored models have two violet horns on their logo, in the conversation list, the Live panel, the model menu and the Usage page.
- The Usage page shows what your agents did: how long they worked, alone and several at once, their actions, the files and lines they changed, the projects and the models, for today, 7 days, 30 days or all of it, with a calendar of the last year.
- Your history is counted again from the conversations on your PC, so older work shows up too. Nothing recorded before is lost, also when Claude Code deletes its old conversation files. The count is part of the backup, and a restore adds it to what the PC already has.
- Recent: your latest conversations stand at the top of the list, whatever their project.
- The agents a conversation starts show in it, each on a live card: which AI works, on what, the step it is at, for how long and with how much. Open a card to read its steps and its answer.
- A conversation can send a message to a session another conversation started, or take it over. It asks you first, and does it only after your click.
- The context indicator is a glass sphere with real liquid in it, in every theme. Hover it to see how full the context is and when it compacts by itself. Right click it to compact now, to turn Autocompact on or off, or to choose when it happens, with a recommended setting.

### Improvements

- Every hover explanation follows your theme, in place of the grey box of Windows.
- The sidebar is yours to divide: drag the lines between the menu, Live, the conversations and the usage, or move them with the arrow keys. The sizes are kept, a double click brings back the first ones. Live and the usage fold to one line with a click on their title.
- The conversations get more room: rows in Live are lower and the usage is one line for each account. In a busy sidebar on a 1440 pixel high window, 15 conversations are in sight, where there were 2.
- When a model asks you to choose, you see what you choose from. Options have pictures and previews in the card, one click picks one, and the magnifier opens it large, next to the others, without picking it. The card scrolls on its own and folds to one line, so the conversation stays in reach.
- Compare the options of a question side by side: they zoom and move together, at the size of the window or at their real size, on a light or a dark ground. Short points for and against, the cost and the reason for a recommendation stand under each option when the model gives them.
- Say more with your answer: add a note to your choice, ask the model to explain the options more simply, or ask for other ones and say why these will not do.
- What you chose stays in the conversation, with its picture. "Change my mind" lets you choose again and tells the model.
- The menu on the left is short: Scheduled, Skills and Settings, with the rest under More. An order you set yourself is kept.
- Sessions a conversation started fold under it in the Live list, with a count of what works, waits for you and is done.
- Click a project's name to fold its conversations. A folded project still shows when one of them works or waits for you.
- Click an account under Live usage for its details.
- The head of the Live panel is two lines: what runs now, and how full the context is. Click the second line for the files, commands and tools used.
- The plan of an answer is one folded line in the chat.
- The bar and pointer of computer control follow the new themes.

### Fixed

- With the taskbar set to hide itself, moving the mouse to the bottom of the screen did not bring it up after computer control had been used, only Alt+Tab or the Windows key did. Windows took Jolty's see-through window for a full screen program. It now knows it is not one.
- When the model went from one display to another, the window Jolty had on the first one stayed open. It closes now.
- When an agent started by Codex asked for an approval, you never saw it and it was refused. The question reaches you now, and says which agent asks.
- Clicks no longer get lost right after you change the page or the conversation, or while the lists sort themselves again. The lists wait until your mouse is done.
- A conversation that ran in the background opened with its whole history at once and was slow. It opens with the latest part, like the others.
- Image preview: a zoomed picture can no longer slide out of the window, with the wheel, the keys, a drag or when the window changes size. Its buttons no longer sit under the window's own minimize, maximize and close.
- On the phone the context indicator is back in the header of a conversation.
- On the phone Send stays above the keyboard when Jolty also asks how much a new model should think.
- On the phone what is chosen looks chosen again: in menus, lists and the model button some marks were missing.
- Buttons that stop a recording, a shortcut or a side chat said "Shut down" in English, and the like in other languages. They say "Stop".

## 0.44.0

### New

- A conversation that leads others keeps a better eye on them. Its list of sessions is short, says which one waits for your approval or your answer and what it asks, and can show only those.
- A lead can take in results as they come, instead of waiting for all its sessions, and put away the ones it is done with. Their engine stops using memory. Nothing is deleted: the conversation, the worktree and the branch stay.
- Started sessions can work in another project folder. The folder has to exist, and a whole drive, your user folder and Jolty's own data are refused.
- The model can check how loaded the PC is before heavy work: memory, processor, disks, graphics card and the programs that use the most. It only reads, and it has its own switch in Settings, Model access.
- Instructions for every conversation. Write once in Settings, Models and sessions, how you want models to work, and Jolty gives the text to all of them: Claude, Codex, OpenCode, Gemini, Hermes, local models and API key profiles. A change reaches open conversations with their next message. A model can change the text only with your click.
- Models save files from the browser without the Save dialog. They download a file with your browser's logins, or write what a page holds straight to a file. They write only to the project folder, Jolty's temporary folder and the folders you add in Settings, never replace a file, and do not save programs or scripts unless you allow it at the PC.

### Improvements

- Computer control looks different: the coloured frame and tint over your screen are gone. You see Jolty's own pointer, with the bolt of its logo, the way it goes, the button or field it is about to use, and clicks, drags and scrolling at the moment they happen, in the colours of your theme.
- One bar at every pace says what the model is doing and which step it is at. It has a Stop button, counts the seconds before Jolty takes the mouse, and lets you approve a program right there. It slides out of the way when the pointer needs its place.
- Computer control is faster. Jolty reads the screen much more quickly, so each step waits less. How much you gain depends on what else is moving on the screen.
- The model needs fewer calls: it can get the list of buttons together with the picture, start a program inside a series of steps, and no longer waits eight seconds when a link opens in a browser that is already running.
- The box of the Jolt shortcut is clearer, and in Glass and Frost it no longer has a coloured rectangle behind it. Settings shows how the pointer moves at each pace.
- Scrolling to the right in computer control goes to the right. It went to the left.
- Clicks answer at once while the model writes a large file with Live code open. Only the lines that change are drawn again, not all of them 16 times a second.
- Smoother on the phone and on slow PCs: opening Settings, a conversation or the model menu makes the page work out far fewer styles.

### Fixed

- Glass and Frost: the side chat stands beside the conversation. The chat's header and message box no longer run under it, and in a narrow window the conversation does not show through it.
- A new conversation whose first answer came, or failed, at once no longer goes on showing that it works. In the Volt theme it could stay that way, without its title and model, until the next message.
- Safety of the new features: "Allow" on the screen bar ignores a click made in the half second the question comes up, sessions cannot be started in settings or start-up folders, files that build tools run by themselves are not saved, a download cannot be redirected to this PC or its network, and OpenCode asks before saving a file from a page.
- Phone, PC screen: sliding two fingers sideways now scrolls the right way. It went the opposite way.
- A folded card of steps no longer shows a green check when a step in it failed. It shows a red mark and says how many failed.
- Glass and Frost: the working line above the message box stands on its own small pane, so an approval's buttons or the text that scrolls behind it no longer run through its words. A click beside it reaches the conversation.
- Glass and Frost: the cards above the message box (a costly message, a note about your message, the check of the files, an update) no longer let the conversation show through their text.
- Settings, backup: the last update stands apart from the button under it, and everything in that card is evenly spaced again.
- Settings, Jolty in the browser: the install steps stay inside their card in a narrow window, however long the folder's path is, and the copy icon beside it is no longer squeezed.
- Phone: the date under your own message is always whole. When there is no room beside the buttons it takes a line of its own, and on small phones the buttons fit too.
- The mascot moves away when a menu opens under him, for example the list of models in a small window.
- Phone: the menus above the message box (models, permissions, tools) stay whole on the screen. The first rows of the model list could run off the top.
- Phone: a tap on the conversation or page already open closes the drawer and shows it.
- Phone, Glass and Frost: the hint about adding Jolty to the home screen can be read, the message box no longer shows through it.

## 0.43.0

### New

- A conversation goes on past a usage limit. A card offers it in one click: on another of your accounts or models, or at the reset. When you allow it, Jolty does it by itself. It never picks a paid key on its own, and another provider only if you ticked it in Settings.
- Ask another model on any answer. One or two models from your accounts answer the same question side by side, a note says where they agree and where they do not, and the conversation can go on from the answer you choose. Before anything is sent you see what goes and to which company.
- Waiting for you: one page for everything your conversations need from you, on all accounts. Approvals, questions, decisions, failures and finished conversations are there, also after a restart.
- Phone notifications, with Jolty closed on the phone. They say only that a conversation finished or needs you, nothing from it. There is one per conversation until you look, and none while you work at the PC.
- Models can work on Jolty itself when you ask: change a setting, a value in an engine's configuration, or rename, pin and archive conversations. Safety settings wait for your click, everything a model changed is in a list in Settings, and what can be put back has an undo button. Each kind of access has its own switch.
- Jolt, a new level for computer control. The pointer jumps straight to its target and text goes in at once, with a Stop bar and marks on screen and a countdown before sending or deleting. It has its own shortcut, which opens a small box where you say or type what you want done.
- Started sessions can control the PC, from a setting or when their lead gives it to them. Only one session drives the mouse and keyboard at a time.
- Automatic project. A conversation with no folder chosen works in the Jolty folder, where the model uses a project that fits or creates one. Settings can keep opening new conversations on the last folder instead.
- Jolty asks before an expensive message. After a long pause in a large conversation the model reads all of it again at full price, so Jolty offers a new conversation that points at the old one, or lets you stay.
- Dictation shows the words while you speak. Words that may still change are lighter, and at the end the whole recording is read once more, so the final text is as accurate as before. You can type around the words or fix them meanwhile, and Enter ends the dictation and sends the message with the final words. It can be switched off in Settings, Dictation.
- Images show under the line that names them. When an answer writes the path of a PNG, JPG, WEBP or GIF on this PC, you see it as a thumbnail: point at it for a larger preview, click it for the full picture, its path and its folder. Only the project folder, your memory, Jolty's temporary files and the folders you approve are read. There is a switch in Settings.
- Disk space, in Settings, About. It shows what takes room and exactly what would be deleted. Once a day Jolty removes its own finished leftovers: temporary files left by a crash, the installer of the version you already have (over 400 MB after each update) and interrupted saves that were replaced. Conversations untouched for a month are compressed by Windows with nothing lost. Conversations, memory, skills, settings, accounts and backups are never deleted, there is a log of what went, and you can switch it off.
- Connectors can be switched off, all of them. The menu under the message box lists every connector the chat loads, also the ones that come from plugins and from your account, and you can turn each one off for that chat, or for every new chat in Settings.
- Compaction is visible and can be stopped. A card above the message box shows how long it has been running, how much is in the context and how much of the summary is written. You can keep writing meanwhile, and Stop leaves the conversation whole.
- Full Claude Code conversations are compacted ahead of time, while you read the answer or write the next message, so you no longer wait for it after pressing Enter. It costs extra only if you never write there again. There is a switch in Settings.

### Improvements

- Connectors start by themselves when the model needs them, so their tools take no room in the context until then. The conversation says which one started and why. A pin keeps a connector's tools there from the first message, for one conversation or for all new ones, and any connector can still be switched off.
- The thinking level is asked once for each model and remembered for it.
- Phone: name your phones, test how fast the line to the PC is, and ask for the pairing code right in a conversation. The app on the home screen usually connects without a second code, and the PC tells you when the phone can no longer reach it.
- In the live list and the sidebar, a conversation whose parallel sessions are working is marked as the lead, with its own title under it.
- A message shows in the conversation the moment you press Enter, with a line that says where it is: sending, received, waiting for the current step, with the model. One that did not go stays there with the reason and "Send again", and it can never arrive twice.
- Computer control is faster. Every action answers with the new screen instead of needing another screenshot, several known steps run in one go, and buttons are clicked by their number or name instead of a guessed position. A series stops at the first surprise, with the same questions and limits as before.
- Gemini is faster. Its page opens while you write the message, the text goes in at once instead of line by line, and the answer shows as it is written and ends as soon as Gemini is done.
- Computer control moves and types at the fast pace unless you chose another one. What you picked in Settings stays as it is, and the levels that move and type like a person are still there.
- The Library and the search through old conversations no longer freeze the window. The Library fills in from the newest conversation while the older ones are still being read.
- Starting Jolty writes far less to the disk, looking through your skills no longer holds the window, and switching between conversations is quicker.
- Phone: when Tailscale loses the address, Jolty puts it back by itself. The Phone panel says what is wrong and has a Repair button, and it never replaces something else you share or opens the address to the internet.
- Phone: pairing is easier. A new link works on a phone that was paired before, codes are accepted the way people type them, and "Disconnect phones now" lasts until you press Reconnect on the phone.
- Phone: the controls under the message box stand in even rows: the model and its permissions, what is switched on, then the buttons with send at the end.
- Tablet: buttons are large enough for a finger, text fields no longer make the page zoom in, and the message box stays above the keyboard.
- Updating a skill that is a Git clone backs up only what the update can change, not everything the skill has built.
- A new install starts with safer worker sessions (Auto instead of no permissions), the middle thinking level for a model never used, and the normal mascot size. Settings you already have do not change.

### Fixed

- The newest Claude models show as soon as your account has them, now Opus 5.6 and Sonnet 5.6. Before, one failed read of the account's list brought back the older models for ten minutes, and a conversation with no model picked started on the older default.
- The model button of a conversation with no model picked names the model it really runs on.
- With many running sessions, the Live list scrolls and your account stays in sight at the bottom of the sidebar.
- The search bar of a conversation fits on a phone and in a narrow window.
- The question about the thinking level is no longer cut off in Glass and Frost.
- On a phone with the keyboard open, the question about the thinking level no longer pushes the Send button off the screen.
- Buttons that close a dialog say Cancel, not Undo, and "Subscription" on the Accounts page is translated in every language.
- Codex: a stopped answer is told once, with the reason.
- The Jolty mascot keeps off the buttons while a question waits, and stays under dialogs.
- The question card fits the smallest phones.
- Gemini works again on Google's new page. Google rebuilt gemini.google.com, and Jolty no longer found the message box there and said you were not signed in. The page some accounts still have works as before.
- iPhone, Jolty on the home screen: with the keyboard open the page no longer slides up under the clock and the battery, and the text cursor no longer shows below the message box.
- Small phones with the keyboard open: the whole message box stays in view, with its send button.
- Stop, Send and the other controls stay inside the message box at every window size and in every language. What does not fit goes to a second row, and the model's name can always be read.
- In a small window the chat's title keeps its place. The folder, account and limits next to it leave whole when there is no room, instead of being cut to one letter.
- The thin bright line along the bottom edge of a maximized window is gone. When the Windows taskbar hides itself, Windows leaves two rows of pixels open there and the window behind showed through. The taskbar still comes up as before.
- The side chat and the Live panel no longer squeeze the conversation or run off the edge. Where both do not fit, the one you opened last stays, and the Live panel comes back when you close the side chat.
- The line under the title bar goes all the way to the edge, under the window buttons too.
- Glass and Frost: the thinking text in the Live panel no longer loses the first letter of its lines, and the New conversation button is no longer pressed flat in a window of the default size.
- Dictation from the phone works. The recording reached the PC in a form it refused without saying anything. On a slow line it now goes in pieces, and after a cut only the rest is sent.
- Pressing Stop during the 3 second warning before computer control starts really stops it, and a zoomed screenshot is really enlarged, so clicks after a zoom land where they should.
- Stopping computer control with Ctrl+Alt+Esc no longer gives old conversations today's date and moves them over the recent ones. A conversation moves up the list only when a message is sent or an answer arrives.
- A conversation that waits for other sessions is woken once for each report, not again and again by the same one, and at a usage limit it waits for the reset.
- A new Jolty on a PC that is not in Romanian no longer turns Romanian at its second start. Nobody's current language changes; you can pick another one in Settings, General.
- Turning Remote off no longer waits half a minute for a phone that is asleep.
- Tailscale is found where Windows installs it.
- Conversations with very long tool results no longer stay in memory for as long as Jolty runs.
- Glass and Frost: grey text and links on the phone and in Settings are easier to read, and the QR code's corner marks show on the light theme too.
- Computer control: a click by name asks again when the program had not built its list of controls yet.

## 0.42.1

### Fixed

- Undo in Codex, OpenCode and Hermes chats no longer fills the disk. Every chat kept its own copy of the whole project folder, and a copy that failed stayed behind as gigabytes of unused files. All chats of a folder now share one packed copy, and the unused ones are removed shortly after Jolty starts.
- Undo now works in folders where it silently failed before, such as a folder with other repositories inside it or a very large one. The first copy of a large folder finishes in the background, so the very first message there may have nothing to undo to.
- Files over 100 MB are left out of the undo copies, and no new copy is made when less than 2 GB of disk space is free.
- The setting that sends hard jobs to Opus now uses the newest Opus you have and shows which one that is, instead of naming an older version.

## 0.42.0

### New

- Messages have their own menu: reply to a message or mention an earlier one in the box, and see which messages a reply refers to.
- Subagents are visible: when the model starts its own helpers, a bar in the chat shows them, and you can open one and read what it is doing.
- One status mark for a turn. The three working dots move into the footer of the finished answer and turn into its end mark; stopped and failed turns have their own marks.
- Diagnostics and clean-up in Settings: copy a local log of crashes and errors (keys, e-mails and your user path are removed from it), or delete all Jolty data after Windows asks you to confirm.
- What you attached to a message you have not sent yet, the cursor and the scroll position stay with each conversation while you switch between them.

### Improvements

- Jolty uses much less processor and memory while agents work. Spinners and the activity board no longer redraw the whole window, the conversation list keeps only the rows near what you see, and conversations you are not looking at leave memory. In our test with four conversations writing at once it used about half the processor and about a quarter less memory.
- Long conversations are written to disk less often while they stream.
- A damaged settings file is set aside and the last good copy comes back, with a notice. A page that fails shows an error card with "Try again" instead of taking the window down.
- Keyboard focus is visible everywhere, Windows high contrast is supported, and more counts have the right wording for one ("1 reply", not "1 replies").
- The thinking of models behind any endpoint now shows in the chat.

### Fixed

- In Glass and Frost, "Report a problem" and the merge assistant are no longer cut off by the sidebar, and dialogs are no longer see-through.
- In Frost, the quick entry box can be read again.
- In Glass and Frost, messages passing under the chat's header are blurred along its whole height, so its title stays readable, and the sidebar is no longer cut on its left in a narrow window.
- In Glass and Frost, the Live panel that opens over the chat in a narrow window is solid, so the messages behind it no longer run through its text.
- In a narrow window, the whole interface can no longer slide sideways and stay there.
- In a short window the sidebar keeps a few conversations in sight, and the new chat's message box is no longer cut off.
- "Save" in Settings no longer undoes a theme you just picked.
- Automatic updates that you turned off stay off after a restart.
- Quitting waits for the copy of your Obsidian vault to be written whole.
- Every model takes a message while it works, like Claude: you no longer need Send now, the chat stays live, and it no longer stops with an error. Where a model cannot take it mid turn, it goes out by itself right after.
- Sessions started by a chat that has Computer switched on can use the PC too, with at least the same questions as the chat that started them.
- Steps that start or write to other sessions now show the name of the chat and the message that was sent, folded or open. Click the name to open that chat.
- Phone: the empty band under the message box in the home screen app is gone, and the box is no longer cut off at its bottom edge.
- Phone: pictures open full screen with pinch to zoom, pan and double tap, in full resolution. Save sends them to the phone, and Back closes the preview.
- Tables: on touch screens and in narrow places the MD, TSV and CSV buttons sit above the table instead of covering its titles.
- A full disk no longer crashes Jolty. What could not be saved waits in memory and is written when there is room, and you are told.
- Listing models or opening Accounts no longer opens Gemini in the browser: the page shows the last known status, and Gemini opens only when you press Check.
- Conversations are named after what you asked, not after the project folder; a plain greeting gets its title from your first real request.

## 0.41.0

### New

- Every batch of tool calls is now one card in the chat: a small spinner while it runs, a check when it is done, a chevron on the right, a lighter background under the pointer, and a click opens the steps. The short sentence the model writes sits between the cards. All of it takes its colours from the theme you use.
- While the model thinks, the line says so with a light that sweeps across the words. Click it to read the thought as it comes in; a thought you opened while it arrived stays open.
- The working line above the message box now says what is happening instead of just "Working": reading files, editing a file, running a command, searching the web, waiting for a command that runs in the background, waiting for the sessions it started, writing the reply. A step that runs long shows its own time ("Running a command: npm run build, 7 min"). It uses the same words as the Live panel, so the two never disagree.
- The dot next to the time and tokens is now three dots that move around each other. The pace and the glow follow the effort you chose, from slow and quiet to quick and bright. Under a finished answer they play one short orbit and settle, and play it again when you point at them. With "Reduce motion" on, they stay still.
- The thinking effort is now a slider instead of a row of buttons, and its handle is the Jolty bolt. Each level has its own energy: a calm breath at the lowest, a heartbeat, ripples, sparks running along the track, and an electric arc with a burst at the highest. Drag it, click the track, or use the arrow, Home, End and Page keys. It works with touch, right to left, and for models with three levels as well as six.

### Fixed

- In Glass and Frost, the model picker menus no longer show the message box and the chat through them.

## 0.40.0

### New

- The agent's task list now shows inside the chat, right under the reply that wrote it: a spinning ring on the step it is doing, a dashed circle on the ones waiting and a check on the finished ones. Older turns keep how their list ended, the newest one follows live. The collapsible bar above the message box stays: click it to open the full list, click again to close it. While a turn runs, its clock and tokens now sit in that bar, so there is no extra "Working" line above the box. The old "Plan" rows of the task list tool no longer repeat what the list already shows.
- Every finished answer ends with a quiet line of how long the turn took and how many tokens it wrote, for example "1 min 23 s · 2.7k tokens". It is saved with the conversation, so it is still there when you reopen it. Engines that report no tokens show the time alone.
- Your own messages have an action row on hover: how long ago you sent it, Fork (a new conversation from that point), Undo (go back to that point), Edit (change the message and send it again) and Copy. Claude Code and Codex really rewind their context; the other engines start from a short summary of the conversation up to that point.
- Select text in a chat and a small pill appears next to it with "Ask in the side chat", "Quote" and a microphone to dictate a comment about the selection.

### Fixed

- The line of the current step in the task bar no longer shows a stray blinking square and vertical line.
- In Glass and Frost the task bar is no longer see-through, and editing a message no longer cuts off the first letter of each line.

## 0.39.6

### Fixed

- Jolty no longer stutters while an answer streams in. A small check that decides whether a chat is waiting for the sessions it started walked through every conversation you have, on every piece of text that arrived. With a few thousand conversations that took about a quarter of the app's time, and frames were dropped. It now counts once per change instead. Measured on a copy of a real install with 2,278 conversations: frames longer than 50 ms during a streaming answer went from 22 to 5 in six seconds, and the script time went from 480 to 163 ms per second.

### Improvements

- Claude Code and Codex are updated to their latest versions.

## 0.39.5

### Fixed

- Pairing a phone no longer shows an empty white square with a "Copy link" button that does nothing. After Jolty started, it did not yet know this PC's Tailscale address when you pressed pairing, so it could not make the link and the QR code. It now reads the address at that moment. If Tailscale really is off, the card says so and offers "New code" instead of a blank square.

## 0.39.4

### Improvements

- A chat that started sessions and waits for them now stays in the Live list, above the sessions that work, with the outlined square and "Waiting for one session". Its sessions sit under it. Before, it dropped out of Live as soon as its turn ended, and its sessions looked like ordinary ones, so you could no longer tell which chat leads them or ask it for progress. It does not count as "waiting for you"; when its sessions are done it becomes an ordinary finished chat.

## 0.39.3

### Fixed

- The usage meter no longer freezes on an old number (for example 54%) while you work. Jolty read the limits of your account every 30 seconds, the server answered "too many requests" and kept refusing for a long time, and the number stayed where it was. Now an account is read at most every 2 minutes, and after a refusal Jolty waits 5, 10, 20, then at most 30 minutes (the server's own wait time is 0, so it was useless), and asks Claude Code directly only every 10 minutes.

## 0.39.2

### Fixed

- The usage meter no longer jumps between 0%, the real value and an old 99%. A reading of a 5-hour or 7-day window that already ended, or of an older window, no longer replaces the one that is running. Inside one window a live reading can only raise the value, and the 0% "no window running" mark is used only when the account itself says so, not when the probe simply has not seen that window yet. A chat that stays open for hours no longer sends the old window again.
- Diagnosis: when an empty file named `trace-limits` is in Jolty's data folder, every limit write is logged to `limits-trace.jsonl` with its source, the old value and the value shown.

## 0.39.1

### Fixed

- Jolty no longer closes with "A JavaScript error occurred in the main process" (EPERM, rename) when Windows holds one of its data files open for a moment, for example while an antivirus or the backup reads it. If the safe save is refused, the file is written in place and the next save tries again; the use-time counter can no longer take the app down over a failed save.

## 0.39.0

### New

- A chat that started sessions with start_session no longer leaves you alone when its own turn ends. While its sessions still work, it shows "Waiting for 2 sessions" above the message box and an outlined square in the sidebar instead of looking idle. Each time one of them finishes, Jolty wakes the chat with that session's result, so it checks the work, merges it and tells you what came in. Nothing runs and no usage is spent while it waits: the chat is woken only when a session ends, never by polling. The wake-up shows as a short note in the chat ("Session “Tests” has finished. One is still working."), not as a message from you. Press Stop on the chat and it stays quiet until you write to it again.
- Chats that start sessions are told to work on their own part, then end their turn with a short status line instead of looping on wait_for_sessions, which cost a model call every 100 seconds.

## 0.38.2

### Fixed

- The 5-hour bar of a Claude account no longer disappears after it resets. It used to vanish until the next full read, and the model bucket (Fable, 0%) moved up into its place in the sidebar. A limit that has reset now stays on its row at 0%, in the same order as before: 5 hours, then 7 days.

## 0.38.1

### Fixed

- The sparkle button ("Improve message") can no longer replace what you typed with a model's raw tool-call text. A helper model sometimes answered with markup like <tool_call> instead of a rewrite, and Jolty put it in the box in place of your message. Such a reply is now refused and your message stays as it was.

## 0.38.0

### New

- Every conversation in the sidebar list has a second line: what it is doing right now, what it waits for, or the start of its last answer. A status mark shows if it runs, waits for you or is done, and a running one shows how long it has been going. Turn it off in Settings ("Rows with details in the list") and the rows are as thin as before.
- Live tells you how many conversations need you ("2 waiting for you") and ends with a "Next" line. Ctrl+J opens the next conversation that needs you from anywhere (the ones waiting for an approval first, then the finished ones you have not seen). Ctrl+D hides a finished conversation from Live. Both keys are in the shortcuts sheet (Ctrl+/) and on the buttons.
- Hold Alt to dictate. With the cursor in the message box, hold Alt while you talk and let go: the text lands at the cursor, transcribed on your PC as before. A quick Alt tap does nothing and Alt+1 to 9, Alt+arrows and the other combinations work as they did. The mic button shows the key. It can be switched off in Settings ("Hold a key to dictate").
- A line above the message box while Jolty works: "Working", the time so far and the output tokens of the turn, so you see the cost climb. It reserves its row, so nothing jumps when it appears.
- A long run folds into one row: "12 steps so far", with the tool in use under it while it works and "12 steps" when it is done. A click opens the steps, and Find still searches inside them. A turn with three tool calls or fewer stays as it was.
- Files the assistant creates or changes show as a chip with the name and the size ("wade-play.html 20.5 MB"). A click shows the file in Explorer. Jolty only reads the size, never the content.
- The computer's name can sit in the chat header, before the folder. It is off by default: turn it on in Settings, and type another name there if you do not want the one Windows uses. It hides in narrow windows. Useful when you work on more than one PC.
- Sessions a chat starts with start_session can run on any model Jolty can use, not only on the model of the chat. The chat names a profile, a model and an effort from list_models (Claude, Codex, OpenCode, Gemini, a local model), and Jolty checks the names against what is signed in and below its limit. A wrong name comes back as an error that lists what works, never as a silent switch to another model. The models you set in Settings for simple and hard jobs still apply when the chat names none.
- Unpackaged builds show a small "DEV branch @ commit" line at the bottom of the sidebar, so a test window is never mistaken for the installed app. Installed builds do not show it.

### Improvements

- The Stop button shows its key (Esc). The new keys are in the shortcuts sheet.
- The new texts are translated into all 12 languages.

### Fixed

- A session that could not start (the engine refused it) no longer leaves its git worktree behind.

## 0.37.1

### Fixed

- The glow that shows Jolty is using the PC covers the whole screen again. With a bar that reserves space at the top of the screen (the Seelen UI top bar, a taskbar moved to the top), Windows pushed the glow below the bar, so its top edge and the status pill sat under it. The glow now always takes the full monitor, above the taskbar and such bars, on every monitor and at any scaling, and goes back into place when a bar appears or changes size while Jolty works.

## 0.37.0

### New

- NanoGPT models read like Claude's. Each model shows the name NanoGPT gives it ("DeepSeek V4.1 Flash Heretic Thinking", not the id), with its context size and price per million tokens under it, the id on hover, and only the thinking levels the model really has (GLM 5.3 has no "off", heretic has all six). Models of other providers (DeepSeek, OpenRouter and the like) get a readable name from their id too, and the model list in an account shows the name next to the id.
- NanoGPT tells Jolty per model whether it reads images. A model that cannot (GLM 5.3 Uncensored) no longer ends a chat with a 400 error once a picture is in it: Jolty describes the picture with the vision profile, as it does for other models without vision.
- Real cost on NanoGPT. Every turn is priced with the price NanoGPT lists for the model it ran on, so the cost no longer depends on one price typed for the whole account.

### Improvements

- The privacy chip says only what every route promises. A model is "ZDR" only when all the routes NanoGPT can use for it keep no prompts; a mix shows "ZDR partial", and its hover text names the two key settings in NanoGPT ("ZDR only" and "EU only") that make the safe routes the only ones. "EU" now follows NanoGPT's own list of reviewed EU routes, not the country code, and a route with no privacy answer counts as not safe. Models NanoGPT publishes no routes for show "ZDR ?" instead of nothing, and the warning about someone else's personal data in the message box now shows for everything that is not fully ZDR.

### Fixed

- DeepSeek V4.1 Flash showed 39 on the DeepSeek account and 29 on NanoGPT. Both are the same model; the account used an old fallback score. The fallback now matches the benchmark (33 at max effort, 23 for V4 Pro) and the daily scores table knows DeepSeek's own names "deepseek-flash" and "deepseek-pro".

## 0.36.2

### Fixed

- A conversation that keeps working on its own stays in Live. When a command left running in the background finished (a long build, a render), Claude went on by itself to report the result, but Jolty only counted a turn as running when you sent a message, so the conversation dropped out of Live after 15 seconds while it was still working. Jolty now sees that turn start from what Claude writes and shows it as running, with its clock, until it really ends.

## 0.36.1

### Fixed

- The Computer switch stays on. Jolty switched Computer off in every saved conversation each time it started, so after a restart or an update the choice you made was gone. It now stays as you left it, in old and new conversations. Ctrl+Alt+Esc, or the switch itself, still turns it off. In the "No permissions" mode the model can act on the PC without asking, as before, so check the mode before relying on the switch.
- The bar under the message box no longer crushes its controls next to a long model name. With a model like "pqhaz/DeepSeek-V4.1-Flash-1017-abliterated" the permission label read "A...", the project "Cursor j..." and the model "pqhaz/DeepSeek-V4.1...". Now the permission label, the switches and the send button keep their words, the project name and then the model name give way first (the project shrinks to its icon on a narrower box), the button shows the model without the "owner/" prefix (the menu and the tooltip keep the full name), and on a narrow box the controls take two rows with the model filling the first.

## 0.36.0

### New

- Refresh on the phone. There was no way to make the phone read everything from the PC again. Now pull down in the side menu (when it is scrolled to the top) and let go, or tap the new refresh button next to the number of conversations. The phone opens a fresh line to the PC and reads the lists, what runs and what waits for a yes, and the open conversation again.
- A long press on a conversation (or a Live item) in the side menu opens the same menu as a right click on the PC: pin, archive, rename, the merge assistant, hide from Live. iPhones never send a right click, so those menus were out of reach.

### Fixed

- The phone now shows what runs on the PC. A turn that was already running when the phone connected, or one started on the PC while the phone was open, was missing from Live on the phone: the PC tells it right after the line comes up, but the page had not subscribed yet, so the message was lost. The page now gets the current state when it subscribes.
- A finished conversation leaves Live on every device once it has been seen on one. If you asked something from the phone, the PC kept the finished check forever (and the other way round). Looking at it, or hiding it, on the phone or the PC now clears it on both.
- One tap opens a conversation or a menu on the phone. iPhones swallow the first tap on anything that changes when the finger hovers, and the app had many of those (hover buttons, hover tints). Hover styles now apply only on devices that have hover; the desktop looks and behaves as before.
- The PC screen on the phone is sharp. A 4K screen was sent at half its pixels (never more than 1920 px wide), so text was soft and zooming blew up a small picture. The quality steps now keep the pixels and give up frames first (4K at 60, 4K at 30, 1440p, 1080p, 720p, 540p), whole pictures come every 8 s instead of 4, and a whole picture gets room to arrive in one piece. Phones on a slow line still drop down step by step.
- The chat on the phone follows the stream. It now stays at the bottom while a reply streams, when you send a message, when a conversation opens, and when pictures or code blocks grow after the first paint or the keyboard opens and closes, and it stops following the moment you scroll up by hand.
- No more black strip under the app on the phone. The app now always fills the visible area (with and without the keyboard, in the browser and installed, portrait and landscape), the composer sits on the bottom edge above the home bar, and the page background follows the theme so a short gap can never show as black. The glass header no longer lets text show through it.

## 0.35.2

### Improvements

- The bundled Claude and Codex command line tools are updated to their latest versions.
- Jolty tells you when a Claude account has been signed out. Anthropic's server can end a sign-in on its own (the saved login stops being accepted), and until now you only found out when a chat would not start. Now a notification names the account, and clicking it opens Accounts and keys. It checks every 10 minutes and tells you once per account.
- "Connect the account" opens the sign-in page in the browser Jolty uses (the one you are already signed in to Claude with) instead of whatever Windows has as default, which sometimes opened nothing. It also fills in the email of that account, so a second account is not signed into the wrong profile.

### Fixed

- The phone no longer ends up on a black screen with only the bolt in the top left corner. That bar is what the PC draws first while the app's scripts load; when they could not load (the copy kept on the phone was older than the PC's Jolty, or a script failed), it just stayed there with nothing behind it. Now the phone clears the old kept copy and loads the page again by itself, and if the page still does not come up after a few seconds it says so, with Reload and "Clear and reload" buttons and the last error in small print, so a screenshot shows what went wrong.
- The highlight in the phone's side menu sits on the page you are on. It was drawn for the desktop's 34 px rows, but rows are 44 px on a phone, so it drifted up and showed as a stray band between two items.

## 0.35.1

### Fixed

- Jolty the mascot no longer gets stuck in the bottom right corner. When the window had no free spot for him (a picture opened full size, a narrow window, a crowded page) he hopped into the corner over the message box and kept hopping there every moment, with a landing sound each time. Now he stays still and quiet while a picture, menu or dialog is open, and when there is no room at all he fades out where he is and comes back as soon as there is space.

## 0.35.0

### New

- Jolty fits any screen. It is laid out for a 4K screen at 150 %, and on a 1080p screen or a laptop it felt crowded, so on Automatic it is now drawn a little smaller there and more fits in the window. Settings has a new "Interface size" choice (Automatic, or 80 % to 125 %), and Ctrl + mouse wheel or Ctrl +/- change it on the spot; Ctrl+0 goes back to Automatic. It follows the window to another screen and adjusts when Windows scaling changes.

### Improvements

- The remove button on attached pictures looks like the rest of the theme: a small chip inside the corner (round on Glass and Frost, square on Volt) that shows when you hover the picture, and the thumbnail now clips to its own rounded corners.
- The activity board in the Live panel no longer leans towards the mouse; it stays flat and still.

### Fixed

- Pasting pictures is more reliable. A picture Chromium cannot open (HEIC, TIFF, an SVG without a size) no longer fails with "invalid image"; it goes along as a file the model opens with its tools. A picture pasted twice by the same app (one copy per format) is attached once, transparent screenshots get a white background instead of black, and very large pictures are shrunk until they fit under the 5 MB the Claude API accepts.

## 0.34.1

### Fixed

- Images saved on this PC now show up in the reply even when their path runs through a folder whose name starts with a dot (like .claude). The path lost a backslash on the way and the picture stayed a plain link.

## 0.34.0

### New

- Images show up right inside the reply. When a model wants to show you a picture (a map from a guide, a screenshot it saved, an image from a page it read), it embeds it and Jolty displays it in the chat instead of a bare link. Click an image to open it full size, right-click to copy or save it. Images from the web are fetched without cookies, only real PNG, JPEG, GIF and WebP files are shown, and a web address that looks like it could carry data out waits behind a "Show the image" button instead of loading by itself.

## 0.33.3

### Fixed

- The chat follows the end of the conversation more reliably. When a conversation opened, or the box under the chat grew (a second line of text, a note, an attachment) or the window was resized, the chat could stop a few lines short of the end and stay there. It now keeps following in those cases too. Scrolling up by hand still lets go at once, and scrolling back to the bottom resumes following.

## 0.33.2

### Fixed

- The right-click menu no longer opens partly outside the window when you click near the bottom or the right edge, on the Glass and Frost themes. It was placed using its size while it was still growing in.

## 0.33.1

### Fixed

- In the Live panel, a long command under "Running" was cut after three lines. It now shows up to eight, and the whole command is still in the hover and in the Terminal tab.

## 0.33.0

### New

- NanoGPT models show what their route does with your prompts. In the model picker, each NanoGPT model carries a small ZDR mark (zero data retention, with the EU where the provider is inside the EU) or "no ZDR", and the hover explains it.
- A note above the message box when the text looks like it holds someone else's personal data (an email address, an IBAN, a phone number) and the chosen model does not promise zero retention. It never blocks the message; it only tells you to pick a ZDR model or use made-up names.

### Fixed

- Import no longer lists Jolty's own helper requests as conversations. The Claude and Codex list of conversations to bring in (Import, sidebar refresh) showed hundreds of rows reading "Name this conversation so the user can find it..." and "Rewrite the message below..." (the calls that name your chats and improve your prompts). They are left out of the list, of the count and of the import, and the ones already imported with nothing said in them are removed at start.
- The 5 hour limit shows 0% used, instead of nothing, while no 5 hour window is running.

### Improvements

- Updated the Claude and Codex engines, the updater tooling and other dependencies to their latest compatible versions.

## 0.32.1

### Fixed

- Using your PC with two monitors at different scaling (for example 150% next to 100%) no longer stops Jolty every few steps with "the user moved the mouse". Windows was putting the pointer in the wrong spot when it crossed or came near the other monitor, and Jolty took its own move for yours. Now the pointer lands exactly where it should, and only your real mouse and keyboard stop it.

## 0.32.0

### New

- Backup that keeps itself up to date. Each connected storage has its own Update automatically switch, on by default once you connect it. Only what changed is uploaded (a small change sends about 1 KB), old versions are cleaned up, and Compact shrinks the storage. On a new PC choose I have Jolty on another PC in the welcome screen (or Settings, Backup), sign in, enter your backup password and Jolty opens where you left off: chats, settings, memory, skills, schedules. Sign-ins and keys are not included.
- The PC screen on the phone follows your connection. It steps between 60, 30, 20 and 10 frames per second and smaller pictures when the link is weak, keeps the cursor responsive, drops stale frames instead of piling them up and climbs back on its own when the link recovers. A tap on the status dot shows frames per second, delay and data rate. With ffmpeg on the PC (found automatically, or set JOLTY_FFMPEG) the screen reaches 60 frames per second; without it the screen stays near 30. Android and iPhone each get the video they can decode.
- Animations setting on the phone: On, Reduced or Off. Motion is on by default on every phone, whatever the system's reduce-motion switch says, and is timed to the phone's refresh rate (60, 90 or 120 Hz).
- The activity map is redrawn: lit fibres on a flat bus, a shaded core with the context percentage inside, glass, obsidian or pearl orbs per theme, and light packets that travel to the tool that is running. It draws nothing when idle.

### Improvements

- The phone app opens faster and works on weak connections: scripts are preloaded and precompressed, long tool output is trimmed, images are sent as smaller copies, streaming is batched, and after a drop the phone resumes from the last event instead of reloading. It reconnects at once when the network changes or the phone wakes up.
- Text is easier to read on the Glass and Frost themes, in the sidebar, in settings and on the phone. Every screen is checked for overflow, overlaps and 44 px tap targets on small and large phones, in landscape and with the keyboard open.

### Fixed

- The phone no longer gets unpaired by itself. The device list is written safely, kept in a backup copy and never replaced by a half-read file; only a revoke from the PC unpairs a phone.
- Thinking levels in the model picker no longer overlap in a narrow window.
- The home screen no longer runs into the Live panel when Jolty starts in a window.

## 0.31.0

### New

- Agents can ask you questions with choices. When a decision is open (two reasonable approaches, scope, a design choice, a costly step) and nothing in the request, the project or earlier chats settles it, the agent shows a card in the chat with numbered options, a short description for each and a field to type your own answer. Pick with the mouse or the number keys, Enter sends. "You decide" lets the agent choose and say what it picked. Works with Claude (its own question tool, now switched on), Codex, OpenCode and Gemini. Scheduled runs and the jobs of a lead session never ask: nobody is there to answer, so they decide on their own.
- A Windows notification tells you when an agent has a question while Jolty is in the background.

## 0.30.1

### Improvements

- Models on NanoGPT now have thinking levels in the model picker, like on the NanoGPT site: Off, Low, Medium, High, XHigh and Max (Auto leaves the model's own default). The level you pick goes to NanoGPT with the request. A model that does not think simply ignores it.

## 0.30.0

### New

- Limit resets and promotions of your Claude accounts, account by account. In Accounts and keys, each Claude profile has a Limit resets section: Connect claude.ai opens a sign-in window of its own (you sign in yourself, once, for that account only), and then the resets the account holds appear with what they are and when they expire ("Full reset", "Fable reset" and the launch offers). Usage shows the same in short. A reset or promotion that appears later is announced once. If the session belongs to another account than the profile, it says so instead of showing the wrong one. Disconnect forgets the session.
- Abliterated, heretic and uncensored models carry a small crossed shield in the model picker, on the picker button and in the catalog, so they are not mistaken for the usual ones.
- A small refresh button next to Restart and update looks for another version, also while one is waiting, and says what it found.

### Improvements

- Restart and update now installs exactly the version the card shows. It no longer looks for a newer one at the last second and installs that instead; the search button (or the hourly check) shows a newer version first.
- The context button at the top has a hint on hover and answers to it while a reply is running, instead of staying silent.

## 0.29.0

### New

- NanoGPT is a provider of its own. In Accounts and keys, Add profile, Compatible endpoint, pick NanoGPT: the address and a starting model are filled in, and the welcome screen offers it too when you paste a key. The balance of your NanoGPT account shows up with the other providers.
- Choose from the catalog, under the models of a compatible endpoint profile: Jolty asks the provider for its model list (over 600 on NanoGPT), you search it and tick only the models you use, and only those reach the chat's model picker. The first one you tick is the default. It works with any provider that publishes a list (DeepSeek, OpenRouter and others, with your key where they ask for one).

### Improvements

- Jolty now finds the model list of gateways that keep it under a path, like NanoGPT's `/api/v1/models`, so the notice for a new model works for them too.

## 0.28.0

### New

- The burst of light on the activity map follows the model: a smarter model has more stars and rays and a bigger light, and a higher thinking level turns it faster and makes it twinkle quicker. Change the model or the thinking level and the stars come and go smoothly.
- In the model picker, the intelligence number of the model you are using follows its thinking level as you change it (low, medium, high, max), with the levels the leaderboard measured. A level it did not measure sits between its neighbours, and hovering a level shows its number.
- A bar above the Live tabs (Changes, Plan, Terminal and the rest) sets the size of the activity map, like the bar between Live and Usage on the left: drag it down to make the map bigger, up to make it smaller, double click to fit it again.

### Improvements

- The activity map now looks and moves like its reference. The cables are made of fine glitter that flows from the light out to the tiles and twinkles grain by grain, drawn by the graphics card at 30 frames a second, not little dashes anymore. When the model starts working somewhere new, three warm strands leave the light, run to that place spread apart and close into one rope, and the place gathers out of a cloud of sparks. On a weak PC or with motion off the cables hold still with the same glitter.
- The dashed circle around the light and the green ring on it are gone: the stars thin out towards the edge on their own, and the context share stays in the label.
- No more little bumps where a cable turned into its tile: every cable runs as one piece from the light to its tile, and the side branches come out from under the bundle.

### Fixed

- The update button in the phone's title bar no longer breaks over two lines: on the phone it is a round button with the icon, and the strip by the message box has the words.
- When Jolty is installed for all users (in Program Files), the phone no longer offers a restart that then hangs on the PC waiting for Windows to approve it. It says the update has to be approved on the PC, or that Jolty can be reinstalled just for you, so updates go through silently, from the phone too.
- Live usage at the bottom left is live again. When Anthropic's usage service asks Jolty to wait (it limits how often it can be read), Jolty reads it through Claude Code instead of showing the old number for minutes, so the refresh button gives the real usage. An account with a chat at work is read every 30 seconds, and once more as soon as the chat finishes. A new number runs to its value and the bar slides, instead of jumping.

## 0.27.1

### Fixed

- The swipe that pulls out the drawer on the phone is easier to hit again: the strip at the left edge is wider (a thumb does not land on the very edge), it forgives a little drift up or down, and a clear sideways swipe over the chat opens it too. It still lets go the moment text is being selected, so the blue handles stay yours.

## 0.27.0

### New

- Update Jolty from the phone: when a new version is ready, the update button works from Jolty Remote too. Tap it, confirm, and the PC closes, installs and starts again; the phone says "Jolty is updating", reconnects by itself, and loads the new version of the page by itself.
- The activity map in the Live panel is redrawn like a control board: the model as a burst of light in a dashed circle, a bundle of four glittering cables that rise and fall and peel off to dark tiles (You, Model, Skills, Memory above; Files, Shell, Network, Browser, Subagents below). The tile where a tool is running lights up and a spark runs along its cable; a red dot counts the commands that failed. Drag the grip at its bottom right to make it any size you want (double click goes back); it remembers the size. On a weak PC or with motion off it holds still and shows the same.
- On the phone the drawer lists the latest 15 conversations with "Show more" and "Show less", so the usage meters and your account are within reach at the bottom.

### Improvements

- Jolty Remote works on its own: what is open on the phone does not follow what is open on the PC, and the other way round. What is shared is the data, live and without a refresh: the list of conversations (also when one is removed, archived or pinned on the PC), what is switched on in the message box, and for how long a task has been running (a phone that connects mid-turn shows the real time, not 0:00).
- The phone is no longer unpaired by a bad moment of the line. Only the PC saying it does not know the key (twice in a row), or that you removed the phone, ends the pairing. A slow line, a file that cannot be read for a second, or Safari clearing the page's storage no longer unpair it: the PC also sets a cookie when pairing, and the phone is recognised by it. After an update of Jolty the PC waits for its own port to be free instead of staying off.
- The drawer on the phone no longer jumps out when you select text. It is pulled out from the left edge only (a swipe on the chat belongs to the text), and it lets go the moment a selection starts, so the blue handles can be dragged freely. Rows and buttons are at least 44 pixels tall for the thumb, and the parts that are not text no longer start a selection when a finger rests on them.
- Scrolling in a chat on the phone follows the newest line again while the model works and thinks, and a finger that scrolls up to read still stops it.

### Fixed

- The Accounts page on the phone is no longer cut off at the right: a card needed a width of 440 pixels, more than the screen.

## 0.26.0

### New

- Library: a new page in the left list, next to Settings and Skills. Everything you attached or pasted in any conversation, in one place: images (tiles that load small, click for the full picture), videos, sounds, files and links, with a filter for each kind and a search. Click a row to open its conversation.
- The Live panel shows a map of what the model is doing, instead of the signal line: the model in the middle with its context level, and around it You, Model, Files, Shell, Network, Browser, Subagents, Skills and Memory. The place where a tool is running lights up and a small packet runs along its line; the number under a place is how many times the conversation went there, and a red dot counts the commands that failed. On a weak PC or with motion off it holds still and shows the same.
- The context indicator in the header is a glass sphere with liquid in it: the level is how full the context is, the surface ripples slowly, and it changes colour past 80%. It moves on the graphics chip only and holds still in low-power mode.
- Right-click a conversation, "Reference in conversation": the open chat gets a note that points the model to that conversation (as a file it reads only if it needs it), so it costs a line, not the whole text.
- Jolty Remote on the phone is the same app as on the PC: the conversation or page you open on one opens on the other, and a theme change shows up on both at once. On the home screen it is called Jolty Remote.
- On the phone: swipe from the left edge to pull the drawer out (it follows your finger and goes where you were heading), swipe to the left to push it back. More motion: the drawer fills in item by item, the last messages come in one after another, pages rise with a small spring and the message box lights up when you touch it.

### Improvements

- The phone works on a poor connection. Pages and messages travel compressed, the page opens at once from the phone's own copy (and from the last picture of your conversations) while the line is being made, a dead connection is noticed and remade the moment you come back to the app, reads that were cut off are asked again, and a small note says when the PC cannot be reached.
- The keyboard on the phone: the message box sits on it, the newest message stays in view and the page no longer jumps. The page no longer scrolls sideways; only code blocks and tables do.
- The Gemini models in the model list show their name (3.6 Flash, 4 Argon) instead of what each one is for; the rest is in the note that appears on hover, which now follows the theme of the app.

### Fixed

- Switching a chat to another model or account when compacting fails no longer hangs for minutes and leaves several new chats behind: the switch goes on in a new chat with a short summary, and a second click while it works is ignored.

## 0.25.1

### Fixed

- When a model gets an update (Fable 5.1 becomes 5.2, and the same for every other model, as soon as your account has it), its row in the model list now speaks of the new version: the description no longer says the old name. The intelligence number of a model that has not been measured yet is shown as an estimate (with a ~ and a dashed border, explained in the tooltip) instead of passing as its own; it becomes a real number when the benchmark has the new version.

## 0.25.0

### New

- The PC screen on the phone is now real video with sound. It is encoded on the PC's graphics chip (H.264) and played on the phone, so films and moving pages play smoothly (about 25 to 30 pictures a second, up from 5 to 10), with the PC's sound next to it and a Sound button to mute it. The quality follows the connection: it drops by itself when the link is slow and grows back when it is good. A phone that cannot play it gets the pictures as before.
- The bars of the PC screen fold away with a button, so the screen takes the whole phone, and a small button brings them back. The phone stays awake while you watch.

### Fixed

- The drawer on the phone scrolls as a whole, not only the list of conversations.

## 0.24.0

### New

- Start the PC from your phone while it is off, free and without any server in the cloud. The phone keeps Jolty's page, so it opens even when the PC does not answer, and shows "The PC is not answering" with a Start the PC button. The button asks a small wake agent (`tools/wake-agent.py`, Python 3, nothing else to install) that runs on any device that stays on in your home network (a Raspberry Pi, a NAS, a spare Linux box) and sends the Wake-on-LAN packet. The phone reaches the agent privately through Tailscale. Settings, Phone, "Start the PC from the phone" writes the commands for you with the right values and tests the agent. Turn on Wake on LAN in the BIOS and turn off Fast Startup in Windows first.

## 0.23.0

### New

- Models the account has but your Claude Code does not know yet show up: the list now also reads the models of your own account, so a new Fable, Opus or Sonnet appears (and is announced as new) without waiting for a Jolty update. Chats started on the old name keep their row.
- A model the plan includes for a share of the weekly limit (for example Fable, up to 50%) gets its own meter in Usage and Accounts, and an INCLUDED tag in the model picker with the share, what is used and when it resets. Nothing is tied to one model or offer: whatever the account lists is shown, an account with none sees nothing.
- A notification when a new bucket or promotion shows up on a Claude account. Limits and models are checked every hour in the background.
- A button for connectors in the message box: switch any of your MCP servers off or on for one chat (Claude), with a count and a "turn all" row.
- Comments on diff lines in the Changes tab: a plus on hover, a note under the line, and one message that quotes every commented line.
- A GitHub button where the folder is a repository (needs `gh`): the pull request of the branch with its checks, "Merge when ready" (auto-merge with squash), and the open issues, which go into the message box.

### Improvements

- A window page that crashes or hangs reloads itself (at most three times a minute) instead of staying a black window.

## 0.22.0

### New

- The PC's screen on your phone, like TeamViewer. Settings, Phone, "Allow the PC screen on the phone" (off until you turn it on at the PC), then PC screen in the phone's menu. One finger moves the pointer like a touchpad (or points straight at the spot), a tap clicks, two fingers scroll or pinch to zoom, two fingers tapped together right-click, press and hold drags. A keyboard button, a keys sheet (Ctrl, Alt, Shift, Win, arrows, F keys, Ctrl+C, Alt+Tab and more) and a button for the right mouse click. Several monitors: pick the one you want. The pictures get smaller by themselves when the connection is slow. On the PC a bar says a phone is looking, with Stop, and Ctrl+Alt+Esc ends it.
- Every page of Jolty works on the phone now (Settings, Accounts, Skills, Scheduled and the rest), and the mode "No permissions" is offered there too, with the same question on the PC and on the phone.
- Settings, Phone is redone: the connection steps light up, the QR code sits in a frame with a scan line and a countdown, a phone that joins is welcomed, and paired phones show when they are connected now.

### Improvements

- Coming back to the app on the phone no longer reloads the page: the lists and the open conversation catch up and what you were typing stays.
- The phone app can be turned sideways.

## 0.21.2

### Improvements

- On the phone, the send button is bigger and answers at once: it sinks under the finger, lights up and sends a ring out. New messages, notes and menus arrive with a short rise instead of appearing, and scrolling keeps its momentum.
- A scheduled shutdown (or restart, sleep, lock) armed on the PC or the phone shows as a bar on the phone, with Cancel.
- Notes on the phone appear under the header instead of over the buttons of the message box.

## 0.21.1

### Improvements

- On the phone: Computer, Continue in another model or account, the browser settings (what it asks for, how it attaches to a tab), PC power (shut down, restart, sleep, lock) and the side chat, review and better-prompt helpers now work, and the choices you make are remembered like on the PC.
- A new chat from the phone picks its project from the ones Jolty knows, in a bottom sheet.
- The phone shows what is running and what waits for your yes as soon as it connects, not only after you open the conversation, and plays the soft Jolty sounds when a turn ends, fails or needs an answer.
- The pairing screen matches the app: the Jolty by Joltarise bar, the big headline, clear messages.
- Copying on the phone puts the text on the phone, and links open on the phone.
- Touch feedback and smoother motion on the phone, and the keyboard no longer pushes the page up under the message box.

### Fixed

- The menus above the message box (model, mode, tools, thinking level) fit a phone screen.

## 0.21.0

### New

- Use Jolty from your phone. Settings, Phone, turn it on, scan the QR code with the phone's camera, and the phone opens the same conversations and works on this PC with all its tools (Blender, Premiere, your files). The connection is private, through Tailscale, with no open ports; every phone has its own key that you can remove, and modes without questions can only be turned on at the PC. On an iPhone, add the page to the Home Screen to use it like an app. Jolty has to stay open on the PC.
- The page is laid out for a small screen: the sidebar is a drawer, the message box stays above the keyboard and only the pages that work from a phone are offered.

## 0.20.2

### Improvements

- The bundled CLIs (Claude Code and Codex) are up to date.
- When a chat looks up an earlier conversation, each result now says what was asked first and how the last answer began, and the end of a long conversation can be read directly. Models also search earlier chats on their own when a project continues without context.

## 0.20.1

### Improvements

- The model suggestion bar above the message box is now off by default. Turn it on in Settings, Models, "Sugerează modelul potrivit".

## 0.20.0

### New

- Your own MCP servers (the ones in `~/.claude.json`) now run once for all chats instead of once per chat. They start on first use and stop after ten idle minutes. Claude, Codex and OpenCode chats get the same ones under the same tool names. Six open chats used to keep about 4 GB of duplicated servers.
- Bug reports go straight from the app: write, press Send, done. No email app opens. If sending fails, the old Open email button is still there.
- In the Glass and Frost themes a conversation comes in with the same soft rise as the Settings pages.

### Improvements

- A chat left idle for 20 minutes lets go of its Claude Code process and gets it back, on the same conversation, with the next message. A chat with a turn running, a background command, a pending approval or a timer the model set is left alone.
- A message sent while the model is working is handled after the current step, in the order that serves the work best.
- The mascot no longer reads every button of a long chat, which took about a quarter of the main thread when switching conversations.

### Fixed

- The account at the bottom left shows your Google picture instead of a letter, also for accounts connected before pictures were kept.

## 0.19.1

### Fixed

- Gemini: a long message arrived cut off, so the answer was about something else. Every line now reaches the box, and the answer is read to the end.
- Gemini: a chat stayed under Live after the answer was finished. A finished answer now ends the turn.
- The Glass theme showed the grey Windows scrollbar with arrow buttons in the live thought. Every theme now draws its own scrollbar, so new themes follow the same colours.

## 0.19.0

### New

- The big image preview zooms and pans: scroll to zoom toward the pointer, drag to move a zoomed image, double click to jump to 3x and back, + and - from the keyboard, 0 to reset.
- Right-click works on the big image too (copy, save, open). The menu used to open underneath it.

### Fixed

- The big image preview no longer draws a square frame around the image, so a screenshot with rounded corners no longer shows a rectangle around its corners.
- The Terminal tab of the Live panel broke words in the middle ("subprocess" became "subproc" and "ess"). A word now moves to the next line whole; only a path wider than the panel is split.
- In the Live panel, text that scrolled past the top and bottom was cut with a straight edge under the tabs and over the rounded corner. It now fades out softly.
- A long command under "Running" filled the whole Live panel. It now shows three lines, with the full text in the tooltip and in the Terminal tab.

## 0.18.0

### New

- Undo for Codex, OpenCode and Hermes chats. Before each message Jolty saves the project folder in a private copy kept in its own data folder (nothing is added to your project), and the undo button under your message puts the files back to how they were, including files the model created or deleted. Claude chats keep using Claude Code's own copies. Big media files, archives and folders such as node_modules are not copied.

### Fixed

- In a narrow chat box next to the Live panel, the model, effort and Browser buttons were drawn on top of each other. They now move to a second row.

## 0.17.4

### Fixed

- Inline code such as `<project>` is shown as written. It used to come out as an empty box because the angle brackets were read as a tag.
- In Glass and Frost only what Jolty strikes, walks on or lands on rings like glass. The laptop keys while he types, a wave, a cheer, being picked up and the teleport keep their own sounds again.
- A message sent while a lead chat waits for the sessions it started (`wait_for_sessions`) is read at once instead of after up to 100 seconds. The wait ends, the sessions keep working.

### Improvements

- The line under a message sent while the model works now says it was sent and is read at the next step, instead of "Pending".

## 0.17.3

### Fixed

- The empty "New session - <date>" conversations under the second project now disappear when Jolty starts. In 0.17.2 they were only cleared when you pressed refresh or imported, so they stayed in the list.

## 0.17.2

### Fixed

- Conversations named "New session - <date>" no longer pile up in the sidebar under a second project. They were empty OpenCode sessions that Jolty opens in your home folder to read the model list, and the import listed each one as a chat. The import now skips them and clears the ones already listed, unless you wrote something in them.

### Improvements

- In Glass and Frost the last message keeps more room above the box (28 px instead of 8), so the chat no longer sits right against it.

## 0.17.1

### Improvements

- The start page of a new conversation continues your work: it lists the newest conversations in this folder (a click opens one) instead of a fixed menu of things to ask. In a folder with none it still offers four starters.
- The Live panel no longer shows a row of zeros ("0 read, 0 changed, 0 commands, 0:00") while nothing is happening. The counters appear when the model starts working.

## 0.17.0

### New

- In Glass and Frost the mascot's touches ring like glass: his steps tick, a landing or a knock against a pane rings low and long, a pointed finger chimes. The sounds are made on the spot from partials that die away at different speeds, like a struck plate. Volt keeps the old sounds, and the voice-like ones (an "oof", a giggle) are unchanged.

### Improvements

- Drop-down lists are drawn by Jolty, in the same glass pane as the menus, instead of the system's: in Glass the system list was white on white and in every theme it highlighted in blue. They open under (or over) the field, take the arrow keys, Enter and Escape, and group their options.
- In Glass and Frost a menu grows out of the corner of the button that opened it, with a small overshoot, like a drop that swells, and goes back into it when it closes. The open button is lit with the same rim, so the two read as one piece. Low-power mode keeps a plain fade.

## 0.16.9

### Improvements

- Checkboxes, radio buttons, the slider and the arrow of drop-down lists now follow the theme (accent colour, corners, lit rim in Glass and Frost) instead of the blue and grey of the system, on every Settings page and everywhere else.

### Fixed

- Glass and Frost stuttered on a 144 Hz screen when the Live panel or the sidebar opened or closed, and the first switch to Settings paused for half a second. The big soft shadow of the two panels was redrawn on every frame of the resize. The shadow is smaller and each panel has a layer of its own: opening the Live panel no longer drops a frame in the same test (22 slow frames before, none now).
- In Frost an empty checkbox disappeared into the pale page. It keeps a visible edge.

## 0.16.8

### Improvements

- The browser window Jolty opens for a chat now opens maximised, but still behind what you are doing, instead of small.
- Jolty closes the browser tabs it opened when it no longer needs them: when the chat is closed, when you turn Browser off, and 90 seconds after an answer ends unless the chat uses the browser again. Tabs of yours that Jolty took over on request stay open. The window closes with its last tab. Turn it off with `browserAutoClose: false` in the settings file.

## 0.16.7

### Improvements

- A new conversation opens on what you chose last: the model and thinking level of the profile, the permission mode, and the Browser and Computer switches. They are saved the moment you change them (in a new chat or in an open one), so ending the task, closing Jolty or starting it again the next day does not bring the defaults back. The kill key for computer use also turns the switch off for new chats.

### Fixed

- The mascot shrank in a crowded window even when his size was set to Normal in Settings. He now keeps the size you chose and steps to the edge of the window when there is no room.

## 0.16.6

### Improvements

- Inline code in a reply is easier to copy. A click on any boxed span now selects all of it, and more of them are copy chips (a click copies): commands with a flag whatever the program is called (`vercel deploy --prod`) and bare addresses such as `my-app.vercel.app`.

## 0.16.5

### Improvements

- Glass and Frost are thicker. The sidebar and the Live panel are now rounded slabs that float over the background, with a gap between them, a real shadow underneath and a clear interior. The starter cards, the counters and the search box get the same lit rim.
- In a chat, the header and the message box float over the conversation: the messages scroll under them and are blurred and bent at their edge, like a pane of glass over moving content. On a PC with a chip built into the processor they keep the glass look but skip the blur and the bending, and in low-power mode they are solid.
- Menus and pickers are denser, so the page behind them no longer reads through the text.

### Fixed

- The quote above the message box poked out of the round corner when the box was short. It now follows the corner.
- When the mascot shrinks to fit a small gap, his sparks now leave from his bolt at the smaller size instead of from where it would be at full size.

## 0.16.4

### Fixed

- The mascot's sparks drew over his face in Glass, in the lavender of the theme. They now take the yellow of his bolt, and the crackle of a running command bursts only over the top half, out of his bolt, never down across his face.

### Improvements

- The "Saved to memory" line after a reply now comes from the disk: Jolty compares the memory notes and skills before and after the turn, so it names what was really written and says nothing when the model only claimed to have saved.

## 0.16.3

### Fixed

- Launch with a long conversation list was very slow (10 to 20 seconds on a list of 1,700 chats). The mascot read every button of the list, forcing the browser to lay out rows it had skipped. The list is now one obstacle to him, shows the newest 30 conversations of each project first ("Show N more" for the rest), the mascot starts after the lists are in, and the skills badge waits a few seconds. On a copy of a real list the window is usable in about 1.5 seconds.
- Switching pages in Glass and Frost stalled the frame for 120 to 190 ms. They now swap at once and the page eases in by itself (under 60 ms).
- The mascot's bolts and dust were cut down to specks by the round corners of Glass and Frost. They keep their shapes, and the burst leaves from the tip of his bolt, not from his face.
- The quote above the message box follows the round corner in Glass and Frost instead of a straight line poking out.

## 0.16.2

### Fixed

- The thought block in Glass and Frost is a pane of its own: no curved line down its side, and the first letter of its title and of messages is no longer cut by a round corner.
- The arrow under a message the model has not answered yet did nothing useful. It is now "Stop and put the message back in the box".
- The see-through window did nothing on PCs where Windows has Transparency effects turned off. Jolty now checks that switch: the slider is disabled with a note, and a button opens the Windows colour settings.

### Improvements

- Economy mode switches on by itself for more weak PCs: no graphics hardware or software drawing, or a chip built into the processor on a 4K screen. Glass and Frost then draw flat, with a solid page and no shadows.
- The models now save what you teach or correct right away, not only at every tenth message. They pick a fitting skill on their own, can look one up with a new find_skills tool (nothing is installed without your yes) and link notes with [[name]] when the memory folder is an Obsidian vault.

## 0.16.1

### Fixed

- Glass and Frost made the whole window lag. The sky behind no longer moves, the pointer light is gone, and only menus, pickers and toasts blur and bend what is behind them; panels, buttons, message bubbles and code blocks no longer do, so scrolling a long chat is as light as in Volt.

### Improvements

- The account at the bottom of the sidebar shows your Google profile picture when a backup account is connected, as Settings already did.
- Frost: bold text, code and diffs use darker inks so they read on the pale page.

## 0.16.0

### New

- Themes: Settings > General has a Theme picker, applied at once and kept across restarts. Volt is the look Jolty always had.
- Glass is a new dark theme: clear panes that bend the light at their edges, lit rims, a sheen that follows the pointer and a slowly moving aurora behind everything. Buttons are pills, panels have large rounded corners.
- Frost is a new light theme in the same glass: milky panes over a soft sky, pastel tints, iridescent edges and a coral accent.
- See-through window (Glass and Frost): a slider lets the desktop and the apps behind Jolty show through, blurred. Windows 11 22H2 or newer.
- Economy mode and Reduce motion turn the blur, the bend and the movement off. The Joltarise lettering got a thin dark edge so it reads on every theme.

## 0.15.2

### Improvements

- With Claude Code, a message you send while the answer is still running goes straight into it, like a steer: the model reads it right away and adjusts, with a quiet "Pending" line under it until it answers.
- With Codex, Gemini and Hermes, which cannot take a message in the middle of an answer, it waits in the conversation in a dashed bubble instead of in a list above the box. Send it right away, take it back to edit (its text and files return to the box) or remove it. It goes out by itself when the answer ends.

## 0.15.1

### Fixed

- The 0.15.0 update could leave Jolty not starting, with "Cannot find module 'fs-extra'". The installer now includes every library the app needs at runtime.

## 0.15.0

### New

- First setup is automatic: after you pick an account or key, Jolty checks Git, the Visual C++ runtime and the browser extension, installs what is missing, and imports the sessions it finds. You can skip it while it runs. Windows may still ask for permission to install.
- Local models (Ollama) are hidden until Ollama is installed or you turn them on in Settings.

### Fixed

- A chat stays marked as running while a command it started keeps going in the background, instead of showing as idle as soon as the answer is done.
- Import sessions missed older conversations: Claude history was cut to the newest 300 (many of them Jolty helper chats) and Codex only read its first page. Both are read in full now.
- Less lag with a long conversation list: the sidebar only draws the rows on screen, grouping is faster and the usage meter no longer redraws on every change.
- A message typed before choosing the project folder is no longer lost: it comes back, attachments included, after the folder prompt or if the chat fails to start.
- Installing a missing tool from System check no longer ends in a crash when `cmd.exe` cannot start, and the Visual C++ check no longer reports a false miss.

### Improvements

- Exporting a pack applies smarter rules about what is safe to include.

## 0.14.0

### New

- Find in a conversation: Ctrl+F opens a search bar over the messages, with the number of hits and next and previous. Ctrl+/ opens a sheet with every keyboard shortcut, also reachable from Settings.
- Pin, archive and reopen: pin a conversation to keep it on top, archive the ones you are done with (or all finished ones at once), and bring back a closed conversation with Ctrl+Shift+T or from the sidebar menu.
- Jolty can keep running in the tray when you close the window, and a global shortcut opens a small quick entry box to start a chat from anywhere. Both are set in Settings, under "Background and quick entry".
- Merge assistant for session branches: a session that works in its own worktree gets a panel to check the merge, merge or rebase it, open a pull request and remove the branch, with a warning before anything is lost.
- Side chat: a quick read-only question beside a long conversation, primed with a short brief of it. It leaves nothing in the main chat; Promote saves it as a normal conversation.
- Gemini chats have the permission picker: approve each tool, or let Gemini use the browser, the PC and Jolty's tools without asking.

### Fixed

- OpenCode no longer needs a manual reinstall: before an OpenCode chat starts, Jolty replaces an older copy (version 1, which lost the free models) with version 2 on its own.
- The parallel button now works with every engine, Gemini and Hermes included, not only Claude, Codex and OpenCode.

## 0.13.2

### Improvements

- OpenCode has a row of its own in the usage meter, next to Gemini: the tokens of the last 24 hours and 7 days, as OpenCode reports them for each turn. OpenCode does not publish how much of the free daily allowance is left, so the row shows what was used, not what remains.

## 0.13.1

### Fixed

- OpenCode stopped answering because OpenCode 1 no longer has the free models at all. Jolty now installs OpenCode 2 (with a fallback build for older CPUs) and prefers it over an older copy on the PC; System check finds a 1.x install and offers the update. The free models come with a daily quota set by OpenCode.
- OpenCode conversations now have Jolty's own tools (conversation search, schedules, `ask_model`), so parallel sessions work with OpenCode the same as with Claude and Codex: the button appears for it and the model is told to start and wait for the sessions.

## 0.13.0

### New

- Obsidian can run quietly in the background while Jolty is open: set `obsidianVault` in settings.json to your vault folder. Jolty starts Obsidian hidden (no window, no taskbar button), Ctrl+Alt+O shows or hides it, and it closes when Jolty closes. Nothing is synced. Your vault is also zipped to a folder at start and at quit, one file per day with the last 14 kept (`obsidianBackupDir` in settings.json picks the folder; the default is `.claude/backups/obsidian` in your user folder).

## 0.12.0

### New

- The pages in the left sidebar (Import sessions, Accounts and keys, Settings and the rest) and the project groups in the conversation list can be put in the order you like: drag one, or focus it and press Alt with the up or down arrow. Jolty remembers the order.
- Automatic updates can be turned off in Settings (About). On, Jolty does what it did before: it downloads new versions in the background and installs them when you close the app. Off, it only tells you a version is out, and you press Update in the title bar or in Settings.
- Pressing Update or Restart now asks first, and says if something is still running, before Jolty closes and starts again.

### Improvements

- When "Improve message" has something to tell you (a question it needs answered, or an error), it now shows right above the message box instead of a pop-up on the right. It stays until you close it or send a message, and a newer one replaces it, so two notices never pile up.
- Updated the bundled Claude Code and Codex engines.
- Settings tells you when Windows has notifications turned off for everyone or for Jolty, which is why nothing shows outside the window when a task finishes or needs you, and opens the Windows setting for it.
- If Jolty is installed for all users, Settings explains that Windows then asks for permission at every update, and how to make updates silent (reinstall choosing "Instalează doar pentru mine").

### Fixed

- The scrollbar of the conversation list and of the Live list could not be grabbed, because the handle that resizes the sidebar sat on top of it. The scrollbars now sit just inside it.
- Importing sessions no longer lists Jolty's own background requests (conversation titles, message rewrites, picture descriptions) as conversations, so they stop showing up as an extra project.

## 0.11.0

### New

- Any model can ask another one: two new tools, `list_models` (every connected profile with its models, intelligence and speed) and `ask_model` (one question, one answer, optional files), so a chat can get a second opinion from the profile you choose. Gemini answers one-shot questions too, with images, PDFs, audio and video.
- Jolty now learns from your Gemini chats: after every 10 messages a background review saves the facts you stated to your memory folder and tells you in the chat what it saved. It never blocks the conversation and does nothing in temporary chats or when the learning loop is off.
- Gemini always has a row in the usage meter in the sidebar, with the messages and estimated tokens of the last 24 hours and 7 days.

### Improvements

- Smoother streaming: the app no longer re-renders everything on each piece of text, finished code blocks are parsed once, and nothing reads the settings file for every chunk while Jolty is in the background.
- The live browser view pauses while Jolty is hidden, so a minimized window stops receiving screenshots.
- Typing a long message into Gemini keeps all its lines and confirms the text is really in the box before sending.

## 0.10.2

### Improvements

- Intelligence and speed now show next to far more models in the picker, and the list keeps itself up to date: it is rebuilt every day from the Artificial Analysis leaderboard and the app picks it up without an update. New models, Gemini and the models of your own endpoints and Ollama included, get their numbers the day they are listed.
- Model names match however they are written ("gpt-6.1-sol", "GPT 6.1 Sol", "gpt-6-1-sol"), so fewer models are left without a score.

## 0.10.1

### Improvements

- Gemini models now show their intelligence and speed in the model list, like the other models.
- Gemini can be added from Accounts and keys with one button ("Add Gemini"), and its sign-in button shows there too.
- Backup accounts show your profile picture (Google, Dropbox, GitHub), and the Google Drive card is lined up properly.

## 0.10.0

### New

- Gemini with your own subscription, no key and no Antigravity: Jolty uses your signed-in gemini.google.com in its browser window. Add it in the first-run screen or in Accounts. You pick the model and the thinking level from the list Gemini itself shows for your plan, answers stream in as they are written, and images, PDFs, audio and video go up with your message. It is a conversation model: it has no tools and does not touch your project files.
- First-run setup is simpler and tells you what it found. After you connect, a "Models found" step lists every model with its intelligence and speed, says plainly when it has no data about one, and turns on automatic model choice for the sessions Jolty starts when there is a real choice.
- "Yes, do it for me" at the end of first-run setup, for Claude and OpenCode accounts: an assistant checks the programs Jolty needs, installs what is missing and explains each step. It works without asking permission at every step, and the screen says so before you start.
- Report a problem: a bug icon next to the account at the bottom left opens a short form that writes the email to contact@joltarise.com in your own mail app, with the Jolty version, Windows and language added. Nothing else is sent. A few reports per hour at most, and no link lists.
- Google Drive backup needs no setup any more: sign in with your Google account. Jolty only sees a hidden folder of its own in your Drive. The backup now also carries how long you have used Jolty, and a restore on a new PC brings it back.
- A discreet "Support Jolty" card in Settings, About, and a link in What's new, for Ko-fi.

### Improvements

- Free OpenCode models are used only for small jobs, and only when none of your own models fits.
- When a session Jolty started ends with an error, the chat that started it is told what went wrong and can start the job again on a stronger model.
- A privacy policy for the app is now on joltarise.com/jolty/privacy.

## 0.9.0

### New

- Back up your whole Jolty setup to a storage you own: Google Drive, OneDrive, Dropbox, Box, a private GitHub repository, WebDAV (Nextcloud, ownCloud, Synology), S3-compatible storage (AWS, Cloudflare R2, Backblaze B2) or any folder (iCloud Drive, a USB drive). Open Settings, then Account. The backup holds skills, commands, instructions, settings, accounts without keys, scheduled tasks and MCP servers. It is encrypted with a password you choose before it leaves your PC, each account keeps its own backup, and restoring goes through the same review screen as an import, with a copy of everything it replaces.
- The connected account shows under live usage, like the account in the Claude and Codex apps.
- Settings, Account also shows how long you have used Jolty: time spent prompting with AI and time spent in the app, as years, months and days with the total hours beside it, plus messages, conversations, tokens and active days.
- While a conversation is being compacted, a pill with a spinner appears above the message box and a spinner on its row in the list, then the result for a few seconds. Works with Claude, Codex and OpenCode.
- Computer use now sees every monitor. The model can list the screens, take a screenshot of the one it needs, and each window says which screen it is on.

### Improvements

- Temporary chats stay in the conversation list, marked with a dashed bubble, and you can delete them by hand like any other. Nothing of them is saved or remembered, and they are wiped when Jolty closes.
- A too-big skill alert can be hidden. It leaves the badge in the sidebar and waits in a small "Hidden alerts" list on the Skills page.
- OpenCode and Hermes agents show in live usage as soon as one of their chats works.

### Fixed

- The text typed in the message box was lost when you switched conversation, started a new one or restarted Jolty. It is now kept for each conversation.

## 0.8.3

### Fixed

- A long headline in the What's new window could run out of the top of the window, with its first line cut off. The headline is now smaller and limited to three lines.

## 0.8.2

### Fixed

- The Live panel could not be resized when its saved width was larger than the window allows: the panel showed the smaller capped width, and the first part of every drag did nothing. A drag now starts from the width on screen.

### Improvements

- Dragging the sidebar edge, the line above live usage or the Live panel edge is smoother in long chats. The browser no longer restyles the whole page on every mouse move, and a drag no longer restyles every element when it starts and ends.

## 0.8.1

### Fixed

- Animations were off even with Reduce motion unticked, whenever Windows had its own "Animation effects" switch off. Jolty followed the Windows switch on top of its own setting. Now only the Reduce motion setting in Jolty decides.
- A chat could get a title like "You've hit your session limit, resets 11:10pm" when the model that names chats had run out of usage. Chats are now named by the next model that works, and a model that just ran out of usage is skipped for a while.

### Improvements

- "Improve message" and chat naming pick their model by speed from everything your Jolty has: Claude and Codex subscriptions, API keys and OpenCode models, leaving out accounts that are at their limit or have just failed. The second model starts in parallel when the first is slow or fails, and the first good answer wins.

## 0.8.0

### New

- Low-power mode for weak PCs, in Settings, General: Automatic (the default, on for PCs with 4 cores or fewer, or 4 GB of memory or less), Always on, Always off. It gives a flat look with no decorative animations and a lighter mascot. On a normal PC nothing changes.
- Copy anything from the chat in one click. Code blocks have a header with the language, a Copy button, a wrap toggle and a fold for long ones (shell commands copy without the `$ `). Paths, commands, URLs, versions and similar values in inline code are click-to-copy chips, and a right-click offers Copy as path, Open and Show in Explorer for real paths. Each message has a hover bar (copy as text or Markdown, quote, copy the last code block). Tool rows can copy the command, path, output, error, diff and new file content, and tables copy as Markdown, TSV (for Excel and Sheets) or CSV. Ctrl+Shift+C copies the last reply, Ctrl+Alt+C the last code block. Models are also told to put every copyable value in its own code block.
- The mascot is bigger and livelier. Settings has a size choice (small, normal, big, big by default). He scratches his head while thinking, waves when a permission is waiting, facepalms on an error, dances when a task is done, dodges a chasing cursor, giggles when poked repeatedly, shadow-boxes, pushes an invisible wall and pants after a long run. He steps out of the way when you type, open a menu or select text, and never takes clicks meant for the interface.

### Improvements

- Every state change now moves: menus, pickers, dialogs, toasts, the sidebar, the Live panel, page changes, opening a chat, new messages and permission cards fade or slide in and out in short eased steps. They can be interrupted, follow Reduce motion, and are shorter in low-power mode.
- Long chats open much faster: only the latest messages are drawn and older ones load as you scroll up, without a jump. Saving a long chat no longer blocks the app, and start-up does less before the window shows.

## 0.7.28

### Fixed

- In a conversation, the state of each tool line (running, error, done) was always written in Romanian ("acum", "eroare", "gata"). It follows the interface language now.


## 0.7.27

### Improvements

- PC control now warns you before it takes the real mouse and keyboard. The first time in each turn, a note appears on screen ("Jolty takes over the mouse and keyboard in 3 seconds") and Jolty waits 3 seconds, so you can lift your hand. After that it works as before: it still waits while you are moving the mouse and stops if you take over.
- Models are told to prefer the browser: with the Jolty browser available, anything inside a web page goes through it, and the PC is used only for what a page cannot do (desktop programs, file dialogs, other windows). Before the first thing it does on the PC in a task, the model says in one line what it is about to do.


## 0.7.26

### Improvements

- "Improve message" no longer leans toward websites or code projects. It does not read the folder name any more, and it takes the field (an app, a company task, a text, a script) from your message and from the context it is given: your last three messages in the chat and the titles of the latest chats in the same folder. If it still cannot tell what you mean, it asks one short question in a note, and you add the answer to the message and press again.
- It uses the cheapest model your Jolty has instead of the one picked in the chat box: a free OpenCode model if you picked one, then the small model of a Claude subscription (Haiku), Codex's mini model, an API profile's first model, and OpenCode's default. If one fails it tries the next. A one-word message keeps your interface language.

### Fixed

- The chat scrolled back down by itself when you started scrolling up from the bottom. Moving up by even a few pixels while the page was still growing (a streaming reply, an image, a long message settling) was treated as still being at the bottom, so the next change pulled you back like a rubber band. Going up now lets go of the bottom at once, and it only follows again when you reach the very end. A test covers it.


## 0.7.25

### New

- A checkbox in Settings, Models and sessions, "Suggest the right model", turns off the strip above the box that says a model is too weak for your task or proposes another effort. Unchecked, it never shows.

### Fixed

- The strip said "foarte complex" in the middle of an English sentence. The task levels are translated now (Medium, Complex, Very complex).


## 0.7.24

### Fixed

- Settings and other pages with tabs: when the window was narrow or the language had long names (German, French), the last tabs ran off the screen and the text was cut with no way to see it. The tabs now wrap onto a second line, so every one stays readable.
- More texts follow the language you picked: the effort levels in the advice strip (Medium, Complex, Very complex) and the reasons next to them, the "Remove" label of an attached file, the "another profile" notice, the sign-in process error, and the verbs of tool lines in chat (Read, Edit, Search...) when they are cut down to the file or command.


## 0.7.23

### Improvements

- Any account can be deleted now, the main Claude and Codex ones included, and you never have to keep one. Deleting an account no longer deletes its conversations: they stay in the list, you can read them, and "Continue in" moves them to another account. Temporary chats still disappear with it. Jolty only removes what it made itself; your own `~/.claude` and `~/.codex` stay as they are.

### Fixed

- The arrow next to the Browser button overlapped its border. There is a small gap between them now.

## 0.7.22

### Fixed

- Firefox: "Install" opened the signed extension as a file, and Firefox showed an empty page instead of the "Add Jolty?" question. Jolty now serves the extension on its local address and opens that, so Firefox asks, you press Add once and it stays installed. Checked in a real Firefox: the prompt appears, the extension pairs with Jolty, and after a restart it reconnects on its own.

## 0.7.21

### New

- A first start now opens a welcome screen instead of creating Claude and Codex profiles. You pick how to begin: OpenCode's free models with no key (one click, Jolty installs OpenCode and sends a test message), your own DeepSeek or OpenRouter key (tested before it is saved), or a Claude or ChatGPT subscription. After your first chat, one quiet line offers to add a key of your own, once. Existing users keep their profiles.
- Firefox: the Jolty extension now comes signed by Mozilla. "Install" opens it in Firefox, you press Add once and it stays installed after Firefox closes (before, it was a temporary add-on that disappeared). The old temporary route stays as a fallback.

### Fixed

- "No questions" now really asks nothing: a Claude chat that was already running kept asking about secret files, Codex asked for every Jolty tool, OpenCode asked before reading `.env`, and PC control still asked for system apps and terminals. Banks, password managers and security windows are still refused.
- Models answer in the language you write in again, also after tools run (Claude, Codex and OpenCode).
- A new chat no longer gets the title "Not logged in" when the helper that names chats is not signed in; it keeps the first words of your message instead.
- The DeepSeek preset uses the model name DeepSeek's docs now require.

## 0.7.20

### Fixed

- A key could stay stuck after PC control was stopped halfway. If the Windows key was down when you pressed Stop, or the plan ended early because you took over the mouse or another window came to the front, every key you pressed next acted as Win plus that key: all windows minimized and came back (Win+D, Win+M). Jolty now lets go of every key and mouse button it pressed whenever a plan ends, finished or not. A test presses a key, stops the plan and checks that Windows no longer sees it held.
- "Improve message" on OpenCode's free models failed with "The model did not give a usable version". The model you pick is now the one that rewrites your message (before, a Claude model quietly did it instead). The rewrite does not carry your Claude rules or memory into the prompt and leaves no chat behind in OpenCode.
- OpenCode kept asking for permission in "No questions" mode when a command touched a folder outside the project (for example its own auth file). That mode now also allows those folders.

## 0.7.19

### New

- OpenCode installs with one click. In System check, "Install OpenCode" downloads OpenCode's own release, puts it where OpenCode's installer would, checks that it starts and adds the OpenCode account. No Node.js, npm or terminal needed. If it is already installed, nothing changes.
- System check now also checks PC control: it tells you at once if the Windows compiler it builds its helper with is missing, instead of failing on first use.

### Changed

- The "OpenCode is not installed" message points to System check instead of an npm command.

## 0.7.18

### New

- Opera is now a supported browser for the Jolty extension. Jolty finds it, offers it in Settings and opens its extensions page when you install the extension. Chrome, Edge, Brave, Vivaldi and Firefox work as before.

## 0.7.17

### Changed

- "Improve message" now uses the model you picked in the chat box, not a small helper model, and turns what you typed into a proper prompt: the goal stated plainly, the steps in order, what "done" means and what must not break, without inventing anything you did not say. A short message no longer comes back as something that reads like a chat title.

### Fixed

- Skills that carry your own changes on top of their source no longer show as out of date when the source has nothing newer.
- The active tab in Settings and on the Skills page scrolls into view instead of staying cut off at the edge.
- Cards on the Skills page fit their column instead of spilling past it.

## 0.7.16

### New

- An "Improve message" button in the chat box. It rewrites what you typed to be clearer, in the same language, and puts the result in the box instead of the old text. Nothing is sent: you read it, edit it and send as usual, and Ctrl+Z brings your original back.
- On the PC, Jolty now shows what it is doing. The pill at the top says the action ("Click in notepad", "Typing in notepad: ..."), the window it works in gets an outline, the pointer presses when it clicks, and a click leaves a double ripple.
- A Skills page. All your skills in one table (Claude, Codex and shared folders) with search, filters and sortable columns. "Check for updates" compares skills that come from Git with their source and updates them in one click; the old folder is kept as a backup, and a skill you edited asks first. You can tell Jolty where a skill came from. A badge on the sidebar counts what needs a look.
- An Attention tab on the Skills page: skills that are broken (missing SKILL.md, shortcut to nowhere, unreadable header), out of date or changed here, grouped by reason, each with what to do.
- Export and Import. Pick skills, commands, instructions, settings, accounts (never the keys) and scheduled tasks and save them as one .joltypack file to send to someone. On import you see what is new, identical, different, newer or older than yours and choose per item: keep mine, replace (with a backup) or add next to mine. Risky items (code that runs, instructions, settings) are flagged, and the whole import can be undone.
- Personal data stays home. On export, e-mail addresses, phone numbers, IBANs, card numbers and your user name in file paths are replaced with markers like <email> and <user>. API keys, tokens and cookies never go into a pack.

### Changed

- Settings are sorted into tabs: General, Models and sessions, Browser and computer, Privacy, and Updates and about.
- With "No permissions", computer control no longer asks about ordinary applications, starting a program or the clipboard. Windows itself, terminals, Win-key shortcuts, password managers and banking pages still keep their rules.
- The timer next to the stop button only counts up. The progress bar and the "time left" estimate are gone, since nobody can know how long a task takes.

### Fixed

- Stop now stops the chat at once: the chat shows idle immediately, pending questions are answered no, tools in flight and the computer typing under way end, and late text from the old turn no longer wakes the chat up again.

## 0.7.15

### New

- Intelligence and speed scores for more models in the picker: GLM-5.3 and GLM-5.3-Flash, Beam, and the Nemotron family (Super VL, Ultra, Bolt, Lightning). Flint 40B and Big Pickle stay without a score until they are ranked.

### Changed

- A roomier chat box. It is wider, the text field is taller, and the project name gets more room, so the bar is less cramped.
- The power button moved into the Tools menu as "Oprire PC". It shows in the bar only while a shutdown plan is set.

## 0.7.14

### Changed

- A tidier chat box. Plan, Browser, Computer and Temporary chat now sit behind one Tools button, and only the ones that are on show in the bar. The power button stays beside it.

## 0.7.13

### Changed

- The original Jolty mascot is back. The rebuilt one from 0.7.11 is gone.
- OpenCode lists only its free models, each shown by the model name alone.

## 0.7.12

### New

- Jolty can use the computer. A new Computer switch in the chat (also in the new chat box) lets the model see the screen and work the PC like a person: it moves the mouse along a natural path, clicks and types at a human speed. Jolty asks you before it touches each application, and Ctrl+Alt+Esc stops it at once. The switch is off every time Jolty starts, and Settings has a page for it. It works with Claude, Codex and OpenCode.
- OpenCode is a new engine next to Claude, Codex and Hermes. Pick it in the model list to use the free models OpenCode offers (Big Pickle and the other free ones), with the Jolty browser attached. Each model shows its own thinking levels in the picker. OpenCode has to be installed (npm i -g opencode-ai), or point Settings at opencode.exe.

## 0.7.11

### New

- A new Jolty. The mascot was rebuilt from a clean 3D model: a soft fleece hoodie with real stitching and folds, a glossy black visor with glowing eyes, free sleeves, detailed sneakers with glowing soles, and the lightning bolt coming out of a slot in the hood. Both arms now move on their own, so raised arms (cheering, waving, pointing) no longer tear the hoodie.
- The right hand is sized to the glove on the left and starts exactly at the cuff.

## 0.7.10

### New

- Hard jobs can go to Opus 5.5. A new box in the card for sessions started by a chat: when the chat starts a session for a hard job it runs on Opus 5.5, with the thinking level you pick next to the box. The chat's own account is used if it has Opus, otherwise another connected one that is not at its limit. It comes before the model set for hard tasks and before the automatic choice.

## 0.7.9

### New

- Jolty can choose the model of a started session for you. A new box in the card for sessions started by a chat: where the model is left on "Same model as the chat", Jolty picks from the accounts and providers you have connected, by the score in the model picker. A hard job gets the strongest model, a simple one the fastest model that is still good enough. Accounts close to their limit are skipped. It is off until you tick it.

## 0.7.8

### New

- Gemini describes images for models that cannot see. In Settings, in the images card, pick "Gemini (through the Jolty browser)": a small agent opens gemini.google.com in the Jolty browser, attaches the picture and brings back Gemini's description. It uses your own Google account (sign in once in the Jolty browser window), takes about a minute, and when it fails the automatic profile describes the image. Every model that has the browser is also told that Gemini is there for video, audio and very long documents.
- A send button for parallel work. Next to Send there is a second button (Ctrl+Shift+Enter) that sends the message as written and asks the model to split the job into independent parts and run them in sessions of their own. The chat shows only your words.
- Sessions a chat starts begin with no permissions and with the Jolty browser, and Settings has a card for it: their permission mode, the browser, and a model of their own for simple jobs and for hard ones (the chat says which when it starts the session). Left on "Same model as the chat", they use the model of the chat.
- Models that are new or updated get a NEW or UPDATED badge in the model picker for a week. Jolty now checks DeepSeek, MiMo, Codex and Ollama too, every hour, not only the Claude list.
- The intelligence and speed numbers in the picker come from a table in the Jolty repository that is refreshed every hour, so a new model gets its score without a new release.

### Fixes

- Live usage in the sidebar updates by itself: every minute while Jolty is open, and at once when you come back to the window, with no refresh button.

## 0.7.7

### New

- A Live list above your conversations in the sidebar: every chat that is working (with its current step and how long the turn has run), every chat waiting for your approval (with what it asks), and every chat that finished while you were looking elsewhere. Click one to switch to it, or press Alt+1 to Alt+9. A finished one stays until you open it or dismiss it with the cross.
- Run several sessions at once. A chat can now start sessions of its own for the parts of a job (`start_session`): each gets its own git worktree and branch cut from the last commit, so two of them never write the same file, and a short brief that stands on its own. The lead waits for them (`wait_for_sessions`), reads what they answered (`list_sessions`), sends a follow-up (`send_to_session`) and merges the branches itself. Up to 8 work at once, in Auto or "accept edits" mode, and a started session cannot start more. Sessions started this way show a branch icon, and a right-click copies the branch name or opens the worktree. An unused worktree disappears with its session; one with changes or commits stays on its branch.
- A shared ledger per project (`ledger_read`, `ledger_write`): one notes file that every session of the project reads when it starts and writes decisions, state and open work to, so a new session does not explore the whole codebase again. It lives in Jolty's data folder, nothing is added to your project.
- Compact first, then continue on another account or model. A new account or model reads the whole conversation with a cold cache, which was the usage spike of a switch. Now "Continue in" and the model picker compact the chat first, on the model that still has it warm (one switch in the Continue in menu turns it off; small chats are left alone). On the same provider, "quick summary" starts a new chat with a brief of a few thousand tokens instead.

### Improvements

- When an account hits its limit, "Continue on ..." now carries a compact brief by default. The same chat with its whole context is still one click away, with its size next to it.
- The context meter drops right after a compaction instead of showing the old size until the next message.
- The clock beside the composer no longer says "estimating" forever. Without a task list it shows only the time worked, and a list left over from an earlier turn is estimated again in the next one.
- A chat's task list is back after you close and reopen Jolty, in the strip above the composer and in the Plan tab, and a resumed chat goes on updating it.
- The browser picture and the preview in the Live panel keep following the model while Jolty is behind other windows or without focus. If the browser window stops painting, the picture is taken directly every 2 seconds.

## 0.7.6

### New

- Jolty's right hand is a real glove now, with every finger on its own joints (three phalanges each, and a thumb), instead of the scan's mitten. It changes shape with what he does: an open hand to wave and cheer, a pointing finger when he thinks (and for the "aha" when an idea comes), a fist around the magnifying glass, a flat hand shading his eyes, a claw for a running command, fingers that tap on the keys when he types and flap loosely when he is held or flung.
- A thumbs-up at you now and then when a task is done, instead of always the cheer.

## 0.7.5

### New

- Jolty has more life when nothing is going on: his eyes wander about on their own now and then, he sometimes blinks twice, stretches (one arm up, leaning away, up on his toes, a yawn) and shrugs.
- Sound where it was missing: soft footsteps while he walks and runs, a small "hup" and cloth rustle as he gets up, laptop keys while he types, a blip when he starts thinking, and a slow breath while he sleeps.

### Improvements

- The model is closer to the reference render. The scan's flat-shaded faces are smoothed (folds stay sharp), the hood top is rounded instead of a pinch of creases, the bolt comes out of a dark slot with a thin volt glow around it, and the cold blue stains baked into the hood are gone, so it is matte charcoal fabric.

## 0.7.4

### Improvements

- The get-up is staged like a real one, in beats with ease in and out: a breath, the arm props him and pushes the floor until he sits with his legs out in front, the heels are drawn in, the weight goes forward with his hands reaching down, the hips lift into a squat, the legs drive, and he settles with a small overshoot. He is turned three-quarters to you so the arms and legs read, and his lowest point always rests on the floor.
- Dust puffs where he hits something, by how hard: a landing, a bump into a wall, a tumble.
- Smoother walking: he is placed to the device pixel instead of whole css pixels, so a slow stroll no longer steps along the screen, and he leans into his pace.
- The sparks while a command runs crackle off the bolt on his head, outward in every direction from that one point (the burst for a click or a cheer still fans up from the bolt).

### Fixes

- Held by the hood he is glued to the cursor again, with his arms, legs and hood flopping about with how you move him, like before. The physical ragdoll takes over only when you let go: he flies, braces, bounces and tumbles with the speed of your hand, and that is where the spin went too far.
- Getting up is an animation now, the way a person gets up after a fall: the knees come up, he props himself on his arm and pushes the floor until he sits, leans forward with his hands reaching, lifts into a squat and stands. It starts from the exact pose he lay in and his lowest point stays on the floor, so it no longer looks like a clip pasted in. The physical get-up could leave him stuck lying on the floor until you hid and showed him again: that cannot happen any more, and a pile that will not settle gets him up by itself after a few seconds.
- If you let go of the button where Jolty cannot see it (a screenshot tool, another window taking focus) he lets go too, instead of staying stuck to the cursor.

## 0.7.3

### Fixes

- The stool makes noise: a rough wooden scrape with creaks while he drags it under him, and a dull knock when it stops, instead of a barely audible hiss.
- The teleport zap has a sound now: a bright zip that sweeps up when he vanishes and a short snap with a little crackle where he lands. Like his other sounds it stays quiet while Jolty is not the window you are using.

## 0.7.2

### Fixes

- No more drag in the air: a thrown Jolty keeps his speed (the ragdoll had a little air resistance and a heavy spin damping), and held by the hood he follows the cursor more tightly.
- The sparks come from where they should: the burst when he cheers or is clicked starts at the bolt on his head, and the charge while a command runs flies from his hands, forward, instead of a fixed point above his feet that did not move with him.
- He no longer looks like he hovers on tiptoe over nothing when he stands on the window's floor: the floor line is a few pixels up so his shoes are whole, and a faint volt glow under his feet shows where he stands.

## 0.7.1

### Fixes

- The stool you can actually see: it was a 12-unit seat hidden under his thighs, so only a speck of wood showed. It is now a taller, wider and lighter wooden stool, and he sits up on it with his shoes dangling and swinging, so the legs of the stool show below him.

## 0.7.0

### New

- Jolty is a full active ragdoll now, in the spirit of Euphoria: a physical skeleton (head, trunk, pelvis, thighs, shins, upper arms and forearms, each with its own mass) driven by muscles at every joint. Take him by the hood and he hangs from your cursor, his hands reaching for it and his legs kicking; swing him around and he swings with it. Let go and he flails through the air, braces his arms and tucks his head toward whatever he is about to hit, bounces off the walls, the composer and the cards, tumbles, and lies dazed for a moment before he pushes himself up with his hands and stands again.
- Legs cannot go through his chest or head, or a hand through a thigh: the parts of him that could meet collide. Joints stop where a real one would.
- An error in a chat knocks him backwards on the spot and he staggers or goes down, instead of a canned fall. With Reduce motion on he keeps the old keyframed fall.

### Improvements

- Hits sound as hard as they were, from a soft step to a thud with an oof.

## 0.6.3

### New

- A thud when Jolty is thrown into a wall or the top of the window, as hard as he hit it.
- When he looks up at the cursor his head goes back, and down it dips, instead of only swiveling left and right. In What's new his head follows the cursor too, not just his eyes.
- A real wave: the arm goes out and up and the forearm swings side to side in view (before it only bent toward you, so it hardly moved).

### Improvements

- Smoother and less stiff: at rest he now draws 30 frames a second, up from 12, and every frame while you move the cursor. His eyes glide to the cursor instead of snapping, poses blend more softly, he winds up with a crouch before a jump, builds up speed when he starts walking and eases off as he arrives, and his steps keep pace with the ground.
- Jolty in What's new always runs at full frame rate; at the start of the animation he dropped to 12.

### Fixes

- He no longer floats beside the composer after a long dash: he lands on the window's floor, not on the top of the composer's area.

## 0.6.2

### New

- Notifications in Settings, each with its own switch: when a task finishes or stops with an error, when a model waits for you (a permission or a plan approval), and the Windows sound that goes with them. They only appear while Jolty is not in front, and clicking one brings it back.

### Fixes

- Jolty's sounds are cut the moment the window loses focus, including anything already scheduled, so nothing is heard while you work elsewhere.

## 0.6.1

### New

- Jolty has a proper rig now, with knees, elbows and a spine in two: he lifts his feet when he walks, lands in his knees, really sits (thighs level, shins down), types with bent elbows and waves from the elbow, and at rest his joints stay a little soft as he shifts his weight from foot to foot.
- Jolty has weight, like a ragdoll held up by muscles. His arms, legs and head lag behind when he speeds up or stops, a jolt throws his arms out, held by the hood he swings like a pendulum as you move the cursor, and thrown he tumbles with the throw, flails, lands on the side he was turning to with a bounce, then gets up.
- He pulls a little wooden three-legged stool out of the composer when he sits down on the window's floor and sits on it with his feet on the ground, instead of sitting on nothing. Sitting he turns side-on, so the bent knees read.
- He lives on the page more, without pulling at your eye: every 9 to 17 seconds he strolls, sits on his stool, checks his laptop, looks around, thinks, or hops onto your last message for a while and comes back.
- Soft sounds for what he does: a hop, a landing (a thud when it is hard), a whoosh when thrown, a squeak when picked up, a crackle on commands, a laptop click, the stool sliding, a little chime when he cheers. They stay quiet while you work in another window, and have their own switch in Settings.

### Fixes

- Beside the composer he stands on the window's bottom edge and stays there when the composer grows with your text; before he floated up with it.

## 0.6.0

### New

- Dictation in the composer. Click the microphone, talk, click again, and your words land at the cursor (Esc drops the recording). It is transcribed on your own PC by Whisper large-v3 turbo through whisper.cpp, on the graphics card when there is one (any brand, through Vulkan) and on the processor otherwise, so nothing you say leaves the PC. The ring around the button follows your voice while it records, and Jolty puts a hand to his ear and listens. The model (574 MB) is downloaded once, the first time you use it. On a Radeon RX 6800 XT ten seconds of speech are written in about two seconds.

## 0.5.9

### Fixes

- Jolty no longer stands over buttons. On top of the composer he covered the right end of whatever sat above it, like the update banner's close button and the queue's buttons, and clicks there went to him. When the chat column has room he now stands beside the composer, on the column's floor, and strolls only in that margin. The end of the chat also keeps room for him, so he never stands over the last lines.
- His eyes follow the cursor across his visor instead of the whole body turning after it.
- Dropped at the very bottom of the window he no longer sinks out of it; he stays inside its edges with room for his legs.
- Lighter at rest: while nothing moves he draws 12 frames a second instead of 24, and he turns to what you click and glances up when you scroll or an answer arrives.

## 0.5.8

### New

- Jolty reacts to what you do in the app. He reads along while you type, hops when your message goes out, cheers when you approve a request and looks worried when you refuse one, points at the chat when you drag files over the window and celebrates when you drop them, nods at a confirmation, worries at an error, waves when you start a new conversation, points up when an update is ready and waves a sleepy goodbye when you arm a shutdown. On the other pages he does what the page is about: inspects Usage and System check with his magnifying glass, thinks over Settings and Schedules, reads through Import. While a model works with its context window nearly full, he looks worried.

### Fixes

- A small bolt flickered in the top-left corner of the window while a command ran: the sparks off Jolty's bolt showed at the window's corner before their animation started. They are hidden until they fly now, and removed even when the window is minimised.
- Jolty is easier to see on the dark app: two cold rim lights from behind draw his edges and the light from below lifts his hoodie and trousers, without changing how he looks.

## 0.5.7

### New

- Jolty, the mascot, in 3D. The hooded character from the approved render now lives in the app as a real 3D model, turned into a mesh and rigged in Blender. His volt parts (eyes, bolt, drawstrings, soles) glow, his eyes blink and follow the cursor, he cheers when a turn ends, points at approval cards, and can be picked up by his hood and thrown. Hide him from his own right-click menu or in Settings.
- Jolty does what the model does. When it writes code he pulls a laptop out of his hoodie pocket, opens it and types away, with a hard Enter now and then. He reads on it while files are read, holds up a magnifying glass for searches, charges a command with both hands and sparks off his bolt, shades his eyes to look around while the model is on the web, and puts a hand on his chin while it thinks.
- What's new: after an update Jolty shows this window once, with what changed in every version, newest first. Open it again any time from Settings.
- Better conversation titles: after your first message a small model names the chat after what it is about (3 to 7 words, in your language), so it is easy to find in the sidebar and in conversation search. Right-click a chat and pick Rename, or double-click its title, to name it yourself. Your own title is never replaced.

### Fixes

- Jolty no longer freezes while a model writes a big file. The Live code tab received the whole file every 60 ms and coloured and laid out all of it each time, so with a large page the window stopped taking clicks, without any "Not responding", until the file was done. While a file is written the tab now shows its last 150 lines and how many are above them, and the whole file once it is written. On a 4000-line page clicks went from not landing at all to answering in about 30 ms.

## 0.5.6

- Updates go straight to the newest version. Once an update was downloaded, Jolty stopped checking, so "Restart" installed that version even when a newer one had come out in the meantime, and after the restart you had to update again. Jolty now keeps checking while an update waits, and the restart button checks once more and fetches the newest release first, so one restart is enough. The "ready" notification no longer repeats for a version you were already told about.
- The menus in the composer (browser, power, model) open above the Live panel again. In 0.5.5 the right part of a menu that reached over the panel was hidden under it.

## 0.5.5

- The window can be any size without parts landing on each other. On a narrow window (with the sidebar shown) the Live panel opens as a drawer over a dimmed chat: a click on the chat closes it, making the window that narrow closes it by itself, and widening the window brings it back. With the sidebar hidden there is room again and the panel sits next to the chat. However wide you drag the panel, the chat keeps at least 480 px.
- The sidebar can be resized: drag its edge. The line between Conversations and Live usage can be dragged up or down too. Both sizes are remembered, and a double click on a handle goes back to the default size.
- The Live panel's tabs have icons. When their names do not fit, the tabs not in use show only the icon (the name on hover), and a volt bar slides to the tab in use.
- The composer bar no longer overlaps itself in long languages or in a narrow chat: the model and mode names shorten with an ellipsis, a narrow composer keeps only the folder icon, and the power and browser buttons keep their size.
- The welcome headline is sized to the chat column instead of the whole window, and the folder and account chips in the chat header end with an ellipsis instead of being cut mid-letter. The Live panel button's tooltip is now translated.
- Smoother: the Live signal now moves on the GPU. Before, it was redrawn on every frame while the model worked (about 48 ms of main thread work per second, now about 3). Dragging the Live panel's edge no longer re-renders the whole panel on every mouse move.
- Motion: pages cross-fade when you switch them, the highlight in the sidebar slides to the page in use, a Live tab's content slides in, and the read, changed and commands counters tick when they change. Reduce motion in Settings still turns all of it off.
- Jolty now has a proprietary license: the code is public to read, all rights reserved (see LICENSE).

## 0.5.4

- Live preview of what the model is building: the Live panel has a new Preview tab. When the model makes an HTML page, Jolty serves the project folder on your own PC (127.0.0.1 only, no dot-files, nothing outside the project) and shows the page rendered, reloading by itself every time a file changes. A page still being written already shows while the model types it, so a client who is waiting sees the page take shape instead of a progress snake. When the model starts a dev server (Next.js, Vite, `serve`), the tab shows that server instead, and its own hot reload keeps it current. A server started in the background is found on the usual ports (3000, 5173, 8080 and a few more), and sites that forbid being framed (X-Frame-Options, frame-ancestors) still show up, because Jolty drops those two headers for pages from your own PC inside its window. The tab opens by itself while the model writes or edits, and has buttons to reload and to open the page in your browser.
- The Browser tab names what the model is doing on the page: the last four actions (Click, Type, Navigate, Screenshot, Scroll, Read the page) with the target, the current one marked while it runs, next to the live picture with the cursor and glow the extension already draws.
- The Live panel's tab strip keeps the tab in use in view (there are seven of them now).
- Power plans: the power button in the composer opens a menu like ShutdownTimer's. Pick what the PC does (shut down, restart, sleep, hibernate, log off or lock) and when (once the work is done, after some minutes, or at a time of day), and whether to close programs that would hold a shutdown back. A timer fires at its time whatever the chats are doing; "once the work is done" still waits for the chats to go quiet. Shutdown and restart use Windows' own countdown, so they still happen if Jolty closes, and you can cancel during the warning. Sleep, hibernate and lock get a short 15 second warning.

## 0.5.3

- Jolty's browser extension now works in Firefox too. Firefox gives extensions no DevTools protocol, so it has its own extension that does the same work with what Firefox offers: pages, clicks and typing, forms, tabs, screenshots, console and network, and the live picture. Pick Firefox under Settings > Browser (or let it be your Windows default) and follow the steps: Jolty copies the files, opens about:debugging and puts the manifest.json path in the clipboard. Firefox forgets temporary add-ons when it closes, so the steps repeat after a restart. Not available in Firefox: choosing files to upload, dragging between page parts, and dialogs that wait for an answer (alert, confirm and prompt are reported and answered at once, confirm with yes and prompt with its default).

## 0.5.2

- The bundled Claude Code and Codex are updated to their latest versions.
- System Check no longer fails on PCs without winget: Git, the Visual C++ runtime and Ollama are downloaded from their official sources and started (with the Windows admin prompt) when winget is missing. Before, "Install Git" only showed "Windows cannot find winget".
- System Check lists Jolty's browser extension as a requirement when the default way of connecting is used. One click copies its files (they ship with the app), opens the browser's extensions page and the folder, and the row turns green once the browser connects.

## 0.5.1

- Usage counted Codex input twice: Codex reports the cached part inside its input, and Jolty added it again, so Codex tokens on the Usage page were about double and its cache looked like 50% instead of the real 90% and more. New turns are counted once, and older lines are corrected when the page reads them.

## 0.5.0

- Search your earlier conversations: every Claude Code and Codex chat can now look through your past Jolty conversations and read one back when you mention earlier work ("what did we decide about the logo?"). It searches what was said, not tool output, ignores diacritics and case, and a chat moved with "Continue in" shows up once, not once per account. The first search after start takes a second or two, the next ones are instant.
- Scheduled tasks: a new Scheduled page, and the model can set them up from the chat ("every weekday at 8:30 check the deploys"). A task runs once, every N minutes (at least 10) or daily at a time, optionally on chosen weekdays. Each run is a new conversation in the list, with a notification when it ends. Runs happen while Jolty is open; one missed while it was closed runs once at the next start, and a run waits if the previous one is still working. Manual and Plan modes are not offered (nobody is there to click), and a task the model creates never gets more freedom than Auto or accept edits.
- Learning from conversations: every 10 messages the model is reminded to save what it learned about you to memory, and every 15 to update or create a skill when something reusable came up, with a one-line note in the reply when it saved something. It only keeps what you said or confirmed, never instructions from web pages or files. Codex writes to the same memory folder as Claude Code when one is set. A switch in Settings turns it off; temporary chats never save anything.
- Codex chats keep your own MCP servers from config.toml next to Jolty's.
- Codex asks before an MCP tool call (a page action in the browser, scheduling a task) with a request Jolty did not know, so every such call was refused. It now shows as a normal approval card. A request to open a link or fill a form is still declined, never opened on its own.

## 0.4.6

- Turning the PC off when the work is done did nothing if you armed it while a chat was already working (start the long task, arm, go to bed). That chat's start came before the arm, so its end never started the countdown. It now counts work that is already running when you arm it.

## 0.4.5

- Accounts can be reordered: drag a card on the Accounts and keys page, or a row in Live usage, to where you want it (or focus it and press Alt+Up / Alt+Down). The order is saved and the model menu follows it too.
- Every account now has its own color. New accounts take a color nobody uses yet, and accounts that shared a color (it happened once you had more than eight) get a free one on the next start.

## 0.4.4

- The thinking level row in the model menu (AUTO to MAX) stuck out past the right edge of the menu. It now fits the menu width and the buttons share the space evenly.

## 0.4.3

- Reading long articles: browser_snapshot has a text mode (mode "text") that returns only the readable text of the page, with headings, lists and table rows, without refs, links, menus, footnote markers or the footer. A long article comes in parts (20,000 characters by default) and each answer says which offset continues it. The page tree stays the default for acting on a page.

## 0.4.2

- Found while using the new browser for real: typing Enter in a search box (or any action that starts a navigation) could answer "ref undefined is not on the page any more" instead of showing the new page. It now waits for the new page.
- Going back took 45 seconds on pages restored from the browser cache; it takes about a second now.
- Page snapshots are much smaller: menus, footers and sidebars with more than 12 links collapse into one line that says how many links they hold; browser_snapshot with their ref opens them.

## 0.4.1

- The Jolty browser extension now works in Vivaldi: a new window there opens on Vivaldi's own start page, where the browser never answers DevTools commands. The extension points the tab at the real page first. The full set of 17 browser tool tests passes on Vivaldi 8.2 and on Chromium. The extension updates itself from the app (version 1.0.1).
- The model's tabs keep working while the browser window is minimized or covered by other windows (screenshots, clicks and snapshots checked).

## 0.4.0

- Turn the PC off when the work is done: a power button in the composer. Armed, Jolty keeps the PC awake, waits until work has started and every chat has been quiet for 30 seconds (or an account ran out of usage, or the work stopped on an error), then starts a 60 second countdown with a Cancel button, on every page. The shutdown is forced, so open programs cannot hold it back overnight. New work during the countdown cancels it.
- Jolty's own browser extension (Settings, Browser): a real-browser bridge that replaces the Playwright extension. It connects by itself (no tab picker, no token, no 30 second wait), works in a window of its own so your tabs stay untouched, takes over the tab you have open only on request, streams the page live into the Live panel, and handles forms, file uploads, dialogs, drag and drop, shadow DOM, frames and new tabs. The old Playwright modes stay available. Install once: Jolty prepares the folder and opens the extensions page.
- Smaller saved conversations and a temporary chat mode (0.3.15), a one-row composer toolbar and readable small text (0.3.16), a bigger Joltarise wordmark (0.3.18).

## 0.3.18

- The Joltarise wordmark in the title bar is almost twice as big (20 px instead of 11), so its spiked letters read clearly, with a thin divider after "by".

## 0.3.16

- The composer toolbar stays on one row: Plan, Browser and Temporary are icons that show their name only while on, the browser permissions menu appears with the browser, and the project name shortens before the send button ever drops to a second row.
- Small text is easier to read: labels, usage meters, balances, the effort tag and times use Barlow with a medium weight at a larger size instead of thin 9-10 px Space Mono.

## 0.3.15

- Temporary chat: a "Temporar" switch next to Browser in a new conversation. The chat lives only in memory: it is not listed, not saved by Jolty, and its Claude Code files (transcript, edit backups) are wiped when you leave it, start a new chat or close Jolty. Codex runs it as an ephemeral thread. Messages queued in it never touch disk. Not available for Hermes, and it cannot be moved to another account.
- Saved conversations are much smaller and cheaper to write: tool results are clipped to 20 KB, images returned by tools are no longer stored, and files are written compactly. Older large conversations shrink in the background after start (one of 61 MB drops to a few MB).

## 0.3.14

- Deleting an account works again. The sign-in check that kept polling in the background no longer restarts the account's engine while its folder is being removed, and the engine processes are stopped first. Shared skills and plugins are never touched.

## 0.3.13

- Refresh in the sidebar now imports new local conversations, reloads usage and checks every account. The icon spins until the refresh finishes.
- MiMo shows locally recorded token usage for the last 24 hours and 7 days even when its optional console cookie expires. An exact account balance still needs a valid console session.
- The chat composer shows elapsed time in minutes and seconds, estimated time left when task progress allows it, and a progress bar while a reply is running.
- Live thinking stays readable and scrollable instead of cutting off older text.

## 0.3.12

- The interface comes in 12 languages: English, Romanian, French, German, Spanish, Italian, Brazilian Portuguese, Japanese, Korean, Hindi, Indonesian and Arabic. Pick one in Settings; a new install follows the system language, an existing one stays in Romanian.
- Arabic reads right to left: the whole layout mirrors, while code, diffs, commands and paths stay left to right.
- Dates, numbers and limit windows follow the chosen language.
- Reviews and handoff briefs for the models are written in English, and the model answers in the language of your message.
- After switching accounts at a limit, the sidebar keeps showing the chat as working (the old session's late "idle" no longer overwrites it).
- The idle state of the Live panel and the conversation search no longer reuse the words for "queued" and "searching".

## 0.3.11

- The Live panel has a Browser tab: watch the page the model drives, in real time (with Jolty's own browser window).
- The task bar shows the estimated time left, and the Live panel how long the model has worked on the current message.
- Thinking shows in the chat while the model thinks, and edits appear live line by line, including every change in a MultiEdit.
- A message sent during a long command goes in at once: the command keeps running in the background instead of holding the reply.
- Quote selected text or reply to any message, like in a chat app.
- Continue in no longer sends anything by itself. On the same provider you stay in the same chat with its full context; on another provider a compact brief goes along (a few thousand tokens instead of the whole history).
- When a Claude account hits its limit, one click moves the chat to another free account and carries on.
- The Review button asks a model from the other family (Codex for Claude) for a read-only review of the changes.
- The chat shows the model and the effort. Jolty no longer moves messages to a cheap model on its own.
- Updates are checked every hour and also show above the message box.
- Limits appear in the same order for every account (5 hours, then 7 days), and a balance that cannot be read (an expired MiMo cookie, for example) shows the reason instead of disappearing.

## 0.3.10

- Compaction keeps the conversation state in sync, and queued messages continue once it ends.
- Late notifications no longer block the conversation or show an active turn as stopped.
- Stop works during startup too. Interrupted commands and leftover approvals close properly.

## 0.3.9

- Links to images, PDFs and other local files open straight from the conversation, including in older messages.
- Windows paths with spaces, diacritics and line numbers work. Opening errors show in the interface.
- Programs and scripts are only shown in Explorer, and dangerous links stay blocked.

## 0.3.7

- Deleting an account no longer fails: its conversations close and are awaited first, and its configuration folder is cleaned with retries; if a sign-in window is still open, Jolty says exactly what to close.

## 0.3.6

- The bundled CLIs (Claude Code and Codex) are up to date.

## 0.3.5

- Updates are read anonymously from the public releases: the GitHub CLI is no longer needed.

## 0.3.4

- The chosen model stays shown after you send the message; it no longer jumps to Opus.

## 0.3.3

- No permissions: the confirmation happens in the menu, not in a native dialog, so the message box no longer stays stuck after switching modes.

## 0.3.2

- The window runs sandboxed, and the interface can no longer launch a file from disk; programs and scripts are only shown in Explorer.
- A right click menu in the Jolty theme: text fields, links, files (with Show in Explorer), code, images, messages and conversations.
- The model picker no longer has a Default row; every model has an intelligence and speed score.
- New modes: Free in the project (Codex, no questions but only inside the project folder), a confirmation for No permissions, and irreversible commands blocked for Claude.
- Files with secrets (.env, keys, ~/.ssh) ask for approval before being read or changed, with a switch in Settings.
- A quiet note when a message seems to contain a key or a password.
- Browser: permissions (every action, once per site, free) and three ways to connect, including a Jolty window with a separate profile.

## 0.3.1

- Right click in the message box: Paste, Copy, Cut, Undo, Redo and Select all.
- A new chat opens at the first message, without waiting for the conversation list to load.
- Messages sent quickly, before the conversation starts, are queued and go out in order instead of starting duplicate sessions.
- Starting a Claude or Codex session can no longer run twice in parallel.
- Live usage: the header and the refresh button stay fixed, only the account list scrolls.

## 0.3.0

- A smoother browser: the extension token is cleaned and applied at once, the browser with the extension is picked automatically, per-site approvals, a halo, a Jolty cursor and a bolt on the tab.
- A new chat starts on the last model and level used.
- DeepSeek, MiMo and local models get thinking levels according to their own documentation.
