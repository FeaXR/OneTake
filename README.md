<h1><img src="build/icon.png" alt="" width="40" align="top"> One Take</h1>

[![Build](https://github.com/FeaXR/OneTake/actions/workflows/build.yml/badge.svg)](https://github.com/FeaXR/OneTake/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A focused editor for cutting **one long WAV recording into several MP3 files**. It runs as a desktop app on Windows, macOS and Linux, and as a web app you host yourself with Docker, in two versions: one that works on files on the server, and one that runs entirely in the browser. It can also record that WAV itself, and you can start marking and exporting while the recording goes on.

Most audio editors work the other way round: many tracks in, one file out. One Take is for the opposite job: a long recording of a concert, a radio show or a lecture that has to become a set of separate, finished files. You mark where each file starts and ends, cut out coughs and noises, and export them all in one go. Each file gets consistent fades and its own loudness and bitrate.

![One Take with a 25-minute recording split into five output files](docs/screenshots/main.png)

## Features

- **One input, many outputs.** Mark any number of output files (segments) on a single WAV. Segments may slightly overlap.
- **Cuts.** Remove coughs, clicks or chatter. A cut applies to every segment it falls in, and the audio either side is joined with a short crossfade.
- **Consistent fades.** The same fade-in and fade-out on every file: linear in and exponential out by default, with other curves available.
- **Parametric equalizer.** Up to eight bands (high-pass, low shelf, bell, notch, high shelf, low-pass) with frequency, gain and Q, the same for every file and heard in playback as well as in the export. Drag the dots on the response graph, or type exact values.
- **Per-file peak normalization** to 100% or 60%, and **per-file bitrate** of 320 or 192 kbps (MP3, constant bitrate). Folders can have their own defaults, and any file can still differ.
- **Several output folders.** Files go to the session's default folder, or to any other folder you add for them.
- **Folder rules for names.** A rule can fill in the repetitive start of each filename: the next free number in the folder, the order within the recording, the date from the WAV's name, or a per-file type such as SH / HSZ. You type only the rest.
- **Record and edit at the same time.** Record from an audio interface (such as a Focusrite Scarlett) into a new 24-bit WAV, and mark, play and export finished pieces while the recording goes on.
- **Scheduled recordings.** Record once, every week or every month, or add a whole event from a template with just its date and time. The system starts One Take when it is closed, and wakes the computer from sleep (desktop app).
- **Built for long files.** A 90-minute 24-bit recording opens in about 3 seconds and stays smooth while zooming and scrolling. The waveform overview is cached, so reopening is instant.
- **Mouse or keyboard.** Every action works with the mouse, and every action can also have a shortcut. Mark files with I/O and cuts with X while listening, and rebind any key in Settings.
- **Hear the result.** Playback skips the cuts by default, joining them with the same crossfade as the export, and inside the selected segment it plays that file's fade-in and fade-out too. Two buttons on each file play just its start or its end, to check the fades quickly.
- **Safe export.** Filenames are checked before anything is written, you're asked before files are overwritten, and a cancelled export never leaves half-written files.
- **Sessions are saved** in one place (Documents → One Take), so you can come back later and re-export.
- **Six interface languages:** English, German, French, Spanish, Hungarian and Serbian.

| Fades at a track boundary | A cut, ready to be removed |
| --- | --- |
| ![Zoomed in on the end of one segment and the start of the next, with the fade-out and fade-in curves drawn over the waveform](docs/screenshots/fades.png) | ![Zoomed in on a short cut, shown as a red hatched region](docs/screenshots/cut.png) |

| Exporting | Settings |
| --- | --- |
| ![Export window showing per-file progress, measured peak and applied gain](docs/screenshots/export.png) | ![Settings on its Interface page: language, theme, file list and timeline, with the other pages listed on the left](docs/screenshots/settings.png) |

<details>
<summary>Hungarian interface</summary>

![The same session with the interface in Hungarian](docs/screenshots/main-hu.png)

</details>

## Download

One Take comes in three forms. All of them have the same editor, the same export and the same recording.

| Version | Where the audio is | Best for |
| --- | --- | --- |
| [Desktop app](#desktop-app) | On your computer | Working on one computer, with no setup |
| [Server version](#server-version) (`ghcr.io/feaxr/onetake`) | In a folder on the server | Recordings that already live on a server or NAS, used from any browser |
| [Browser-only version](#browser-only-version) (`ghcr.io/feaxr/onetake-browser`) | On the computer the browser runs on | Using it from a browser without installing anything, while the audio never leaves your computer |

### Desktop app

Get the latest version from the [Releases page](https://github.com/FeaXR/OneTake/releases).

| System | File | Notes |
| --- | --- | --- |
| Windows | `One-Take-Setup-<version>.exe` | Installer with Start menu entry and uninstaller |
| Windows | `One-Take-<version>-portable.exe` | Single file, no installation. Starts a little slower because it unpacks itself each time. |
| macOS | `One-Take-<version>-mac-arm64.dmg` | For Macs with Apple silicon (M1 and later). Open it and drag One Take into Applications. |
| Linux | `One-Take-<version>-x86_64.AppImage` | Runs on most distributions. Make it executable first: `chmod +x One-Take-*.AppImage` |
| Linux | `one-take_<version>_amd64.deb` | For Debian, Ubuntu and derivatives |

The builds are not code-signed. On Windows, SmartScreen may show "Windows protected your PC" the first time; choose **More info → Run anyway**. On a Mac, the first start is refused with "One Take is damaged" or "cannot be verified". After dragging it into Applications, run this once in Terminal:

```bash
xattr -dr com.apple.quarantine "/Applications/One Take.app"
```

On a Mac, use **Cmd** wherever this page says Ctrl, and **Option** for Alt. Shortcuts are shown with the Mac symbols in the app.

#### Package managers

From version 1.6.2, One Take can also be installed with a package manager, which then also updates it.

**winget** (Windows), the same as the installer above:

```bash
winget install FeaXR.OneTake
```

**Scoop** (Windows), installed for your user only. Add this repository as a bucket once, then install:

```bash
scoop bucket add one-take https://github.com/FeaXR/OneTake
```

```bash
scoop install one-take/one-take
```

**Arch Linux** and derivatives such as CachyOS and Manjaro: the `one-take-bin` package isn't on the AUR yet, but you can build and install it from this repository, which has the package for the latest release:

```bash
git clone https://github.com/FeaXR/OneTake && cd OneTake/packaging/aur && makepkg -si
```

To update, run `git pull` in that folder, then `makepkg -si` again.

Copies from Scoop and the Arch package don't update themselves: when a new version is out, the status bar says to update it with Scoop or the AUR. A copy from winget updates itself like the installer, and `winget upgrade` works too.

#### Updates

The app looks for a new version on GitHub when it starts (switch this off in **Settings → Updates**, where **Check now** also is). The Windows installer version and the AppImage download it in the background; the status bar then offers **restart to update**, and otherwise it is installed when you close the app. It never restarts during a recording or an export, and asks about unsaved changes first. The AppImage keeps its file name, so launchers made by AppImage managers keep working. The portable .exe, the .deb and the Mac version show a link to the download page instead, and copies from Scoop or the Arch package say to update them there.

Builds of every commit are also available from the [Actions page](https://github.com/FeaXR/OneTake/actions/workflows/build.yml). Open a run and download the artifact at the bottom (requires a GitHub account).

## Using it

1. **Open a WAV file** (or [record one](#recording)). Use the Open button or Ctrl+O, or drag the file onto the window. You can also drop it onto the program's icon or shortcut (on a Mac, the Dock icon) to start the app with that file.
2. **Mark the output files (segments).**
   - Mouse: drag in the **top lane** above the waveform, or drag on the waveform with the **Segment** tool (active at startup).
   - Keyboard, while listening: press **I** at the start and **O** at the end.
3. **Name each file** in the list on the right, and choose **100% / 60%** and **320 / 192** for each one. Names have no spaces: while you type one, **Space** still plays and pauses, so you can name a file right after marking it and keep listening.
   - **Settings → Folder rules** can set the volume and bitrate for everything written to a folder (and its subfolders). Each file follows its folder unless you pick something else for it; overridden choices are outlined, and picking the folder's value again makes the file follow the folder.
   - With a naming rule for the output folder, the start of each name is filled in for you: `{nn}` is the next free number in the folder, `{n}` the order within the recording, `{date}` comes from the WAV name (`1018_….wav` → `261018`), `{type}` is a per-file choice such as SH / HSZ, and `{ampm}` is the rule's text for before or after noon. `{ampm}` follows when the recording started; the folder's settings button in the folder list lets you choose the other one. Rules also apply to subfolders. Click the generated part to change the type, for one file, it and the ones after it, or the whole folder.
4. **Mark cuts.**
   - Mouse: drag in the **bottom lane**, or use the **Cut** tool.
   - Keyboard: press **X** where the noise starts and **X** again where it ends.
5. **Export all** with Ctrl+E. Files go to the folder shown at the top of the list, which defaults to the WAV's folder. To send some files elsewhere, use **+ Add folder**: each file then gets a folder picker, and the first folder stays the default. **+ Add folder** and each folder's folder button offer your rule folders first (asking for the folder inside one, as when a WAV is opened), then **Other folder…**. A folder can be removed even when it is the only one; exporting then asks again. If some files already exist, One Take asks first: **Cancel** has the focus, **Export only the new files** skips the existing ones, and **Overwrite** replaces them.

Your segments and cuts are saved in `Documents/One Take/Sessions`, one file per WAV (Ctrl+S). The session is tied to the WAV's location, so moving or renaming the WAV starts a new one. Sessions saved next to the WAV by older versions (`<file>.wav.sae.json`) still open. They're also saved after every successful export, and they load again when you reopen the WAV.

### Recording

Press **Record** in the toolbar (Ctrl+R) to record a new WAV instead of opening one.

![Recording in progress: two pieces already marked and named, the red live point at 1:49, the recording time, the input meter and the Stop button in the toolbar](docs/screenshots/recording.png)

- The dialog opens the input straight away, so you can check the level before starting. A Scarlett is chosen by default (afterwards, the input you used last). Inputs 1 and 2 are recorded as 24-bit stereo at the interface's sample rate; nothing is played back on the speakers while recording.
- Choose the folder and the file name. The name starts with today's date (`1025_…`), so folder rules can fill in `{date}`.
- **Length** (optional): `90` (seconds), `45m`, `1h30m` or `1:30:00` makes the recording stop by itself after exactly that long. While it runs, the toolbar shows the time recorded and the length (`● 12:05 / 1:30:00`, the time left in its tooltip), and the timeline marks where it stops. Empty records until **Stop**.
- **Change it while it runs:** click the recording time in the toolbar to make the recording longer or shorter (type a new total length, or use the −15, −5, +5 and +15 minute buttons), give one without a length an end, empty the length to record until **Stop**, or switch **Stop on digital silence** on or off. It works for scheduled recordings and ones started from the command line too; a schedule itself stays as it was.
- **Stop on digital silence** (optional, off by default): ends the recording early when both channels stay below a level for a set time, for example when the feed is switched off upstream. It works with a set length (whichever comes first) and with a recording that runs until stopped. The silent stretch is cut off the end of the file when it stops, so the recording ends where the silence began. The level (default −80 dBFS) and the time (default 10 seconds) are in **Settings → Recording**. Real digital silence is far below the noise of any room, but an interface or mixer may add a little dither, so the level is a setting and not exactly zero; if a recording never stops, raise it a few dB.
- While it records, the timeline grows to the red **live point**. Mark, cut and play as with any file: playback stops when it reaches the live point. The view follows the live point while it is on screen (toggle with **L** or the arrow button next to the meter). Zoomed out fully, the view shows the whole recording so far, or with a set length all of it up to where it stops.
- **Export all** writes the files whose end is already recorded; files that reach past the live point are marked *Still recording* and left for a later export.
- The meter shows both inputs; **CLIP** lights up when an input reaches full scale and stays lit until you click it.
- **Stop** asks first, then finishes the WAV. The computer is kept from going to sleep while recording.
- **Nothing is lost when something goes wrong.** Audio is written to the WAV as it arrives, and every second the header is updated and everything is pushed to the disk. If the app is killed, crashes or the power goes off, the next start repairs the file from what reached the disk (the window says so), so at most the last second is lost. Shutting down or logging out while recording finishes the file without asking.

#### Scheduled recordings

**Settings → Schedule** (or the calendar button beside **Record**, Ctrl+Shift+R) plans recordings in the desktop app. The system's own scheduler starts One Take for them, so it can be closed: Task Scheduler on Windows, launchd on a Mac, systemd user timers on Linux (cron where there is no systemd).

- **New recording**: once on a date, weekly on chosen days, or monthly on a day such as the 2nd. Months without the chosen day (the 31st, say) are left out. Set the start, the length (up to 24 hours), the folder and the input. The list has a tab for **One-off** and one for **Recurring** recordings.
- **Names** can have parts that are filled in for each recording: `{mmdd}` 1227, `{date}` 261227, `{year}`, `{month}`, `{day}`, `{weekday}`, `{time}` 1900, `{hour}`, `{minute}` and `{event}`. Start a name with `{mmdd}_` if folder rules should read the date from it. An existing file is never overwritten; a number is added.
- **Event templates** are for events that always run the same way. List the recordings once, each with its start relative to the event's or at a fixed time of day (such as 08:00, 09:20 and 11:45), then **Add event** with a date and time (or a weekly or monthly repeat) schedules them all. When every recording has a fixed time, a date is enough. A recording that directly follows another starts 5 seconds early (adjustable), so nothing is lost between them. In the list an event can be folded, renamed, switched on or off and deleted as one, and each of its recordings can still be edited alone. **Changing a template changes the events already added from it**, except for what you changed in them by hand, recordings already under way, and starts whose new time has passed.
- **Names:** a recording can have a name of its own, shown in the list instead of the file name.
- One Take is started a minute early and begins on the second. If you put the computer to sleep in that last minute, it is woken again shortly before the start. If the computer was off or asleep, a recording whose time is not over yet records the rest of it; otherwise it is listed as missed under **Recent**. After a full shutdown, a Mac and cron do not catch up by themselves.
- Stay signed in, as recording needs your session. A computer that is switched off is not started.
- Delete your schedules before uninstalling One Take; the uninstaller does not remove the system's entries.

**Waking the computer from sleep**

| System | What it needs |
| --- | --- |
| Windows | Nothing, if the power plan allows wake timers (Control Panel → Power Options → Sleep). |
| Linux, systemd 254 or newer | Usually nothing. |
| Linux, older systemd | A one-time setup with `sudo`, then a restart. |
| Linux without systemd | Not possible; leave the computer awake. |
| macOS | A one-time setup with `sudo`. |

Where the setup is needed, One Take says so each time you schedule something, and **Set up waking** does it after asking for an administrator's password (the same command can be copied to a terminal). On Linux it adds `/etc/systemd/system/user@.service.d/one-take-wake.conf`, which lets users' timers wake the computer. On a Mac it adds `/etc/sudoers.d/one-take`, which lets your user set and cancel wake times with `pmset`, and nothing else, without a password. Delete the file to undo it.

#### Recording from the command line

The desktop app can start and stop recordings from a terminal or a script, for example a scheduled recording:

```sh
one-take --record --dir ~/Recordings --name "Sunday service" --duration 1h30m
one-take --record --dir ~/Recordings --name Stage --input Scarlett     # until stopped
one-take --record --dir ~/Recordings --name Room --input "USB Mic"     # a second one, at the same time
one-take --stop --name Stage                                           # stops only Stage.wav
one-take --stop                                                        # stops all
```

- `--record` opens One Take (or uses the one that is running) and starts recording at once, in a window as usual: waveform, meter and **Stop** button. It uses an empty window (no file open, nothing recording) if there is one, else it opens a new one. So a second `--record` while one runs starts a second recording beside it, and a window with a file or a recording in it is never taken over.
- `--dir`: the folder for the WAV, the current folder if left out. It is made if it does not exist.
- `--name`: the file name, `.wav` added if missing. Left out, it is today's `MMDD_` and the last recording's name, as in the Record dialog. An existing file is never overwritten: the recording becomes `Sunday service (2).wav` instead.
- `--duration`: stop by itself after `90` (seconds), `90s`, `45m`, `2h`, `1h30m`, `1:30` (minutes:seconds) or `1:30:00`. The file is exactly that long, as with **Length** in the Record dialog. Without it, the recording runs until **Stop** or `one-take --stop`.
- `--stop-on-silence`: also stop when the input stays digitally silent, as the **Stop on digital silence** switch in the Record dialog does, using the level and time from **Settings → Recording**. With `--duration`, whichever comes first.
- `--input`: the audio input whose name contains this text (any case); left out, the one used last. If none matches, the message lists the inputs there are.
- `--stop` stops every recording; `--stop --name Stage` only `Stage.wav` (and a `Stage (2).wav` that got a number). Each window's **Stop** button stops its own.
- What happens is shown in the window and printed in the terminal that started One Take (`Recording to …`, `Recording saved: …`). Wrong options print the usage and exit with code 2; `--stop` exits with code 1 when One Take is not running. `one-take --help` lists the options.
- The command is `one-take` with the .deb and the Arch package, the AppImage's path for the AppImage, `"%LOCALAPPDATA%\Programs\One Take\One Take.exe"` on Windows (or the folder chosen when installing; the portable .exe's path for that one) and `"/Applications/One Take.app/Contents/MacOS/One Take"` on a Mac. On Windows the commands work, but nothing is printed in the console, as One Take is a windowed app there.
- **Windows Task Scheduler and network drives:** a mapped network drive or an rclone mount exists only for the sign-in it was made in. If the task runs with **Run with highest privileges** (or as another user) and the drive does not, One Take cannot see the drive, even though File Explorer shows it: recording, export and **Show in folder** then say that the drive is not available to One Take. Untick that option if the task does not need administrator rights. Otherwise, make the drive available to every sign-in, for example by running the rclone mount as the `SYSTEM` account, or use a `\\server\share` path instead of the drive letter. Then close every One Take window: the app that the task started keeps running as long as any of its windows is open, and windows opened later belong to it.

#### Several windows: files and recordings

**New window** (Ctrl+N) opens another window, each with its own file, recording, edits and export. So you can work on several files side by side, record two inputs at once, or cut yesterday's recording while today's runs.

- **Open** (Ctrl+O) takes several files at once: the first replaces this window's file, each other one opens in a window of its own. **Open in new window** (Ctrl+Shift+O) opens every file chosen in a new window and leaves this one as it is. Dropping several WAVs on a window works like **Open**; while that window records or exports, all of them go to new windows.
- Starting One Take again while it runs gives you an empty window: from the menu, with a middle click on its taskbar icon, with **New window** in the launcher's right-click menu (on Windows the taskbar's jump list, on a Mac the Dock menu), or `one-take --new-window`. If an empty window is open already, that one comes forward instead of another one opening.
- Files opened from outside (the file manager, dropped on the app's icon, `one-take a.wav b.wav`) each get a window of their own. An empty window is used first; a file that is open in another window is never replaced.
- In the web versions, the extra files open in new browser tabs (the browser may ask once to allow pop-ups).
 Each recording is kept safe on its own: shutting down finishes all of them, and after a crash all cut-off files are repaired. A WAV that is already open in one window is brought to the front instead of being opened twice. Settings and shortcuts saved in one window apply to the others at once (a new language from their next start). An update restarts the app only when no window is recording, exporting or holding unsaved edits.

##### Inputs 3–4 of the same interface (Linux)

Each recording takes two channels from one input, the most the app's audio engine (Chromium) delivers from a device. To record inputs 1–2 and 3–4 of one interface at the same time, PipeWire can offer each pair as an input of its own. Both come from the same interface clock, so they stay in step; they start a few milliseconds apart. This setup was checked on a Scarlett 4i4 (4th gen):

1. Give the card an input profile with all its channels. With **pavucontrol** (Configuration tab) or in a terminal:

   ```sh
   pactl set-card-profile alsa_card.usb-Focusrite_Scarlett_4i4_4th_Gen_<serial>-00 output:analog-surround-21+input:analog-surround-51
   ```

   `pactl list cards short` shows the card's name. Only the input half changes; keep the output part you use now. WirePlumber remembers the profile.
2. Save this as `~/.config/pipewire/pipewire.conf.d/one-take-inputs.conf`, with your input's name from `pactl list sources short`:

   ```
   context.modules = [
       { name = libpipewire-module-loopback
         args = {
             node.description = "Scarlett Inputs 1-2"
             capture.props = { node.name = "capture.scarlett_in_1_2" target.object = "<your input>.analog-surround-51"
                               audio.position = [ FL FR ] stream.dont-remix = true node.passive = true }
             playback.props = { node.name = "scarlett_in_1_2" node.description = "Scarlett Inputs 1-2"
                                media.class = "Audio/Source" audio.position = [ FL FR ] } } }
       { name = libpipewire-module-loopback
         args = {
             node.description = "Scarlett Inputs 3-4"
             capture.props = { node.name = "capture.scarlett_in_3_4" target.object = "<your input>.analog-surround-51"
                               audio.position = [ FC LFE ] stream.dont-remix = true node.passive = true }
             playback.props = { node.name = "scarlett_in_3_4" node.description = "Scarlett Inputs 3-4"
                                media.class = "Audio/Source" audio.position = [ FL FR ] } } }
   ]
   ```

3. Restart PipeWire (`systemctl --user restart pipewire pipewire-pulse wireplumber`) and record each pair in its own window:

   ```sh
   one-take --record --name Stage --input "Inputs 1-2"
   one-take --record --name Room  --input "Inputs 3-4"
   ```

On the 4i4 the six channels are, in this order: input 1 (FL), input 2 (FR), loopback 1–2 (RL, RR: what plays on outputs 1–2), input 3 (FC) and input 4 (LFE). That is why inputs 3–4 are `FC LFE` above, and why the 4.1 profile (five channels) has no input 4. Other interfaces order them differently. To find out, play something into one input at a time and record the full input, for example `parecord --device=<your input> --channels=6 --channel-map=front-left,front-right,rear-left,rear-right,front-center,lfe test.wav`, then open `test.wav` in an editor that shows each channel (such as Audacity) and see which one moves. Name the channel map to match the input, or PipeWire reorders the channels to its default. `stream.dont-remix = true` keeps the other channels from being mixed into a pair. To undo, delete the file, restart PipeWire and set the old profile again.

### Mouse

| Action | How |
| --- | --- |
| Move the playhead | Click the ruler or the waveform |
| Resize a segment or cut | Drag its edge (it snaps to the playhead and other edges; hold **Alt** to stop snapping) |
| Move a segment or cut | Drag its bar in the top or bottom lane |
| Zoom | Mouse wheel over the waveform or the overview |
| Scroll | Shift + wheel, middle-drag, drag the overview, or drag the waveform with the Select tool |
| More options | Right-click a segment, a cut, or empty space |
| Rename a segment | Double-click it |

### Keyboard

These are the defaults. You can change any of them in **Settings → Keyboard shortcuts**: click **+** next to a command and press the keys you want.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| P | Play the selected segment, or the audio around the selected cut |
| Shift+P / Alt+P | Play the start (fade-in) or the end (fade-out) of the segment |
| I / O | Mark a segment's start / end at the playhead |
| Shift+I / Shift+O | Move the selected segment's start / end to the playhead |
| X | Mark a cut's start, then its end |
| Alt+← / Alt+→ | Nudge the selected start by 10 ms (add Shift to nudge the end) |
| ← / → | Playhead ±1 s (add Shift for ±10 s) |
| Ctrl+← / Ctrl+→ | Playhead to the previous / next segment or cut edge |
| Home / End | Playhead to the start / end of the file |
| Shift+Home / Shift+End | Playhead to the start / end of the selection |
| Ctrl+Home / Ctrl+End | Playhead to the start / end of the segment it's inside |
| C | Center the view on the playhead |
| Page Up / Page Down | Scroll one screen left / right |
| ↑ / ↓, Tab / Shift+Tab | Previous / next segment |
| Enter / F2 | Rename the selected segment (puts the cursor in its name) |
| F6 / Shift+F6 | Move between the waveform, the toolbar and the file list |
| ? | Show all keyboard shortcuts |
| + / − / F / Z | Zoom in / out / whole file / selection |
| 1 / 2 / 3 | Select / Segment / Cut tool |
| K | Skip cuts while playing (on by default) |
| Delete | Delete the selection |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+S / Ctrl+E / Ctrl+O | Save / export / open |
| Ctrl+R | Record a new WAV |
| Ctrl+N | New window (for a second recording or file) |
| Ctrl+Shift+O | Open WAVs, each in a new window |
| L | While recording: follow the live point or not |

## Settings

Settings are split into pages: **Interface**, **Fades & export**, **Equalizer**, **Folders**, **Keyboard shortcuts** and **App** (updates, the settings file and About).

- **Language:** English, Deutsch (German), Español (Spanish), Français (French), Magyar (Hungarian) or Српски (Serbian, in Cyrillic). "System language" follows your operating system. Switching reloads the window; your open file and unsaved edits are kept, but undo history starts fresh.
- **Theme:** dark, light, or **System** (the default), which follows your operating system's light or dark mode, also when it changes while the app is open. A choice shows at once; **Cancel** goes back to the saved theme.
- **Accent color:** the color of buttons, selections and highlights: blue (the default), teal, green, purple, pink, orange or red, each a little darker in the light theme, or any color of your own with **Custom**. Text on accent-colored buttons is white or dark, whichever reads better, and accent-colored text is shaded just enough to stay readable.
- **Fade-in / fade-out:** length and curve. The defaults are 0.5 s linear in and 2 s exponential out.
- **"100%" peak level:** −1 dBFS by default, because MP3 encoding can overshoot by a fraction of a dB. Settings saved by versions before 2.5.0 keep their value (0 dBFS before); set it here to change it.
- **Crossfade at cuts:** 10 ms by default.
- **Equalizer:** off by default, and the same for every file. Each band has a type (high-pass, low shelf, bell, notch, high shelf or low-pass), a frequency (20 Hz–20 kHz), a gain (±24 dB; not used by high-pass, low-pass and notch) and a Q, and each can be switched off on its own. On the graph, drag a dot to set frequency and gain, scroll over it to change Q, drag out of the curve or double-click empty space to add a band, and double-click a dot to remove it. With the graph focused, Tab picks a band, the arrow keys move it, `+` and `−` change Q and Delete removes it. Bands stay in order of frequency and a dot cannot be dragged past its neighbours; each type has its own color. Editing a band turns the equalizer on, and it starts with four flat bands (100 Hz and 8 kHz shelves, bells at 400 Hz and 2.5 kHz). It is heard in playback and applied in every export, after the cuts are joined and before the fades, so the "100%" level is measured on the equalized audio. A change takes effect in playback once you press **Save**.
- **File list:** show each file's start and end time for typing exact times (hidden by default; the edges can always be dragged on the timeline).
- **Fade boundary line:** dotted, dashed or dash-dotted marker where a fade reaches full volume.
- **Folder rules:** for a folder and its subfolders, the start of filenames (`{nn}`, `{n}`, `{date}`, `{type}`, `{ampm}`; click a part to insert it, and an example name shows the result), the `{type}` options, and default volume and bitrate. The deepest matching rule wins; a setting a rule leaves unset comes from a parent folder's rule.
- **Folder for each recording:** a rule can also name a folder made inside it for every recording, such as `{date}_{ampm}_{Venue}`. Parts: `{date}` (261030), `{year}`, `{yy}`, `{month}`, `{day}`, `{weekday}`, `{time}` (1905), `{hour}`, `{hour12}`, `{minute}`, and `{ampm}` with your own text for before and after noon (the same texts are used for `{ampm}` in file names). Any other name in braces, like `{Venue}`, is a field you fill in. When you open a WAV that has no session yet, One Take asks which rule folders its files go to. For each one you can make a new folder (the recording's start time comes from the file and can be corrected), reuse an earlier one, or put the files straight into the rule's folder. **No folder** keeps them next to the WAV. A new folder is created when the first file is exported into it. Later, the settings button next to a rule folder in the folder list opens the same choices again: another folder inside the rule's folder, its fields, and before/after noon (which `{ampm}` in file names uses too).
- **Volume and bitrate presets:** the buttons each file offers. Volume is 1–100% or **Original** (no maximization: the level stays as recorded); bitrates are the ones an MP3 can have.
- **Files use:** the peak target and bitrate for files that no folder rule covers.
- **Updates:** look for a new version when the app starts, or check now (see [Updates](#updates)).
- **Settings file:** **Export settings…** saves the parts you tick (language, theme, file list, fades, folder rules, export options including the equalizer, last recording, updates, keyboard shortcuts, event templates, scheduled recordings) to a JSON file, and **Import settings…** loads them on another computer or from a backup. On import you choose which parts to replace; parts the file does not have are greyed out, and everything you leave unticked stays as it is. Event templates and scheduled recordings are added to yours; one you already have is replaced. Scheduled recordings are not ticked on import, as two computers with the same schedule both record. One-off recordings whose time has passed are left out, and One Take lists the ones whose folder or input is not on this computer.

Settings are stored in `%APPDATA%\One Take` on Windows, `~/Library/Application Support/One Take` on macOS and `~/.config/One Take` on Linux. The server version keeps them in its `/config` folder, and the browser-only version in the browser's storage for the site. Versions from before the rename called the app Studio Audio Editor; its settings and sessions folders are moved to the new names on the first start.

## How export works

Each output file is rendered from the untouched WAV in two ffmpeg passes (ffmpeg reads the samples directly, without trusting the WAV header's length, so a file that is still being recorded exports the same way):

1. Trim the segment, remove the cuts, join the pieces with short crossfades, apply the equalizer (when it is on) and the fades. Then **measure the peak** of that finished audio.
2. Run the same chain again with the gain that brings the peak to its target, and encode to MP3.

Because the peak is measured after cuts and fades, a cut-out cough can't hold the level down. Files are written as `.part` first and renamed when complete.

## Web versions

Both web versions run in Docker and are used from a browser. Every release publishes both images to `ghcr.io`, tagged with the version and `latest`, for amd64 and arm64.

### Server version

`ghcr.io/feaxr/onetake` runs One Take on a server. The container holds the same editor, export and recording code as the desktop app, and works on files in a folder on the server. To keep the audio on your own computer instead, use the [browser-only version](#browser-only-version).

```bash
docker run -d --name one-take -p 8080:8080 -v ~/OneTake:/data -v one-take-config:/config -e ONETAKE_PASSWORD=choose-one ghcr.io/feaxr/onetake:latest
```

Then open `http://<server>:8080`. With Docker Compose (or **Install via YAML** on TrueNAS):

```yaml
services:
  one-take:
    image: ghcr.io/feaxr/onetake:latest
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      ONETAKE_PASSWORD: "choose-one"
    volumes:
      - ./OneTake:/data
      - ./one-take-config:/config
```

To build the image yourself instead: `docker build -t one-take .`

- **`/data`** holds the WAVs and the exported MP3s. **Open** and the folder buttons browse this folder on the server. **Upload WAV…** in the Open dialog, or dropping a WAV on the window, sends a file from your computer (dropped files go to `/data/Uploads`). **Show in folder** lists the folder with download links.
- **`/config`** holds settings, sessions and the waveform cache.
- The app runs as the image's `node` user (uid 1000). If the folder you mount belongs to someone else, add `--user $(id -u):$(id -g)`.

| Variable | Default | |
| --- | --- | --- |
| `ONETAKE_PASSWORD` | none | When set, the browser asks for it (any user name). Set it whenever the port can be reached by others. |
| `PORT` | `8080` | Port the server listens on |
| `ONETAKE_TLS_CERT`, `ONETAKE_TLS_KEY` | none | Paths to a certificate and key, to serve HTTPS directly instead of through a reverse proxy |
| `ONETAKE_DATA_DIR`, `ONETAKE_CONFIG_DIR` | `/data`, `/config` | The two folders above |

**Recording** works in the browser, from the audio inputs of the computer the browser runs on. Browsers allow this only on a secure page, so open the app over HTTPS (behind a reverse proxy such as Caddy or Traefik, or with the TLS variables), or as `http://localhost:8080` on the server itself. Samples are sent to the server as they arrive. A recording is finished properly when you stop it, close the tab, or stop the container.

The server is meant for one person at a time: like the desktop app, it has one open file, one recording and one export. Updates are not installed by the app. The status bar says when a new version is out, and you update by pulling the new image (or rebuilding it).

To run the server without Docker, use `npm run serve` (data in `./data`, unless `ONETAKE_DATA_DIR` says otherwise).

### Browser-only version

`ghcr.io/feaxr/onetake-browser` runs everything inside the browser. The container only serves the page. Opening a WAV, the waveform, playback, recording and the MP3 export all happen on the computer the browser runs on, and no audio, settings or sessions are sent to the server. The page's content security policy lets it contact nothing else except GitHub's release list for the update check, which can be switched off in Settings. After the first visit the page also opens without a connection to the server. Several people can use one container, each with their own files.

```bash
docker run -d --name one-take-browser -p 8080:8080 ghcr.io/feaxr/onetake-browser:latest
```

To build it yourself: `docker build --target browser -t one-take-browser .` It needs no volumes. `ONETAKE_PASSWORD`, `PORT` and the TLS variables work as in the table above.

Browsers keep files only for pages on a secure connection, so open it over HTTPS (behind a reverse proxy, or with the TLS variables), or as `http://localhost:8080` on the computer that runs the container. Where the files go depends on the browser:

- **Chrome and Edge** can use folders on the computer. **Add a folder from this computer…** in the Open and folder dialogs gives One Take a folder, such as the one your recordings are in. WAVs are opened where they are, and MP3s and recordings are written straight into it. After a browser restart, the browser asks once more before One Take may use it again.
- **Every browser** (Firefox, Safari, and Chromium-based browsers that switch folder access off, such as Brave) has the browser's own storage for this site, shown as the **One Take** folder. A WAV opened from elsewhere, or dropped on the window, is copied into `One Take/Imported` first. Exported MP3s and recordings stay there until you download them: **Show in folder** lists the files, and clicking one downloads it. The × next to a file deletes it.

A recording into a folder on the computer is written to the browser's storage while it runs, and copied into the folder when it stops. A recording that is cut off (by closing the tab, for example) stays in `One Take/Recordings in progress`.

The export gives the same audio as the desktop app's: the same trims, crossfades, equalizer, fade curves and normalization, computed in the page (the tests compare it with ffmpeg's sample by sample), and encoded with the same LAME encoder, compiled to WebAssembly. A file that is cancelled or fails is never left half-written.

Run it without Docker with `npm run serve:browser`.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev        # Vite dev server + Electron (UI hot-reloads)
npm test           # unit tests, and export tests against ffmpeg
npm run typecheck
npm run dist       # installers for the current OS, in release/
npm run icon       # re-render build/icon.png and build/icon.ico from build/icon.svg
```

`npm run dist` builds for the system it runs on: the installer and portable .exe on Windows, the .dmg on macOS, the AppImage and .deb on Linux.

### Automatic builds and releases

[GitHub Actions](.github/workflows/build.yml) builds and tests the app on Windows, macOS and Linux for every push and pull request. To publish a release, bump `version` in `package.json`, commit, then push a matching tag. The workflow attaches the five downloads to a new GitHub release, together with the `latest*.yml` and `.blockmap` files that installed copies use to update themselves, and pushes the Docker image to `ghcr.io`. A manual run of the workflow with **Publish the Docker image** ticked pushes the image alone:

```bash
git tag v1.0.0
```

```bash
git push origin v1.0.0
```

After the release, the workflow also writes the package-manager files with [scripts/package-manifests.mjs](scripts/package-manifests.mjs) and publishes them:

- **Scoop:** `bucket/one-take.json` is updated and committed to the default branch. This needs nothing set up.
- **Arch Linux:** `packaging/aur/PKGBUILD` and `.SRCINFO` are updated and committed with the Scoop manifest. The same files are pushed to the AUR as `one-take-bin`, which creates the package on the first push. That needs an [AUR account](https://aur.archlinux.org/register) with an SSH public key, and the matching private key as the repository secret `AUR_SSH_KEY`.
- **winget:** a pull request to [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) is opened from a fork under your account. It appears in winget once Microsoft's checks pass and a moderator approves it. A new package can wait a few weeks for a moderator; later versions usually go through without one. This needs a classic GitHub token with the `public_repo` scope as the repository secret `WINGET_TOKEN`.

Without its secret, the AUR or winget step is skipped.

Installed copies look for releases in the repository named under `build.publish` in `package.json`, so a fork that publishes its own releases only changes it there. If that repository is private, put a GitHub token that can read it in a file called `update-token` in the app's settings folder (`%APPDATA%\One Take` on Windows, `~/Library/Application Support/One Take` on macOS, `~/.config/One Take` on Linux) on each computer. The token is read when the app starts and is never built into the app.

### Project layout

- `src/main/`: Electron main process (WAV parsing, waveform scan and cache, ffmpeg export, reading samples for playback, writing recordings)
- `src/preload/`: the bridge between the UI and the main process (`window.studio`)
- `src/server/`, `src/web/`: the web build (Docker). The server does the main process's work over HTTP, and `src/web/` is the browser's `window.studio`, including the server file browser
- `src/browser/`: the browser-only build. Its `window.studio` keeps files in the browser's storage or in folders on the computer, settings and sessions in IndexedDB, and runs the waveform scan and the recording in web workers. `src/server/static.ts` serves it
- `src/shared/render.ts`, `src/shared/export.ts`: the export without ffmpeg (trim, crossfade, equalizer, fades, gain, then LAME), used by the browser-only build
- `src/shared/eq.ts`: the equalizer's filters (one set of biquad maths for the browser export and playback, and the matching ffmpeg filters for the desktop export)
- `bucket/`, `packaging/aur/`: the Scoop manifest and the Arch package, written by the release workflow
- `scripts/package-manifests.mjs`: writes the AUR, Scoop and winget files for a release
- `src/renderer/`: the UI (canvas timeline and overview, output list, commands and shortcuts)
- `src/shared/`: types, time formatting, cut/segment planning, filename validation and the command line (`cli.ts`)
- `src/shared/i18n/`: translations. `en.ts` is the master list of texts. To add a language, copy `hu.ts`, translate it, and register it in `index.ts`. The type checker reports any missing text, and a test checks that placeholders match.

### Contributing

Issues and pull requests are welcome. Please run `npm run typecheck` and `npm test` before opening a pull request. CI runs both on Windows and Linux.

## License

[MIT](LICENSE) © [Fixr](https://github.com/FeaXR)

The app bundles a static build of [FFmpeg](https://ffmpeg.org/) through [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static). FFmpeg is licensed under the GPL v3, and its license and source reference ship with the app (`resources/app.asar.unpacked/node_modules/ffmpeg-static/`). It runs as a separate program, and the MIT license above covers only One Take's own code.
