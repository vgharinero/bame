# @bame/board

**Framework-agnostic 2D board camera, spatial topologies (hex & route graphs), Canvas2D runtime utilities, and optional React bindings for turn-based board games.**

`@bame/board` has zero styling opinions and no dependency on `@bame/core`. Spatial topology modules (`@bame/board/hex` and `@bame/board/graph`) are **100% DOM-free** so server engines, simulators, and `@bame/bot` can import them cleanly.

---

## Installation

```bash
pnpm add @bame/board
```

*(Peer dependency: `react` `^19.0.0` is optional and only required if you import `@bame/board/react` or `<MapViewport>` from `@bame/board`.)*

---

## Subpath Exports

| Import | Environment | Purpose |
| :--- | :--- | :--- |
| `@bame/board/hex` | Node / Browser / Edge | 100% DOM-free pointy & flat-top axial hex math (`{ q, r }` or `'q,r'`), `hexBounds`, tile neighbors, and optional vertex/edge topology |
| `@bame/board/graph` | Node / Browser / Edge | 100% DOM-free territory/route graph adjacency, BFS, shortest paths, components, longest trail |
| `@bame/board/canvas` | Browser / Canvas2D | Camera math, `ViewportController`, `CanvasBoardController`, `createBoardTargetInteraction`, `positionBoardTooltip`, `FrameLoop`, `TextCache`, `VectorIcons`, `CameraBridge`, `createHudStore`, `createAnnotationStore`, `projectAnnotations`, gestures |
| `@bame/board/react` | React 19 | `<MapViewport>`, `CameraBridgeProvider`, `useCameraReady`, `useCameraFit`, `useCameraZoom`, `useCameraDragging`, `useHudStore`, `useAnnotations` |
| `@bame/board` | Browser + React | Re-exports both `@bame/board/canvas` and `@bame/board/react` |

---

## 1. Spatial Topologies (100% DOM-Free)

### Axial Hex Grid, Bounds & Topology (`@bame/board/hex`)
```ts
import {
	buildHexTopology,
	createHexTopologyCache,
	hexBounds,
	hexCenter,
	hexSpiral,
	onBoardNeighbors,
	pixelToHex,
} from '@bame/board/hex';

const tiles = hexSpiral({ q: 0, r: 0 }, 2); // 19 axial { q, r } coords (or pass '0,0')
const bounds = hexBounds(tiles, { orientation: 'pointy', size: 1, padding: 0.5 });
const adjacent = onBoardNeighbors({ q: 0, r: 0 }, tiles);

// Optional vertex/edge graph (stateless or isolated LRU cache)
const topoCache = createHexTopologyCache(32);
const topo = topoCache.get(tiles, { orientation: 'pointy', size: 1 });
// -> 54 shared vertices, 72 edges (coastal vs interior), hexVertices, hexEdges

const picked = pixelToHex({ x: 1.73, y: 0 }); // -> { q: 1, r: 0 }
```
- Supports both `AxialCoord` (`{ q, r }`) and string `HexId` (`'q,r'`) across `neighbor`, `neighbors`, `onBoardNeighbors`, `hexDistance`, `hexRing`, `hexSpiral`, `hexCenter`, `cornerOf`, `hexCorners`, `hexBounds`, `vertexKey`, and `edgeKey`.
- Supports both `'pointy'` (default) and `'flat'` orientations with configurable circumradius `size`.

### Territory & Route Graphs (`@bame/board/graph`)
```ts
import {
	connectedComponents,
	createBoardGraph,
	isConnected,
	longestTrail,
	shortestPath,
	weightedShortestPath,
} from '@bame/board/graph';

const map = createBoardGraph({
	nodes: [
		{ id: 'alaska', data: { owner: 'p1' } },
		{ id: 'alberta', data: { owner: 'p1' } },
		{ id: 'ontario', data: { owner: 'p2' } },
	],
	edges: [
		{ from: 'alaska', to: 'alberta' },
		{ from: 'alberta', to: 'ontario' },
	],
});

const owned = { node: (_id: string, d?: { owner: string }) => d?.owner === 'p1' };
isConnected(map, 'alaska', 'alberta', owned); // true
connectedComponents(map, owned); // [['alaska', 'alberta']]
```
- Supports undirected, directed, parallel, and weighted edges (`subgraph`, `bfs`, `shortestPath`, `weightedShortestPath`, `isConnected`, `connectedComponents`, and `longestTrail` with `canPassThrough` blocking for route games).

---

## 2. Camera, Gestures & Annotations (`@bame/board/canvas`)

### Camera & Projection
- `FIT_CAMERA` (`{ x: 0, y: 0, zoom: 1 }`), `MIN_ZOOM` (`0.5`), `MAX_ZOOM` (`6`)
- `projectCamera(bounds, camera, size)` $\to$ `{ scale, x, y }` CSS-pixel projection
- `screenToWorld(projection, point)` & `worldToScreen(projection, point)`
- `anchorFromScreen(...)`, `zoomCamera(...)`, `wheelZoomCamera(...)`, `constrainCamera(...)`, `approachCamera(...)`, `isFitCamera(...)`

### `ViewportController`
Renderer-independent controller owning fit-relative camera state, bounds/viewport sizing, animations (`animateTo`, `animateFit`, `animateZoomBy`, `animateWheelZoom`, `focusWorldPoint`, `stepAnimation`), `reducedMotion` snapping, and subscriptions.

### Input Gestures (`attachBoardGestures`)
- Pointer drag panning (with drag threshold and deferred pointer capture), two-finger pinch+pan, mouse wheel zoom (`'always' | 'modifier' | false`), keyboard navigation (`Arrow*`, `+`/`-`, `Home`), touch long-press (`onLongPress`), `onContextMenu`, `onPointerDown` / `onPointerUp`, `shouldClaimPointerDown`, and `beginExternalPan`.

### Target Interaction & Tooltip Positioning (`createBoardTargetInteraction`, `positionBoardTooltip`)
- `createBoardTargetInteraction`: Opt-in desktop hover delay (`hoverDelayMs`, `isImmediate`), touch two-tap preview & confirmation (`twoTapTouch`, `shouldUseTwoTap`, `touchConfirmRadiusPx`), and keyboard `focusTarget` / `clearFocus` state tracking.
- `positionBoardTooltip`: Viewport-clamped DOM tooltip positioning in pointer mode or anchor mode (auto-flipping above/below using configurable `safeInsets`).

### World-Anchored Annotations (`projectAnnotations`, `createAnnotationStore`)
- `createAnnotationStore<TLoc, TMeta>({ prefix, storage, keyForLocation })` stores `BoardAnnotation<TLoc, TMeta>[]` in `localStorage` (or custom/in-memory storage), supporting both single-per-location (`setAtLocation`, `toggle`) and multi-marker-per-location (`add`, `upsert`) workflows.
- `projectAnnotations(store.getAnnotations(scope), resolveWorldPoint, projection, viewport?)` projects annotations directly into viewport screen coordinates with visibility flags.

---

## 3. Canvas2D Runtime & External Stores (`@bame/board/canvas`)

- **`FrameLoop`**: Coalescing `requestAnimationFrame` scheduler (`invalidate`, `stop`, `dispose`, injectable `request`/`cancel` for tests).
- **`TextCache`**: Bounded LRU glyph sprite cache (`get`, `draw`, `dispose`) with configurable `maxEntries`, `align`, and `baseline` options so zoomed Canvas2D text stays crisp without unbounded buffer growth.
- **`VectorIcons`**: Compiles SVG path strings, structured vector descriptors (`{ tag: 'path' | 'circle' | ... }`), `Path2D` instances, or `[tag, attrs][]` SVG tuples into cached `Path2D` entries once and draws them at any scale/DPR.
- **`CameraBridge`**: Pure external camera & world-targeting store (`fit`, `zoom`, `ready`, `dragging`, `panFrom`, `focusWorldPoint`, `worldToScreen`, `screenToWorld`) so camera frames never trigger React re-renders.
- **`createHudStore<TState>`**: Minimal external HUD state store (`getState`, `setState`, `reset`, `subscribe`, `subscribeSlice`) so games define their own arbitrary tool/layer/selection state.
- **`CanvasBoardController` & `resizeCanvasForDpr`**: Complete Canvas2D viewport runtime wiring `ViewportController`, `FrameLoop`, `ResizeObserver`, DPR `matchMedia` + per-frame drift checks, `prefers-reduced-motion`, `visibilitychange`, `document.fonts`, gestures, and optional `CameraBridge`.

---

## 4. Optional React Bindings (`@bame/board/react`)

- **`<MapViewport>`**: DOM/SVG container combining `ResizeObserver`, `ViewportController`, `attachBoardGestures`, double-click fit reset, and CSS-transformed stage (`renderOverlay` receives `{ camera, projection, controller }`).
- **Hooks & Providers**: `CameraBridgeProvider`, `useCameraBridge`, `useCameraReady`, `useCameraFit`, `useCameraZoom`, `useCameraDragging`, `useHudStore(store, selector?, isEqual?)`, and `useAnnotations(store, scope)`.

---

## License

[MIT](../../LICENSE)
