# Live Page Redesign: Full-Page 3D View

Status: **preview** (24 December 2026). Requested by the user in a screen recording. Built on branch `live-immersive`, shown on a temporary local server at http://127.0.0.1:8790. It goes into `main` only after the user approves it.

## 1. What the user asked for

1. Keep the present theme. Try Google Sans; the present fonts are the fallback.
2. The 3D view fills the whole Live page instead of a box.
3. Header, heading and readings stay as they are, on top of the 3D view, with a soft Gaussian blur behind them at the edges.
4. The camera buttons (Overview, Zone A, Zone B, Inside) move to the left side, with blur behind.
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
| Header | Fixed at the top on Live. Wordmark at the left edge, tabs in the centre, Export and Customize at the right edge. A blur band behind it fades out downwards. The band appears after scrolling starts |
| Hero | Heading, status and buttons top left, readings top right, close to the window edges, so that the greenhouse stays free in the middle. Scrolls away with the page |
| Left rail | The four camera buttons as a vertical group at the left edge, half way down |
| Right rail | World / Minimal and the accepted / denied counters at the right edge, same height |
| Lower content | Same order and centred column as today. A blur sheet lies behind the column. Its top edge is soft. From 1352 px width the side edges are soft too, so the sharp world stays visible beside it |
| Panels | Events, Defense Checks and the cards are frosted glass: translucent background and a thin border, no solid boxes |
| Minimal view | The scene is light, so the Live interface switches to dark text on light glass together with the scene transition |
| Mouse wheel | Scrolls the page everywhere. `Ctrl` + wheel or pinch zooms the scene |
| Touch | Vertical swipe scrolls, horizontal drag turns the scene |
| Empty areas | Do not catch the mouse; dragging there turns the scene |
| Labels | Device labels stay inside the free area. They fade out while the page scrolls down, so none shines through a panel |
| Rails on scroll | A rail fades out where the lower content reaches it |
| Camera | The greenhouse fits the free area by camera zoom and a shifted projection centre. The camera distance does not change for this |
| Trees | Trees on the camera's side fade out when seen from outside the glasshouse |
| Small windows | Below 1100 px the rails become rows under the hero and scroll with the page |
| Fonts | Google Sans for text, Google Sans Code for numbers in logs and counters, both from Google Fonts like Inter today. Inter and the system monospace font stay as fallback |
| Accessibility | `prefers-reduced-transparency` and browsers without `backdrop-filter` get nearly solid panels. Text contrast at least 4.5:1 in World and Minimal. Reduced motion as before |
| Speed | Target: display refresh rate on the RTX 4060 with the page at the top and scrolled down. Up to 7 blur layers are on screen just after scrolling starts. The scene renders at most 3.7 million pixels and lowers its resolution if frames stay slow |

### Feedback round 1 (user, second recording, 24 December 2026)

The user likes the design. Changes:

1. **Events is visible when the page opens**, at the same time as the 3D view. It moves out of the lower content to the left side of the first screen, below the heading and buttons, where the camera buttons were.
2. **The camera buttons move to the right side**, directly above World / Minimal and below the readings.
3. Defense Checks, the metrics and the four cards stay below. Defense Checks takes the full width of the column.
4. **Changing tabs is too abrupt.** It becomes one smooth transition: the header stays in the same place on every tab, the light pill glides to the new tab, the page content cross-fades. Grafana and Node-RED appear only when they have loaded, without a white flash. The 3D view fades in when it is ready.

### Feedback round 2 (user, 24 December 2026)

1. Events lists every reading as its own row, like a live log.
2. A button at the top right of the Events panel collapses it to the left edge. The 3D view then uses the free space. The browser remembers the choice.
3. The accepted and denied counters move into the Events panel.
4. Overview, Zone A and Zone B stand in one row, World / Minimal below. The Inside button is removed.

## 3. Interface between the parts

- `app.js` sets `body[data-tab="live"]` and `body[data-scene="world" | "minimal"]`. All new CSS is limited to `body[data-tab="live"]`.
- `window.Greenhouse3D.setInsets({top, right, bottom, left})` in CSS pixels: the part of the window that the interface covers at scroll position 0. The scene centres the greenhouse in the free area and keeps labels inside it. From 1100 px width, the insets start below the heading and readings if the space between them is under 1100 px. Otherwise they start below the header. `app.js` calls it at start, after a layout or size change and on return to Live, not while scrolling.
- The **3D view** switch in Customize hides the scene and both rails. The page then has the plain dark background.

## 4. Files

| Part | Files |
|---|---|
| Scene | `src/control_panel/scene3d.js`, `src/control_panel/minimal.js` |
| Page | `src/control_panel/index.html`, `src/control_panel/styles.css`, `src/control_panel/app.js` |
| Preview server | `D:\iot_secure_gh\build\live_preview_server\`, outside git, deleted after the decision |

The preview server sends the page files of the branch and passes `/api/` on to the running Control Panel on port 8788, so the preview shows the real lab. It listens on `127.0.0.1` only.

## 5. Results

Measured in headless Chrome on the RTX 4060 at 1600x830.

| Check | Result |
|---|---|
| Frame rate at the top, while scrolling and at the bottom | 160 to 165 fps |
| Interaction checks in World and Minimal | 16 of 16 passed |
| Preview server tests | 10 of 10 passed |
| Contrast of small text | at least 4.5:1 |
| Contrast of the 60 px headline in World | 3.97:1 |

## 6. Not tested

- A real touch screen
- Other browsers
- A real LAN viewer

## 7. How to open the preview

In `D:\iot_secure_gh\build\live_preview_server`:

```
python preview.py --port 8790
```

Then open http://127.0.0.1:8790. Buttons in the preview act on the real lab.
