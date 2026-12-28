# Test report, version 1.4.0

Tested 27 December 2026 on Windows 11 Pro x64, GTX 1660 Ti, driver 621.47, i5-9400F.

## Passed

| Area | Checked |
|---|---|
| Installer (1.1.0, script unchanged since) | Tested silently with a build that uses the same script but a separate app ID and shortcut name. Upgrading from the 1.0.0 style installer, reinstalling and uninstalling in a folder that also holds other files: all of those files survived. Upgrading in place. Upgrading while the program file is locked: stops and deletes nothing |
| Packaged app | The full window test ran against the packaged 1.4.0 `.exe`, with no window errors |
| Portable app | Starts, creates its data and closes normally |
| Splitting | A two-hour video at 60 seconds gives 120 clips. Manual cuts, undo, redo, exact times, reorder and renumber |
| Design | Top and bottom images, shared and per-clip designs, templates, numbering format, dragging text |
| Editing | Real renders checked for speed (0.25× to 4×, pitch kept), rotate, flip, crop, colors, picture and sound fades, volume, looping music and joined video (NVENC and CPU) |
| Timeline | Every tool used with real mouse and keyboard input: split, razor, trim, reorder, copy, paste, delete, freeze, reverse, markers, transitions, volume and fade handles, music, text timing, zoom. Playback stayed at 60 frames a second with 121 clips. Reverse, freeze and transitions checked frame by frame in rendered files (NVENC and CPU) |
| Second video, voice and subtitles | Real renders checked frame by frame and by sound level: an added video running over a cut and through a transition, a half see-through one in front, a recording that turns other sound down, subtitle start and end frames. In the window: import, place, drag on the picture, trim, split, undo, ProRes with a preview copy, SRT and VTT, Sinhala text, typed subtitles, recording with a simulated microphone, automatic stop at the end. Camera and all other permissions stay blocked. A two-hour project with 120 clips and 2,300 subtitles played at 60 frames a second |
| Finding songs | A 20-minute test film with computer speech, noise and invented songs: all three songs of 1.5 to 3 minutes were found, with edges within 5 seconds. Speech, noise, engine hum and quiet background music were not listed. Deleting, undo, a new split without the songs, and a render across a deleted song were checked in the window |
| Upgrade of saved work | A 1.0.0 database opens with its clips intact, after an automatic backup |
| Preview and export | One frame of a clip with crop, flip, color, sticker and timed text compared: structural similarity 0.988. Without edits, in 1.0.0: 0.994. With an added video or subtitles (1.3.0, compared at a small 241-pixel preview size): 0.96 |
| Full batch (1.0.0) | All 120 clips of the two-hour video (1080p source, default design with part numbers, no images) rendered from the installed app in 16 minutes. Every file is 1080 × 1920 H.264 with AAC sound, 7200.13 seconds in total |
| Rendering | NVENC batch, CPU fallback, one failed clip, cancel, crash recovery. Frame-exact cuts, colors, audio, source unchanged. 4K, HEVC 10-bit, HDR, SD, rotated, Unicode paths |
| Saving | Reopening gives the same project. Work survives a forced kill |
| Publishing | All four platforms against a mock server: upload, retry, resume, expired sign-in, no double posts. In the app: confirmation, honest failure, later parts paused |
| Package | No keys, tokens, email address or personal paths found in the app bundle |

Automated tests: 88 of 88 passed.

The 120-clip batch was not repeated for later versions.

## Not tested

- **Real posts to YouTube, Facebook, Instagram or TikTok.** This needs your own developer apps, sign-in and, for some uses, platform approval. Connection problems may appear on first use.
- TikTok's official pages could not be read during development, so its token, disconnect and upload-chunk details are unconfirmed. For Meta, the localhost redirect address and post links are unconfirmed.
- Windows 10, and the GTX 1660 Super named in the specification. This PC has a GTX 1660 Ti.
- Clicking through the installer's own pages, and running the final 1.4.0 setup file itself. Its contents passed an integrity check.
- Finding songs in a real film. Real songs are more varied than the invented ones, so expect some misses and some wrong hits.
- Recording with a real microphone. The recorder was tested with a simulated one.
- Listening to sound edits by ear. Levels and pitch were measured.
- A clean PC. All tests ran on the development PC.

## Known limits

- One main source video per project. Added videos go on top of it and cannot be cropped, rotated, sped up or colored.
- An added video or recording stays with the clips it covers. After reordering clips, check its place.
- Subtitles are part of the picture. There is no separate subtitle file, and speech is not turned into text automatically.
- Songs are found by sound alone. Loud background music can look like a song, and a song with long spoken parts can be split or missed.
- Reversed clips preview silently and less smoothly. The rendered file has reversed picture and sound.
- Transitions apply only to one joined video.
- The installer is unsigned, so SmartScreen may warn.
- Image, text and most composition work runs on the CPU. NVIDIA hardware does decoding and encoding, and also scaling for some sources above 1080p.
