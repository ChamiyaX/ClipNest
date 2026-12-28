# ClipNest 1.4.0

Developed by Chamidu Rathnayake, [HelaCode](https://helacode.lk/). Support: support@helacode.lk

Splits long 16:9 videos into 9:16 clips, adds top and bottom images and part numbers, renders them in batches and publishes them through official platform APIs. Everything runs on this PC.

![The ClipNest editor with a second video in the corner of a 9:16 clip](docs/screenshots/editor.png)

## Install

Download `ClipNest-Setup-1.4.0.exe` from the Releases page, run it and choose a folder. FFmpeg is included.

The installer is not code-signed, so Windows SmartScreen may show "Windows protected your PC". Choose **More info**, then **Run anyway**. Removing that warning needs a paid code-signing certificate.

`ClipNest-Portable-1.4.0.exe` runs without installing. It unpacks itself on each start, which took about 20 seconds in testing.

**If 1.0.0 is installed, do not uninstall it from Windows.** Its uninstaller deletes everything in the folder it was installed to, including files that are not part of ClipNest. Run the 1.4.0 installer instead: it removes only ClipNest's own files. From 1.1.0 on, uninstalling is safe too.

Projects, settings and encrypted sign-ins are stored in `%LOCALAPPDATA%\ClipNest`. Uninstalling keeps that folder. Delete it yourself to remove everything.

## Screenshots

| Design | Subtitles |
|---|---|
| ![Images and part number around the video](docs/screenshots/design.png) | ![Subtitles on the picture and in the list](docs/screenshots/subtitles.png) |
| **Songs** | **Render Queue** |
| ![Songs found in a video, one selected for deleting](docs/screenshots/songs.png) | ![Four clips being exported](docs/screenshots/queue.png) |

The video in these pictures was drawn for them.

## Use

1. **New project**, then choose a video.
2. **Editor**: split by duration, or add manual cuts.
   - **Picture**: looks, brightness, contrast, color, warmth, rotate, flip, crop and fades.
   - **Speed and sound**: 0.25× to 4× speed, volume, mute, fades and background music.
   - Edits belong to one clip. Copy and paste them, or apply them to all or selected clips.
   - Timeline **Edit** view: clips in play order with video, text, sound and music tracks. Drag to reorder, drag edges to trim, and use the round button between clips for a transition. **Full video** shows the whole source with its cuts.
   - The buttons at the top right of the Editor add things to the video. **Video on top** puts a second video over the first one: covering it, in a corner or full screen. Drag it on the picture to move it, and on the timeline to change when it plays.
   - **Subtitles** imports SRT and VTT files, or lets you type your own. They follow your cuts and speed changes. Times are from the full source video.
   - **Voice** records from the playhead while the video plays. Other sound is turned down while your voice plays.
   - **Songs** finds stretches of music by their sound, 1.5 to 3 minutes long unless you change it. Play them, correct their start and end, select the ones you want gone and delete them. Picture and sound are cut together, and a new automatic split leaves them out too. It can miss songs or list background music, so listen first.
   - The **Video** and **Finished** buttons above the timeline choose whether the preview shows the video alone or the whole 9:16 picture.
   - Transitions are used in one joined video, not in separate files. A freeze frame is a clip of its own.

   | Key | Action | Key | Action |
   |---|---|---|---|
   | C | Split at the playhead | Space, K | Play or pause |
   | B, V | Razor, select | J, L | Back or forward 5 seconds |
   | I, O | Trim start or end to the playhead | [ ] | Previous or next cut |
   | F | Freeze frame | Left, Right | One frame. With Shift, one second |
   | R | Play backwards | Alt+Left, Alt+Right | Move the clip |
   | T | Transition | Ctrl+C, Ctrl+V, Ctrl+D | Copy, paste, duplicate |
   | M | Marker | Z, +, - | Zoom. Also Ctrl+mouse wheel |
   | N | Snapping | Delete | Delete the clip |

3. **Design**: add the top and bottom images, and edit the part number and text. Add stickers or a logo, and choose when each layer appears. Use **This clip only** for one clip.
4. **Render clips**, as one file per clip or one joined video, then follow progress in **Render Queue**.
5. **Publish**: connect an account first. See [docs/PUBLISHING-SETUP.md](docs/PUBLISHING-SETUP.md).

A remainder shorter than half a second stays attached to the last clip. A longer one becomes its own clip.

## Build from source

Needs Windows x64, Node.js 24 or later, and FFmpeg (`winget install Gyan.FFmpeg`).

```powershell
npm ci
npm run prepare:ffmpeg
npm run dist
```

The results are written to `release\`. Other commands:

| Command | Purpose |
|---|---|
| `npm start` | Build and open the app |
| `npm test` | Unit, publishing (mock server) and real render tests |
| `npm run test:e2e` (also `timeline.mjs`, `tracks.mjs` and `songs.mjs` in `tests/e2e`) | Drive the real window. Set `WVS_E2E_DIR` to a folder with a two-hour `long.mp4`, a 40-second `short.mp4`, `song.wav`, `top.png` and `bottom.jpg` |

Set `WVS_DATA_DIR` to use a separate data folder.

The details in Settings > About come from `src/shared/brand.ts`. The logo is `build/icon.png`.

## Licenses

ClipNest is free software under GPL-3.0-or-later, see `LICENSE.txt`. If you give the app to other people, also offer them its source code.

`THIRD-PARTY-NOTICES.txt` is installed with the app. FFmpeg is a GPL version 3 build, run as a separate program. If you give the installer to other people, GPL terms apply to FFmpeg, including making its source available.

Test results and known limits: [docs/TEST-REPORT.md](docs/TEST-REPORT.md).
