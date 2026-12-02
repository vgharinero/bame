# @bame/board

**Framework-agnostic 2D board camera, projection, gesture, and annotation primitives for turn-based board games.**

`@bame/board` has zero styling opinions and no dependency on `@bame/core`, working with `<canvas>`, `<svg>`, or DOM boards.

---

## Installation

```bash
pnpm add @bame/board
```

*(Peer dependency: `react` `^19.0.0` only if you use `<MapViewport>`.)*

---

## Core Primitives

### 1. Camera & Projection (`camera.ts`)
- `FIT_CAMERA` (`{ x: 0, y: 0, zoom: 1 }`), `MIN_ZOOM` (`0.5`), `MAX_ZOOM` (`6`)
- `projectCamera(bounds, camera, size)` $\to$ `{ scale, x, y }` CSS-pixel projection
- `screenToWorld(projection, point)` & `worldToScreen(projection, point)`
- `anchorFromScreen(bounds, projection, point)`, `zoomCamera(...)`, `wheelZoomCamera(...)`, `constrainCamera(...)`, `isFitCamera(...)`

### 2. `ViewportController` (`controller.ts`)
Renderer-independent controller owning fit-relative camera state, bounds/viewport sizing, animations (`stepAnimation`), and subscriptions:

```ts
import { ViewportController } from '@bame/board';

const controller = new ViewportController({
	bounds: { x: 0, y: 0, width: 1000, height: 800 },
	viewport: { width: 800, height: 600 },
	limits: { minZoom: 0.75, maxZoom: 4 },
});

controller.zoomAt(1.25, { x: 400, y: 300 });
controller.fit();
```

### 3. Input Gestures (`gestures.ts`)
- `attachBoardGestures(element, options)` — wires pointer drag panning (with drag threshold), two-finger pinch+pan, mouse wheel zoom (`'always' | 'modifier' | false`), and keyboard shortcuts (`Arrow*`, `+`/`-`, `Home`), with `shouldClaimPointerDown` so board pieces/buttons keep priority over panning.

### 4. World-Anchored Annotations (`annotations.ts`)
- `projectAnnotations(annotations, resolveWorldPoint, projection, viewport?)` — projects logical board markers/pins into viewport screen coordinates with visibility flags.

### 5. `<MapViewport>` (`viewport.tsx`)
Optional React container combining `ResizeObserver`, `ViewportController`, `attachBoardGestures`, double-click fit reset, and a CSS-transformed stage for DOM/SVG boards (`renderOverlay` receives `{ camera, projection, controller }`).

---

## License

[MIT](../../LICENSE)
