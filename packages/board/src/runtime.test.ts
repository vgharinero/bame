import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnnotationStore, projectAnnotations } from './annotations.js';
import { FIT_CAMERA, projectCamera } from './camera.js';
import { CameraBridge } from './camera-bridge.js';
import { FrameLoop } from './frame-loop.js';
import { createHudStore } from './hud-store.js';
import { TextCache } from './text-cache.js';
import { VectorIcons } from './vector-icons.js';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('@bame/board Canvas2D runtime & stores', () => {
	it('FrameLoop coalesces invalidations, continues active animations, and stops on idle or disposal', () => {
		let callback: FrameRequestCallback = () => {};
		const request = vi.fn((next: FrameRequestCallback) => {
			callback = next;
			return 7;
		});
		const cancel = vi.fn();
		const draw = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);

		const loop = new FrameLoop(draw, request, cancel);
		expect(loop.isScheduled()).toBe(false);
		loop.invalidate();
		loop.invalidate();
		expect(loop.isScheduled()).toBe(true);
		expect(request).toHaveBeenCalledTimes(1);

		callback(16);
		expect(request).toHaveBeenCalledTimes(2);
		callback(32);
		expect(request).toHaveBeenCalledTimes(2);
		expect(loop.isScheduled()).toBe(false);
		expect(draw.mock.calls).toEqual([[16], [32]]);

		loop.invalidate();
		loop.dispose();
		expect(loop.isDisposed()).toBe(true);
		expect(loop.isScheduled()).toBe(false);
		callback(48);
		loop.invalidate();
		expect(cancel).toHaveBeenCalledWith(7);
		expect(draw).toHaveBeenCalledTimes(2);
	});

	it('TextCache supports bounded LRU eviction, alignment/baseline drawing, and disposal', () => {
		const fillText = vi.fn();
		const context = {
			measureText: () => ({
				width: 10,
				actualBoundingBoxLeft: 5,
				actualBoundingBoxRight: 5,
				actualBoundingBoxAscent: 8,
				actualBoundingBoxDescent: 2,
			}),
			fillText,
		};
		const createCanvas = () =>
			({
				width: 0,
				height: 0,
				getContext: () => context,
			}) as unknown as HTMLCanvasElement;

		const cache = new TextCache(2, 'sans-serif', {
			maxEntries: 2,
			createCanvas,
		});
		const s1 = cache.get('A', 12, '#fff', true);
		const s2 = cache.get('B', 12, '#fff', false);
		// Touch s1 so s2 becomes least recently used
		expect(cache.get('A', 12, '#fff', true)).toBe(s1);
		const s3 = cache.get('C', 12, '#fff', false);

		expect(fillText).toHaveBeenCalledTimes(3);
		expect(cache.size).toBe(2);
		// s2 was evicted and its backing canvas cleared
		expect(s2.canvas.width).toBe(0);
		expect(s2.canvas.height).toBe(0);
		expect(s3.canvas.width).toBeGreaterThan(0);

		const drawImage = vi.fn();
		const ctx = { drawImage } as unknown as CanvasRenderingContext2D;
		cache.draw(ctx, 'A', 100, 50, 12, '#fff', {
			bold: true,
			align: 'left',
			baseline: 'middle',
		});
		expect(drawImage).toHaveBeenCalledWith(
			s1.canvas,
			100 - (s1.left - s1.textWidth / 2),
			50 - (s1.top - (s1.ascent - s1.descent) / 2),
			s1.width,
			s1.height,
		);

		cache.dispose();
		expect(cache.size).toBe(0);
		expect(s1.canvas.width).toBe(0);
		expect(s3.canvas.width).toBe(0);
	});

	it('VectorIcons compiles structured descriptors, SVG path strings, Path2D, and tuple ASTs once', () => {
		const pathInstances: Array<{
			d?: string;
			calls: Array<[string, ...number[]]>;
		}> = [];
		class MockPath2D {
			calls: Array<[string, ...number[]]> = [];
			constructor(public d?: string) {
				pathInstances.push(this);
			}
			arc(...args: number[]) {
				this.calls.push(['arc', ...args]);
			}
			ellipse(...args: number[]) {
				this.calls.push(['ellipse', ...args]);
			}
			rect(...args: number[]) {
				this.calls.push(['rect', ...args]);
			}
			moveTo(...args: number[]) {
				this.calls.push(['moveTo', ...args]);
			}
			lineTo(...args: number[]) {
				this.calls.push(['lineTo', ...args]);
			}
			closePath() {
				this.calls.push(['closePath']);
			}
		}
		vi.stubGlobal('Path2D', MockPath2D);

		const icons = new VectorIcons({
			badge: {
				viewBox: 24,
				elements: [
					{ tag: 'circle', cx: 12, cy: 12, r: 8, fill: true },
					{
						tag: 'polygon',
						points: [
							{ x: 4, y: 4 },
							{ x: 20, y: 4 },
							{ x: 12, y: 20 },
						],
						stroke: false,
						fill: true,
					},
				],
			},
			tupleIcon: [['path', { d: 'M12 2L19 9' }]],
			rawPath: new MockPath2D('M0 0L24 24') as unknown as Path2D,
			star: 'M12 2L15 9L22 9',
		});

		const ctx = {
			save: vi.fn(),
			restore: vi.fn(),
			translate: vi.fn(),
			scale: vi.fn(),
			fill: vi.fn(),
			stroke: vi.fn(),
			strokeStyle: '',
			fillStyle: '',
			lineWidth: 0,
			lineCap: 'butt',
			lineJoin: 'miter',
		} as unknown as CanvasRenderingContext2D;

		icons.draw(ctx, 'badge', 50, 60, 48, '#ff0');
		icons.draw(ctx, 'badge', 80, 90, 24, '#0ff');
		expect(icons.size).toBe(1);
		expect(ctx.fill).toHaveBeenCalledTimes(4);
		expect(ctx.stroke).toHaveBeenCalledTimes(2);
		expect(ctx.translate).toHaveBeenNthCalledWith(1, 26, 36);
		expect(ctx.scale).toHaveBeenNthCalledWith(1, 2, 2);

		icons.draw(ctx, 'tupleIcon', 10, 10, 24, '#fff');
		icons.draw(ctx, 'rawPath', 10, 10, 24, '#fff');
		icons.draw(ctx, 'star', 10, 10, 24, '#fff');
		expect(icons.size).toBe(4);

		icons.clear();
		expect(icons.size).toBe(0);
	});

	it('createAnnotationStore supports single-location, multi-marker, arbitrary locations, and projectAnnotations', () => {
		const backing = new Map<string, string>();
		const storage = {
			getItem: (key: string) => backing.get(key) ?? null,
			setItem: (key: string, value: string) => {
				backing.set(key, value);
			},
			removeItem: (key: string) => {
				backing.delete(key);
			},
		};

		type RiskLocation = { territory: string };
		const store = createAnnotationStore<RiskLocation, { armies: number }>({
			prefix: 'risk:notes:',
			storage,
			keyForLocation: (loc) => loc.territory,
		});

		const listener = vi.fn();
		const unsub = store.subscribe(listener);

		expect(store.getAnnotations('match-1')).toEqual([]);
		expect(
			store.toggle('match-1', {
				location: { territory: 'alaska' },
				kind: 'attack',
				data: { armies: 5 },
			}),
		).toBe(true);
		expect(store.getAnnotations('match-1')).toHaveLength(1);
		expect(listener).toHaveBeenCalledTimes(1);

		// Multiple annotations allowed on the same location via add()
		const second = store.add('match-1', {
			location: { territory: 'alaska' },
			kind: 'note',
			label: 'Chokepoint',
		});
		expect(store.getAnnotations('match-1')).toHaveLength(2);

		store.update('match-1', second.id, { label: '  Fortify  ' });
		expect(
			store.getAnnotations('match-1').find((a) => a.id === second.id)?.label,
		).toBe('Fortify');

		// Directly feed store.getAnnotations() into projectAnnotations with no converter
		const bounds = { x: 0, y: 0, width: 100, height: 100 };
		const projection = projectCamera(bounds, FIT_CAMERA, {
			width: 200,
			height: 200,
		});
		const projected = projectAnnotations(
			store.getAnnotations('match-1'),
			(loc) => (loc.territory === 'alaska' ? { x: 25, y: 50 } : null),
			projection,
		);
		expect(projected).toHaveLength(2);
		expect(projected[0].screen).toEqual({ x: 50, y: 100 });

		// Toggling same kind at keyForLocation removes only that keyed entry
		expect(
			store.toggle('match-1', {
				location: { territory: 'alaska' },
				kind: 'attack',
			}),
		).toBe(false);
		expect(store.getAnnotations('match-1')).toHaveLength(1);

		// Hydrates cleanly in another store instance
		const hydrated = createAnnotationStore<RiskLocation, { armies: number }>({
			prefix: 'risk:notes:',
			storage,
			keyForLocation: (loc) => loc.territory,
		});
		expect(hydrated.getAnnotations('match-1')).toHaveLength(1);
		expect(hydrated.getAnnotations('match-1')[0].label).toBe('Fortify');

		store.clear('match-1');
		expect(store.getAnnotations('match-1')).toEqual([]);
		expect(backing.has('risk:notes:match-1')).toBe(false);
		unsub();
	});

	it('CameraBridge and createHudStore separate viewport state from game HUD state', () => {
		const bridge = new CameraBridge();
		const bridgeListener = vi.fn();
		bridge.subscribe(bridgeListener);

		bridge.setFit(true);
		bridge.setZoom(1);
		bridge.setDragging(false);
		expect(bridgeListener).not.toHaveBeenCalled();

		const fit = vi.fn();
		const zoom = vi.fn();
		const focusWorldPoint = vi.fn();
		const unregister = bridge.register({
			fit,
			zoom,
			focusWorldPoint,
			worldToScreen: (pt) => ({ x: pt.x * 2, y: pt.y * 2 }),
		});
		expect(bridge.getReady()).toBe(true);
		expect(bridgeListener).toHaveBeenCalledTimes(1);

		bridge.fit();
		bridge.zoom(1.5);
		bridge.focusWorldPoint({ x: 10, y: 20 }, { minZoom: 2 });
		expect(bridge.worldToScreen({ x: 10, y: 20 })).toEqual({ x: 20, y: 40 });
		expect(fit).toHaveBeenCalledOnce();
		expect(zoom).toHaveBeenCalledWith(1.5, undefined);
		expect(focusWorldPoint).toHaveBeenCalledWith(
			{ x: 10, y: 20 },
			{ minZoom: 2 },
		);

		unregister();
		expect(bridge.getReady()).toBe(false);

		const hud = createHudStore({
			phase: 'navigate',
			selectedId: null as string | null,
		});
		const sliceListener = vi.fn();
		hud.subscribeSlice((s) => s.phase, sliceListener);

		// Shallow-equal update does not notify
		hud.setState({ phase: 'navigate' });
		expect(sliceListener).not.toHaveBeenCalled();

		// Unrelated slice update does not fire phase listener
		hud.setState({ selectedId: 'territory-4' });
		expect(sliceListener).not.toHaveBeenCalled();

		hud.setState({ phase: 'attack' });
		expect(sliceListener).toHaveBeenCalledWith('attack', 'navigate');

		hud.reset();
		expect(hud.getState()).toEqual({ phase: 'navigate', selectedId: null });
	});
});
