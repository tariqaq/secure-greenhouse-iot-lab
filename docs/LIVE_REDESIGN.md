# Live Page Redesign: Full-Page 3D View

Status: **in `main`** (approved by the user and merged on 24 December 2026). Requested by the user in a screen recording. Built on branch `live-immersive` with a temporary preview server.

## 1. What the user asked for

1. Keep the present theme. Try Google Sans; the present fonts are the fallback.
2. The 3D view fills the whole Live page instead of a box.
3. Header, heading and readings stay as they are, on top of the 3D view, with a soft Gaussian blur behind them at the edges.
4. The camera buttons move to the left side, with blur behind (changed in round 1 and 2).
5. World / Minimal moves to the right side.
6. Scrolling moves the content. The 3D view stays in exactly the same place.
7. Events, Defense Checks, the metrics and the four cards get a blur behind them so they are easy to read.
8. Dragging on the 3D view turns it, as before.
9. Only Live looks like this. Sensors, Logs and the other tabs keep the plain layout.
10. First a separate local preview, then the decision.

## 2. Design decisions

| Topic | Decision |
|---|---|
| Scene | `#three-canvas-wrap` is the first child of `#view-live`, `position: fixed`, the size of the window, behind all content. No rounded corners, no border |
| Header | Fixed at the top on Live. Wordmark at the left edge, tabs in the centre, Export and Customize at the right edge. A blur band behind it fades out downwards. The band appears after scrolling starts. Since round 1 the header has the same place on every tab |
| Hero | Heading, status and buttons top left, readings top right, close to the window edges, so that the greenhouse stays free in the middle. Scrolls away with the page |
| Events | 320 px panel at the left edge of the first screen, from below the hero to the lower content: counters, then one row for each reading (published, forwarded, stored). A not-delivered counter shows when it is above 0. The newest 150 readings, 50 undelivered readings and 100 denials or alerts stay in the list; it starts empty when the page loads. The button at its top right collapses it to a handle at the left edge; below 1100 px it collapses to its head |
| Right column | Overview, Zone A and Zone B in one row, World / Minimal below, 240 px wide, 20 px under the readings. The free area for the camera is the same with Events open or collapsed |
| Tab changes | View Transitions API: cross-fade of about 340 ms, the pill glides to the active tab. A newer click replaces a running change. Browsers without the API get a short fade |
| Loading | The scene is built and compiled in small steps and fades in; the page is usable before that. Interface colours change when the scene starts its change |
| Lower content | Metrics, cards and, at the end, Defense Checks in the centred column. A blur sheet lies behind the column. Its top edge is soft. From 1352 px width the side edges are soft too, so the sharp world stays visible beside it |
| Panels | Events, Defense Checks and the cards are frosted glass: translucent background and a thin border, no solid boxes |
| World view | The cardboard greenhouse on a farm at dusk (see round 3) |
| Minimal view | Devices, sensors, wires, direct message paths and a light line drawing of the farm, without the cardboard model. The scene is light, so the Live interface switches to dark text on light glass together with the scene transition |
| Mouse wheel | Scrolls the page everywhere. `Ctrl` + wheel or pinch zooms the scene |
| Touch | Vertical swipe scrolls, horizontal drag turns the scene |
| Empty areas | Do not catch the mouse; dragging there turns the scene |
| Labels | Device labels stay inside the free area. They fade out while the page scrolls down, so none shines through a panel |
| Buttons on scroll | Both groups of the right column fade out together when the lower content reaches the lower one |
| Camera | The greenhouse fits the free area by camera zoom and a shifted projection centre. The camera distance does not change for this. The default camera looks down by 21 degrees |
| Small windows | Below 1100 px the buttons become rows under the hero and scroll with the page; Events stands at the bottom of the first screen |
| Fonts | Google Sans for text, Google Sans Code for numbers in logs and counters, served from local files like Inter and three.js, so the page needs no internet. Inter and the system monospace font stay as fallback |
| Accessibility | `prefers-reduced-transparency` and browsers without `backdrop-filter` get nearly solid panels. Text contrast at least 4.5:1 for small text in World and Minimal. Reduced motion stops the orbit and the pulsing rings; camera flights still move |
| Speed | Target: display refresh rate on the RTX 4060 while the first screen is in view. The scene renders at most 3.7 million pixels. It draws 30 frames a second when the page is scrolled past the first screen or the window has no focus, and 10 with software rendering. It measures its frame time and sets the level `high`, `medium` or `low` (see round 4) |

### Feedback round 1 (user, second recording, 24 December 2026)

The user likes the design. Changes:

1. **Events is visible when the page opens**, at the same time as the 3D view. It moves out of the lower content to the left side of the first screen, below the heading and buttons, where the camera buttons were.
2. **The camera buttons move to the right side**, directly above World / Minimal and below the readings.
3. Defense Checks, the metrics and the four cards stay below. Defense Checks takes the full width of the column.
4. **Changing tabs is too abrupt.** It becomes one smooth transition: the header stays in the same place on every tab, the light pill glides to the new tab, the page content cross-fades. Grafana and Node-RED appear only when they have loaded, without a white flash. The 3D view fades in when it is ready.

### Feedback round 2 (user, 24 December 2026)

1. Events lists every reading as its own row, like a live log.
2. A button at the top right of the Events panel collapses it to the left edge. The browser remembers the choice.
3. The accepted and denied counters move into the Events panel.
4. Overview, Zone A and Zone B stand in one row, World / Minimal below. The Inside button is removed.
5. Collapsing Events must not move the camera. The buttons stand right under the readings.

### Round 3 (user, 24 December 2026)

1. **Acrylic look** for the windows and buttons of the whole web app, optimized for the GPU.
2. **New 3D world.** The glasshouse is replaced by the cardboard greenhouse of the build guide (`docs/enclosure/index.html`). It stands on a farm, laid out like a real greenhouse site.
3. The **Minimal** view shows the same farm as a line drawing. Since `69966e1` it does not show the cardboard model, see below.

**Acrylic.** Recipe of the Fluent design system: blurred background, a luminosity layer, a tint, a thin light edge ([Microsoft: Acrylic material](https://learn.microsoft.com/windows/apps/design/style/acrylic)). The recipe's fine noise was removed on 25 December 2026, it looked grainy.

- On Live, only surfaces directly over the 3D view use `backdrop-filter`, at most 8 on the screen at once. Buttons inside a panel use tint and edge only.
- The other tabs use no `backdrop-filter`, except one strip behind the header while the page is scrolled. Behind them lies one very small picture (48 x 27 px) of the last World frame, scaled up, which is already blurred. Translucent panels over it look like acrylic at almost no cost.
- The noise, one small tiled picture, was removed on 25 December 2026, it looked grainy. No blur is animated.

**Site plan.** 1 unit = 1 m, y up, the greenhouse at the origin, its front towards +z. The camera circles at a radius of about 10 to 12 m, so nothing between radius 3.5 m and 16 m is higher than 0.7 m, except the lab devices.

| Area | Place | Content |
|---|---|---|
| Yard | x -6 to 6, z -5.5 to 6 | Compacted gravel and earth, tyre tracks, low props at the edge |
| Service track | 3 m wide, along x at z = 8, and along z at x = 14 | Two wheel ruts with grass between them |
| Vegetable field | x -46 to -7, z -36 to 36 | Raised beds 1.2 m wide, 0.45 m furrow between them (1.65 m from centre to centre), beds along z. Lettuce, cabbage and carrots or herbs in blocks. Drip lines on the beds, one main pipe across the bed heads |
| Low crops right | x 7 to 12.5, z -20 to 6 | Three or four of the same beds |
| Polytunnels | x 17 to 47, z -34 to 6 | Four tunnels, 6 m wide, 30 m long, 3 m high, 2 m apart, hoops every 2 m, translucent film, one lit from inside |
| Glasshouse block | around x 0, z -52 | Multi-span Venlo glasshouse, 32 x 20 m, 5.5 m high, warm light inside |
| Water and store | x -20 to -10, z -30 to -20 | Round corrugated water tank (4 m wide, 2.6 m high), pump house, wind pump about 9 m high |
| Barn | x -34, z -48 | Barn 14 x 9 m with silo |
| Cereal and pasture | beyond radius 45 m | Fields in different colours, hedges, field borders |
| Windbreak and horizon | radius 60 to 85 m | Poplar rows, hills, last light of the sunset |

**Modules.** Each new file exports one generator that stops (`yield`) between pieces of work of at most about 8 ms and returns `{ group, lines, update? }`:

- `group`: the objects of the World view, already merged by material, each mesh with `userData.role` (`ROLE` in `minimal.js`).
- `lines`: `[{ geometry, role }]`, line segments drawn for the Minimal view on purpose, not from every triangle edge.
- `update(dt, time)`: optional small movement.

| File | Export | Extra fields |
|---|---|---|
| `greenhouse_model.js` | `buildGreenhouse()` | `anchors.soilLeft`, `anchors.soilRight` (Vector3, middle of the planter soil), `lights` |
| `farm_fields.js` | `buildFields()` | |
| `farm_buildings.js` | `buildSurroundings()` | |

The greenhouse has a scale of 0.125 m for 1 cm of the model: 3.75 x 3 m, 5.3 m high. Planter soil at x = -1.125 and 1.125, y = 1.49; the front window from y = 1.3 to 3.2.

**Speed.** Whole World view: at most 140 draw calls and 450 000 triangles, textures at most 1024 px, no more than 2 new point lights, display refresh rate on the RTX 4060 as before.

### Round 4 (user, 24 December 2026): every GPU

The page has to run well on the GPU that the browser uses, integrated or dedicated.

- Frames follow `requestAnimationFrame`, so the frame rate never exceeds the refresh rate of the display. A page cannot switch vsync off.
- The scene measures its real frame time and sets one of three levels: `high`, `medium`, `low`. It writes the level to `body[data-gpu]`, so the interface can follow. The first level comes from the GPU name and a short measurement; the browser remembers the result for this GPU and window size.
- The level goes down quickly when frames are slow and up only after a long calm time, so it never swings.
- Levels change resolution, shadow size and rate, plant density and the blur of the acrylic surfaces (7, 1 and 0 blurred surfaces at the top). The place looks the same at every level.
- `?gpu=high`, `?gpu=medium` and `?gpu=low` fix the level for tests. Software rendering always uses the lowest level.
- Nothing is drawn while the browser tab is hidden, another tab of the app is open, or the 3D view is switched off.
- Target: refresh rate on a dedicated GPU, at least 60 fps on an integrated GPU at 1600x830. The target for integrated GPUs is not measured: the laptop runs in NVIDIA-only mode.
- Status: published as `45f9ae5`.

### Small changes after round 3 (user, 24 December 2026)

Published: smaller heading, Events 14 px from the edge, Defense Checks below the first screen, red Stop all button, GitHub icon, scroll cue at the bottom (scrolls down on a click, hidden after the first scroll).

### Changes in the evening (user, 24 December 2026)

- `85e330f`: the default camera looks down by 21 degrees and the free area starts right under the heading, so the picture shows less sky. Order below the first screen: metrics, cards, Defense Checks. The scroll cue says "Metrics & Checks". 59 of 59 browser checks passed in World and in Minimal, 105 Python tests passed.
- `69966e1`: Minimal shows only devices, sensors, wires and message paths, with the light line drawing of the farm. The cardboard model, planters and flowers are gone there. Last checks before the merge (`d2a7567`): 65 of 65 in World, 64 of 64 in Minimal at the high and the low level.
- Fixes after the merge, from the viewer and accessibility check: a viewer on the LAN cannot move the switches on Sensors any more (the server refused such requests before too, with 403 in `server.py`); a sensor whose newest reading is older than 30 s no longer reads as live; reduced motion stops the orbit and the pulsing rings; switches, dots and selected tabs are visible with forced colours; the bridge is "stopped" everywhere.
- Minimal has direct arcs from both sensors to the broker. World keeps the arcs through the windows. The edges of the sign are hidden in Minimal. Full check after both changes (`5ac6f31`): 70 of 70 in World, 69 of 69 in Minimal at the high and the low level.

### External Client only when needed (user, 25 December 2026)

- The External Client, its light, ring and label are hidden until a denial starts at it or a Defense Check runs on the page. It fades in over 0.4 s, its red packet leaves once it is visible, and it fades out over 0.8 s, 6 s after the last packet or chip. The camera does not move.

### 25 December 2026

- LAN viewing and the viewer mode are removed.

### Sensors in the model (user, 24 December 2026; changed 30 December 2026)

Zone A starts at the real sensor of the cardboard model. Zone B has no hardware: it starts at a drawn outline of a virtual sensor that floats above the floor. The DHT11 is the backup check of the DHT22 and has no lane.

| Lane | Source in the 3D view |
|---|---|
| `sensor01`, Zone A | DHT22 (white) in the floor hole |
| `sensor02b`, Zone B | Virtual sensor, drawn beside the floor hole |
| none (backup check) | DHT11 (blue) in the floor hole, dashed link to the DHT22 |

- Status lights, pulses, labels, arcs and the Zone A / Zone B cameras use the DHT22 (`anchors.dht22`) and the virtual sensor. The DHT11 label shows only while the board runs.
- Each arc rises straight up from its sensor. The floating posts above the planters are gone. A thin line leads from each Zone label to its sensor, and no label covers the sign "Smart Greenhouse".
- The board stands 0.6 cm higher than before in the model, so that both sensors show above the floor.
- The mapping is one table in `scene3d.js`, so it can change together with the hardware plan. Since 30 December 2026 the ESP32 with both sensors can replace `sensor01`; `sensor02b` stays a simulator.

## 3. Interface between the parts

- `app.js` sets `body[data-tab="live"]` and `body[data-scene="world" | "minimal"]`. The full-page layout is limited to `body[data-tab="live"]`; the acrylic look applies to all tabs.
- `window.Greenhouse3D.setInsets({top, right, bottom, left})` in CSS pixels: the part of the window that the interface covers at scroll position 0. The scene centres the greenhouse in the free area and keeps labels inside it. From 1100 px width, the insets start below the heading and readings if the space between them is under 1100 px. Otherwise they start below the header. `app.js` calls it at start, after a layout or size change and on return to Live, not while scrolling.
- The **3D view** switch in Customize hides the scene and the right column. The page then has the plain dark background.

## 4. Files

| Part | Files |
|---|---|
| Scene | `src/control_panel/scene3d.js`, `src/control_panel/minimal.js`, `src/control_panel/greenhouse_model.js`, `src/control_panel/farm_fields.js`, `src/control_panel/farm_buildings.js` |
| Page | `src/control_panel/index.html`, `src/control_panel/styles.css`, `src/control_panel/acrylic.css`, `src/control_panel/motion.css`, `src/control_panel/app.js`, `src/control_panel/server.py` (serves `motion.css`) |


## 5. Results

Measured in headless Chrome on the RTX 4060 at 1600x830.

| Check | Result |
|---|---|
| Frame rate at the top, while scrolling and at the bottom | 160 to 165 fps (first version); 165 fps at the top after round 2 |
| Interaction checks after round 2, commit `ace8924`, in World and in Minimal | 32 of 32 passed in each view |
| Interaction checks after round 4, in World and Minimal at `high`, in Minimal at `medium` and `low` | 59 of 59 passed in each run; all checks passed again on the published commit `45f9ae5` in World and Minimal |
| Frame rate at 1534x958, pixel ratio 1.25, levels high / medium / low | World 165 / 164 / 165 fps, Minimal 163 / 165 / 165 fps; the frame rate of the display is the limit |
| Draw calls and triangles at high / medium / low | World 74 / 72 / 73 calls, 330 000 / 300 000 / 267 000 triangles; Minimal 56 to 57 calls, 45 000 triangles |
| Artificial load on the scene for 20 s (drawn 24 times per frame) | Level goes down to `low`; after the load it is back at `high` in 75 s and stays there |
| Artificial load for 90 s | Level only goes down, no try upwards |
| Software renderer, 1280x720 | Lowest level from the start, 5 to 6 fps |
| 20 changes World / Minimal and 20 changes Live / Logs | No growth of geometries, textures and programs; JavaScript memory 16.8 to 17.1 MB |
| Ten fast tab clicks | Correct tab at the end. It failed once in an early run; 40 more click rounds did not fail. Cause unknown |
| Python tests on the branch | 105 of 105 passed |
| Longest blocked time while loading, empty shader cache | World 553 ms before, 208 ms now; Minimal 407 ms before, 113 ms now |
| Worst frame while loading, empty shader cache | World 4117 ms before, 210 ms now; Minimal 1859 ms before, 115 ms now |
| 3D view fully visible after loading | Empty cache: World 2.0 s, Minimal 1.7 s. Warm cache: World 2.0 s, Minimal 1.2 s (0.6 s and 0.5 s before) |
| First visit to Grafana, Node-RED | Up to 438 ms and 284 ms of blocked time while their own pages load |
| Preview server tests | 10 of 10 passed |
| Contrast of small text | at least 4.5:1 |
| Contrast of the 60 px headline in World | 3.97:1 |

## 6. Not tested

- Integrated GPUs (the laptop runs in NVIDIA-only mode)
- A real touch screen
- Brave in a visible window
- Reduced motion for collapsing Events
- Grafana and Node-RED after sign-in (the test browser saw the login pages)
- Other browsers
- Screen readers
