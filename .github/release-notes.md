**Guided CNC: an unofficial test version, shared as it is.** Based on [Groove Control](https://github.com/ivomirb/GrooveControl) by Ivo Beltchev (GPL-3.0). It is not made or supported by its developer or by OpenBuilds, so please don't report problems with it to them.

**What is new in this version:** what happens when a job stops early.

- **Router off after an alarm, Stop, Abort or Disconnect.** The firmware in some BlackBox X32 controllers (grblHAL for ESP32, driver version 230501) leaves the router's relay on after these, while it reports the router as off. Guided CNC now switches it off on that firmware, if the controller had reported it running. It also offers to change `$9`, so that the controller does it by itself.
- **A clear warning** after an alarm with the router on. No app can see if the router really stopped, so look and listen, and use its own switch if it still runs.
- **A stopped job says "Job Stopped"**, no longer "Job Complete".
- **Home again first:** after an alarm that can cost the machine its place, the checklist before the next run asks you to home it.
- **Jobs without a speed:** with the new `$9`, a job that starts the router without a speed would leave it off. The checklist warns about that.

**Since test version 3:**

- **Surfacing / Flattening Wizard:** the bit slopes into the wood at the start of every pass, and no longer goes straight down. Make surfacing jobs again that come from test version 4 or older.
- **Jogging:** Continuous Jog stops if the window goes to the background, freezes or loses its connection while the button is down.
- **Moves from elsewhere:** the app warns once if the machine moves without a command from it, for example from a pendant.
- **Connection lost during a job:** a clear warning that the router may still be running. The computer also stays awake while a machine is connected.
- **Settings:** if some of the controller's settings did not arrive, the app reads them again. Until the list is complete, it holds back the checks and backups that need it.
- **Bed level:** each side has its own distance from the ends of the travel, and you can click points on the map to skip them.
- **Dark mode** follows the computer, unless you pick a theme under *Settings*.

**The new parts were tried on a simulated machine only.** Earlier test versions, up to 5, have run on one BlackBox X32. For the first run, leave the router off and the bed clear, and keep your hand near the power switch.

**Guided tools in it:** Check Job (with clamps, speed and depth, and a checklist before each run), Probe Prep, Bit Change, Resume Job, slip check, check holes, and checks for a level bed, a square spindle and a square gantry. Check Job has its own button. The rest is under *Wizards & Tools*.

- **Mac with an Apple chip:** `Guided-CNC-Mac-arm64-….dmg`
- **Mac with an Intel chip:** `Guided-CNC-Mac-x64-….dmg`
- **Windows:** `Guided-CNC-Windows-….exe`. If Windows warns about an unknown publisher, choose *More info*, then *Run anyway*.
- **Ubuntu (64-bit PC):** `Guided-CNC-Ubuntu-….deb`. In a terminal: `sudo apt install ./Guided-CNC-Ubuntu-*.deb`, in the folder of the download. If the controller was plugged in already, unplug its USB cable once after installing, so that the app may use it.

If a Mac refuses to open it, choose *System Settings > Privacy & Security > Open Anyway*.

It installs next to CONTROL and Groove Control, with its own settings. Only one of them can be connected to the machine at a time.
