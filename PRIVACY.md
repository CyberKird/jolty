# Jolty privacy policy

Last updated: 2026-11-26

Jolty is a desktop app that runs on your own PC. It has no servers of its own and no account with us. Your chats, files and settings stay on your PC unless you choose to back them up.

## Sign in with Google (optional)

You can connect your Google account so Jolty can keep an encrypted backup of its data in Google Drive. Jolty asks for these permissions:

- `drive.appdata`: a hidden app folder in your Google Drive that only Jolty can see. Jolty cannot read, change or delete any of your other Drive files.
- `openid`, `email`, `profile`: to show which Google account is connected.

What is stored in that folder: one file with your Jolty personalization (skills, commands, instructions, settings, the list of accounts without their keys, schedules, tool connections) and the time you have used Jolty. It is encrypted on your PC with a password only you know before it leaves your PC. We cannot read it.

## What we collect

Nothing on its own. Jolty does not send your Google data, your chats or any usage data to us or to any third party. The only thing that reaches us is a bug report you choose to send (see below). The Google sign-in tokens are kept on your PC, encrypted with Windows protection of your user account. Data from Google APIs is used only to provide the backup feature you see in the app.

The app's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## What Jolty itself connects to

Apart from the services you connect, Jolty makes only these requests. None of them carries your chats, files or keys.

- **Updates**: once an hour Jolty asks GitHub (github.com, where the installers are published) whether a newer version exists, and downloads it from there. GitHub sees your IP address, as with any download.
- **Model scores**: once an hour Jolty reads a public table of model intelligence and speed from GitHub (raw.githubusercontent.com). Nothing is sent with the request.
- **Bug reports**: only when you write one and press send. The report goes to joltarise.com and is mailed to us. It contains the text you wrote, the Jolty version, the Windows version and the interface language, and our server sees your IP address. Nothing else is attached.
- **Skill search**: when an assistant looks for a skill that fits a task, the search words are sent to the skills.sh directory. Jolty tells the assistant to use generic topic words, never private details.

## Using Jolty from your phone (optional)

If you turn on the phone link, Jolty serves its own window to the phones you pair, over Tailscale on your own private network (tailnet). The connection goes from your phone to your PC; nothing passes through our servers.

Notifications on a phone are off until you turn them on there. They are delivered by the push service of the phone's browser (Apple's on an iPhone, Google's for Chrome on Android), which is the only way to reach a closed app. Your PC sends them straight to that service, encrypted for that one phone. They say only that a conversation finished or needs you, and which one by an internal id: never its title or anything written in it. The service sees that a message was sent, when, and from which internet address.

## Other services

Jolty talks to the AI providers and services you connect yourself (for example Claude, ChatGPT, Gemini in your own browser, NanoGPT, or an API key you add), and asks the ones you connected which models they offer. What they receive and keep is governed by their own policies.

## Your data on your PC

Your chats, settings and accounts live in Jolty's data folder on your PC (Settings, Updates and about shows where, with a button that opens it). Uninstalling Jolty leaves this folder in place so a reinstall finds everything again. To remove it all, use Delete all data in the same place: Jolty asks first, then deletes the folder's contents (conversations, settings, the accounts and keys added in Jolty, schedules, the local log) and starts again as on a fresh install.

Jolty keeps a small local log of its own errors (crashes, failed updates, failed turns) in that folder, at most 2 MB, without conversations, keys or e-mail addresses. It never leaves your PC on its own: Copy diagnostics puts it on your clipboard for you to send if you want.

## Stop and delete

In Jolty, Settings, Account, you can disconnect Google at any time. You can also remove Jolty's access at https://myaccount.google.com/permissions and delete the hidden Jolty folder data from your Drive settings.

## Contact

contact@joltarise.com
