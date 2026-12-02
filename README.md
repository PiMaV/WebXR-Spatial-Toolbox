# WebXR Spatial Toolbox

**[Launch the Quest 3 demo → q3.mess.engineering](https://q3.mess.engineering/)** · **[🎬 Watch it in action on Quest 3 (YouTube)](https://youtu.be/mRsKx-KSyAc)**

[![Multi-Object 6DoF AprilTag Tracking in WebXR — No Controllers, Just Hands | Quest 3](https://img.youtube.com/vi/mRsKx-KSyAc/maxresdefault.jpg)](https://youtu.be/mRsKx-KSyAc)

*Recorded on Meta Quest 3 (passthrough + hand tracking, zero controllers). Ready to try it yourself? Open [q3.mess.engineering](https://q3.mess.engineering/) in the Meta Quest Browser.*

**Track the object. Not the controller.** Attach a printed tag to a real object and move it across your table. Watch its trail hang in the room, measure between positions, or mark out a perimeter and see its edges light up as a forcefield. Runs in the Meta Quest Browser with hand tracking.

## Get your markers

| A4 · tags 350–352 | Tablet or e-ink · tags 370–372 |
|---|---|
| [![A4 calibration sheet](apriltag/print/sheet_A4_eb_mess_icu_en_full_pieces_preview.png)](https://q3.mess.engineering/apriltag/examples/target.html) | [![Tablet calibration sheet](apriltag/print/tablet_200x150mm_370_371_372_preview.png)](https://q3.mess.engineering/apriltag/examples/target.html?mode=tablet) |
| [Print the A4 sheet](https://q3.mess.engineering/apriltag/print/sheet_A4_eb_mess_icu_en_full_pieces_print.pdf) · [Show on screen](https://q3.mess.engineering/apriltag/examples/target.html) | [Print the tablet sheet](https://q3.mess.engineering/apriltag/print/tablet_200x150mm_370_371_372.pdf) · [Show on tablet](https://q3.mess.engineering/apriltag/examples/target.html?mode=tablet) |

1. Choose one sheet. Print at **100% scale**, or size the on-screen target with a bank card. Lay the L-angle flat on your table.
2. Open **[q3.mess.engineering](https://q3.mess.engineering/)** on your Quest 3, select **Enter AR** and look at the L to calibrate.
3. Pick up a loose tag and move it. Use **Scan** to track objects and **Measure** to explore their positions. [Controls](docs/controls.md)

## How the tracking works

The toolbox uses WebXR-AprilTag for metric poses and calibration. [Tracking library](https://github.com/PiMaV/WebXR-AprilTag) · [Minimal example](https://pimav.github.io/WebXR-AprilTag/examples/minimal.html) · [Technical papers](https://pimav.github.io/WebXR-AprilTag/paper/_site/overview.html)

Recording runs at the maximum measurement rate by default (`maxHz = 0`; the camera itself delivers about 30 Hz). Every optical observation is stored raw, up to 1 000 000 points per tag; the drawn trail is derived from them: one smoothed vertex every 2 mm, filter and spacing adjustable in the DEV dock. See [docs/controls.md](docs/controls.md).

Tracking comes from a vendored copy of WebXR-AprilTag (`apriltag/`). Update it with `npm run vendor:core -- --ref <tag>`; `npm run vendor:check` reports when the library has moved on.

Philipp Mattern · [M.E.S.S. – Mattern Engineering & Software Solutions](https://mess.engineering) · [Apache-2.0](LICENSE)
