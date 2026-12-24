# Smoke checklist — first run of the real app (0.2.0)

Logs: tray icon → right click → `Show logs` (`app.log`; `metrics.jsonl` while `Record diagnostics` is on).
"M" = macOS only, "W" = Windows only.

## First launch
- [ ] The popover opens by itself on Calibrate, next to the tray icon; the camera prompt appears; the preview is mirrored.
- [ ] Neutral posture is saved; `Save & Back` leads to Main; the pill says `Monitoring · 1.5s interval`.
- [ ] `app.log`: no `error` lines, no `csp:` lines. (M) no `webkit: no …` or `appkit: no …` lines.

## Tray and popover
- [ ] Left click opens and closes it; a click elsewhere closes it; it never reopens from the click that closed it.
- [ ] It fits its content in every view; the accordions neither clip nor leave a gap.
- [ ] While Calibrate or the stretch is open, a click elsewhere does not close it.
- [ ] The ring turns amber and red with the posture, grey when paused.
- [ ] (W) Starting the app again opens the popover; there is still one tray icon.

## Overlays
- [ ] Orb: all 6 positions; clicks go through it except on the orb itself; hovering shows two buttons; using them does not
      take the focus from the app you are typing in.
- [ ] Vignette: covers the screen edges only while slouching; clicks go through.
- [ ] (M) Notch: calm = bars beside the notch; slouching = a line of text below it.
- [ ] Toast: appears on a slouch, at most one per 3 minutes; the system may ask for permission at the first one.
- [ ] (M) Orb and notch stay visible over a full-screen app.
- [ ] (M) Close the popover with the tray icon: the app you were typing in takes the keys again at once.
- [ ] (W) Type in Notepad while moving the cursor on and off the orb, and click its buttons: Notepad keeps the focus.
- [ ] (W) Win+D and Alt+Tab: the overlays stay and are not listed. After Orb → Screen Edge Blur → Orb there is no
      PostureOrb button in the taskbar.
- [ ] Ambient Sound plays when switched on and again on a slouch with the popover closed.

## Posture
- [ ] Slouching turns the state within about 5 s; sitting up clears it within about 3 s.
- [ ] Stretch, step 1: tilting the head to the LEFT shoulder gives `Angle reached · hold`. If the right one does, `rollSign`
      is wrong.
- [ ] Leaving for 10 s shows `Away`; coming back resumes.

## Camera in the background
- [ ] Quit, start again, do not open the popover: the camera light comes on and slouching is noticed.
- [ ] Pause and resume from the tray menu with the popover closed: the camera light goes off and on.
- [ ] A call (or a voice recording) turns the camera off; it returns about 10 s after the end.
- [ ] Sleep for some minutes, wake up: monitoring goes on, no alert at once, no time credited for the gap.
- [ ] Unplug an external monitor or camera while in use; everything is back within 5 to 30 s.

## When the camera stalls
- [ ] If the picture freezes, the ring turns grey and the pill says `Camera off` within about 30 s, and `app.log` says why.

## Resources and exit
- [ ] CPU of all PostureOrb processes with a calm orb, popover closed: note it.
- [ ] Launch at Login works after a restart.
- [ ] `Quit` from the footer and from the tray: the process is gone, today's minutes are kept at the next start.
