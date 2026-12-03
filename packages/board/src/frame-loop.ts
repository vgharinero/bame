/** Coalescing `requestAnimationFrame` scheduler for camera and canvas animations. */
export class FrameLoop {
	private pending: number | null = null;
	private disposed = false;

	constructor(
		private draw: (time: number) => boolean,
		private request: (callback: FrameRequestCallback) => number = (callback) =>
			requestAnimationFrame(callback),
		private cancel: (id: number) => void = (id) => cancelAnimationFrame(id),
	) {}

	isScheduled(): boolean {
		return this.pending !== null;
	}

	isDisposed(): boolean {
		return this.disposed;
	}

	invalidate = (): void => {
		if (!this.disposed && this.pending === null) {
			this.pending = this.request(this.frame);
		}
	};

	private frame = (time: number): void => {
		this.pending = null;
		if (!this.disposed && this.draw(time)) {
			this.invalidate();
		}
	};

	stop(): void {
		if (this.pending !== null) {
			this.cancel(this.pending);
			this.pending = null;
		}
	}

	dispose(): void {
		this.disposed = true;
		this.stop();
	}
}
