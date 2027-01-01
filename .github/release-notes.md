**Guided CNC: an unofficial test version, shared as it is.** Based on [Groove Control](https://github.com/ivomirb/GrooveControl) by Ivo Beltchev (GPL-3.0). It is not made or supported by its developer or by OpenBuilds, so please don't report problems with it to them.

**What is new in this version:** the Surfacing / Flattening Wizard eases the bit into the wood. It used to push the bit straight down at the start of every pass and twice more for the framing, which can jam a surfacing bit, because most have no cutting edge in the middle. Now each pass starts 1 mm above the wood and slopes down along the first row, and the bit stays down until the pass is done. **Make surfacing jobs again with the wizard:** files from an earlier version still go straight down.

**Since test version 3:**

- **Jogging:** Continuous Jog stops if the window goes to the background, freezes or loses its connection while the button is down.
- **Moves from elsewhere:** the app warns once if the machine moves without a command from it, for example from a pendant.
- **Connection lost during a job:** a clear warning that the router may still be running. The computer also stays awake while a machine is connected.
- **Settings:** if some of the controller's settings did not arrive, the app reads them again. Until the list is complete, it holds back the checks and backups that need it.
- **Bed level:** each side has its own distance from the ends of the travel, and you can click points on the map to skip them.
- **Dark mode** follows the computer, unless you pick a theme under *Settings*.

**The new parts were tried on a simulated machine only.** Test version 2 has run on one BlackBox X32. For the first run, leave the router off and the bed clear, and keep your hand near the power switch.

**Guided tools in it:** Check Job (with clamps, speed and depth, and a checklist before each run), Probe Prep, Bit Change, Resume Job, slip check, check holes, and checks for a level bed, a square spindle and a square gantry. Check Job has its own button. The rest is under *Wizards & Tools*.

- **Mac with an Apple chip:** `Guided-CNC-Mac-arm64-….dmg`
- **Mac with an Intel chip:** `Guided-CNC-Mac-x64-….dmg`
- **Windows:** `Guided-CNC-Windows-….exe`. If Windows warns about an unknown publisher, choose *More info*, then *Run anyway*.
- **Ubuntu (64-bit PC):** `Guided-CNC-Ubuntu-….deb`. In a terminal: `sudo apt install ./Guided-CNC-Ubuntu-*.deb`, in the folder of the download. If the controller was plugged in already, unplug its USB cable once after installing, so that the app may use it. The Ubuntu version has not been tried with a real machine.

If a Mac refuses to open it, choose *System Settings > Privacy & Security > Open Anyway*.

It installs next to CONTROL and Groove Control, with its own settings. Only one of them can be connected to the machine at a time.
