# CONTROL Guided (test version)

A modified version of [OpenBuilds CONTROL](https://github.com/OpenBuilds/OpenBuilds-CONTROL), with guided steps and checks for people who want to be sure before they cut. It is **not an official OpenBuilds release**, and OpenBuilds does not support it.

Made for the OpenBuilds LEAD 1515 with a BlackBox X32 (grblHAL), the OpenBuilds XYZ Probe Plus and Interface. So far it has only been tried in a simulator, not on a real machine. **Run it with the spindle off first, with your hand near the power switch.** Other machines and probes are untested.

## What it adds

- Check my Job: shows where a job cuts, checks that it fits, and traces its outline in the air
- Probe Prep, Bit Change and Resume Job as guided steps, with optional check holes to see if the stock moved
- Warnings for marked clamps, and for cuts that are too deep or too fast
- Checks for lost steps, a level bed, a square spindle and a square gantry
- Send to Interface: puts a job and its trace on the USB flash drive

## Download

Get the newest installer from [Releases](https://github.com/JasonTiraDev/OpenBuilds-CONTROL/releases). It installs next to the official OpenBuilds CONTROL. Only one of the two can be connected to the machine at a time.

The installers are not signed, so Windows and macOS warn about an unknown developer:

- **Windows:** choose *More info*, then *Run anyway*.
- **Mac:** try to open it once, then go to *System Settings > Privacy & Security* and choose *Open Anyway*.

## Development

`npm ci`, `npm test`, and `npm run run-local` to start it. Every push to `master` builds the Windows and Mac installers and puts them under Releases as a test version.

## License

The same as OpenBuilds CONTROL. See LICENSE.

![Screenshot](https://raw.githubusercontent.com/OpenBuilds/OpenBuilds-CONTROL/master/docs/control.PNG)
