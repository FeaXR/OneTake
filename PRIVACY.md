# One Take privacy policy

Last updated: 31 December 2026

This policy covers the One Take desktop app for Windows, macOS and Linux, published by Fixr. Folder paths are given for Windows; the README lists the [settings folder on the other systems](README.md#settings).

## In short

- Your audio stays on your computer. One Take never uploads recordings, exported files, file names, sessions or settings.
- There are no accounts, ads, analytics, usage statistics or crash reports.
- The app goes online for two things: looking for updates on GitHub, and downloading a spell-checking dictionary from Google. Both are described below.

## Microphone and audio input

One Take uses an audio input only for recording. It opens an input when you open the Record dialog, to list the inputs and show the level meter; briefly when you set up a scheduled recording, to list the inputs; and when a recording starts that you began yourself, from the command line or with a schedule. Audio is written to a WAV file only while a recording is running, in the folder chosen for it. The audio is processed on your computer.

## What is stored on your computer

| What | Where | What it contains |
| --- | --- | --- |
| Recordings | The folder you choose | The WAV files you record |
| Exported files | The folders you choose | The MP3 files you export |
| Sessions, one per WAV | `Documents\One Take\Sessions` | The WAV's path, and your files, names, cuts and output folders for it |
| Settings and shortcuts | `%APPDATA%\One Take` | Your preferences, including folder rules, the last recording folder and name, and the name of the last audio input |
| Waveform cache | `%APPDATA%\One Take\peaks` | An outline of each opened WAV's waveform, used to draw it quickly. It can't be played back as the recording |
| Recording markers | `%APPDATA%\One Take\recordings` | The path and format of a WAV while it is being recorded, so it can be repaired after a crash. Removed when the recording is finished or repaired |
| Schedules (versions with scheduled recordings) | `%APPDATA%\One Take`, and Windows Task Scheduler | Your schedules and event templates, and the results of up to 100 recent scheduled recordings. The Task Scheduler entries include your Windows user name, so that they run as you |
| Update files | `%LOCALAPPDATA%\one-take-updater` | Downloaded installers |
| Technical files | `%APPDATA%\One Take` | Browser-engine files (One Take is built on Electron), the spell-checking dictionary, and the random update ID described below |

One Take doesn't encrypt these files. They are protected only by your Windows account and the permissions of the folders they are in, so anyone who can open those folders can open the files. To encrypt them, use a tool such as BitLocker or Windows device encryption.

If you choose a network drive or a folder that another program syncs, such as OneDrive, that service handles the files under its own terms. This can include your Documents folder, where sessions are kept.

## What leaves your computer

**Update check.** When the app starts, it asks GitHub whether there is a newer version. Copies that update themselves also download the new version from GitHub. GitHub receives your IP address and ordinary request details, such as the name of the software making the request. In copies that update themselves, the request also carries a random ID, created on your computer and kept in the file `.updaterId`. The update library adds it so that updates can be rolled out in stages. It isn't made from anything about you or your computer, and One Take's developer doesn't receive it.

To stop the automatic check, turn it off in **Settings → Updates**. **Check now** still contacts GitHub when you click it.

**Spell-checking dictionary.** On Windows and Linux, the browser engine inside the app may download a dictionary for your system's language from Google's servers. Google receives your IP address and which dictionary was requested. The spelling is checked on your computer, and the text you type isn't sent. The app has no setting for this.

**Links.** Links to GitHub in the app open in your web browser when you click them.

## Who processes data

GitHub and Google receive the requests above and handle them under their own policies: the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement) and the [Google Privacy Policy](https://policies.google.com/privacy). No other company is involved.

The developer runs no server for the desktop app and receives no personal data from it. GitHub shows the developer how many times each release file was downloaded, but not by whom.

## Keeping and deleting data

Everything stored on your computer stays there until you delete it, except where the table says otherwise. One Take has no automatic expiry for recordings, exports, sessions, settings or the waveform cache.

- **Recordings, exports and sessions:** delete the files in File Explorer. Deleting a session file removes the edits for that WAV, not the WAV itself.
- **Settings, shortcuts, cache and update ID:** close One Take and delete `%APPDATA%\One Take`. To clear only the waveform cache, delete the `peaks` folder in it.
- **Schedules:** delete them in **Settings → Schedule** before you uninstall, as the uninstaller doesn't remove them from Task Scheduler.
- **Update files:** delete `%LOCALAPPDATA%\one-take-updater`.

Uninstalling One Take doesn't delete your recordings, exports, sessions or settings.

## Changes and questions

Changes to this policy are published on this page, and its [history](https://github.com/FeaXR/OneTake/commits/main/PRIVACY.md) shows every earlier version.

For questions, open an issue at <https://github.com/FeaXR/OneTake/issues>. Issues are public, so please leave out personal details.
