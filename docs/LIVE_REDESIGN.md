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
| Header | Fixed at the top on Live. Wordmark at the left edge, tabs in the centre, Export and Customize at the right edge. A blur band behind it fades out downwards |
| Hero | Heading, status and buttons top left, readings top right, close to the window edges, so that the greenhouse stays free in the middle. Scrolls away with the page |
| Left rail | The four camera buttons as a vertical group at the left edge, half way down |
| Right rail | World / Minimal and the accepted / denied counters at the right edge, same height |
| Lower content | Same order and centred column as today. A blur sheet lies behind the column. Its top and side edges are soft, so the sharp world stays visible beside it on wide windows |
| Panels | Events, Defense Checks and the cards are frosted glass: translucent background and a thin border, no solid boxes |
| Minimal view | The scene is light, so the Live interface switches to dark text on light glass together with the scene transition |
| Mouse wheel | Scrolls the page everywhere. `Ctrl` + wheel or pinch zooms the scene |
| Touch | Vertical swipe scrolls, horizontal drag turns the scene |
| Empty areas | Do not catch the mouse; dragging there turns the scene |
| Labels | Device labels stay inside the free area and do not lie under the heading, readings or rails |
| Small windows | Below 1100 px the rails become rows under the hero and scroll with the page |
| Fonts | Google Sans for text, Google Sans Code for numbers in logs and counters, both from Google Fonts like Inter today. Inter and the system monospace font stay as fallback |
| Accessibility | `prefers-reduced-transparency` and browsers without `backdrop-filter` get nearly solid panels. Text contrast at least 4.5:1 in World and Minimal. Reduced motion as before |
| Speed | Target: display refresh rate on the RTX 4060 with the page at the top and scrolled down |

## 3. Interface between the parts

- `app.js` sets `body[data-tab="live"]` and `body[data-scene="world" | "minimal"]`. All new CSS is limited to `body[data-tab="live"]`.
- `window.Greenhouse3D.setInsets({top, right, bottom, left})` in CSS pixels: the part of the window that the interface covers at scroll position 0. The scene centres the greenhouse in the free area and keeps labels inside it. `app.js` calls it at start and after a resize, not while scrolling.
- The **3D view** switch in Customize hides the scene and both rails. The page then has the plain dark background.

## 4. Files

| Part | Files |
|---|---|
| Scene | `src/control_panel/scene3d.js`, `src/control_panel/minimal.js` |
| Page | `src/control_panel/index.html`, `src/control_panel/styles.css`, `src/control_panel/app.js` |
| Preview server | `D:\iot_secure_gh\build\live_preview_server\`, outside git, deleted after the decision |

The preview server sends the page files of the branch and passes `/api/` on to the running Control Panel on port 8788, so the preview shows the real lab. It listens on `127.0.0.1` only.
