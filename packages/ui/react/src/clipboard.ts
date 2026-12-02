import { useEffect, useRef, useState } from 'react';

export interface CopyToClipboardOptions {
	/** Optional CSS class applied to the temporary fallback `<textarea>`. */
	fallbackClassName?: string;
}

/**
 * Copy text using `navigator.clipboard.writeText` when available, falling back
 * to a temporary read-only `<textarea>` + `execCommand('copy')` while restoring focus.
 */
export async function copyToClipboard(
	text: string,
	options: CopyToClipboardOptions = {},
): Promise<void> {
	if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return;
		} catch {
			// Fall back to execCommand when clipboard permissions deny writeText.
		}
	}
	if (typeof document === 'undefined') {
		throw new Error('Clipboard unavailable');
	}
	const input = document.createElement('textarea');
	input.value = text;
	input.setAttribute('readonly', '');
	if (options.fallbackClassName) {
		input.className = options.fallbackClassName;
	} else {
		input.style.position = 'fixed';
		input.style.opacity = '0';
		input.style.pointerEvents = 'none';
	}
	const previous = document.activeElement as HTMLElement | null;
	document.body.appendChild(input);
	try {
		input.select();
		if (!document.execCommand('copy')) {
			throw new Error('Clipboard unavailable');
		}
	} finally {
		input.remove();
		previous?.focus?.({ preventScroll: true });
	}
}

export interface UseClipboardOptions extends CopyToClipboardOptions {
	/** Duration in milliseconds that `copied` remains `true` (default `2000`). */
	resetMs?: number;
	onCopied?: (text: string) => void;
	onError?: (error: unknown) => void;
}

/**
 * Manage async clipboard writes with concurrent-request deduplication,
 * timed `copied` indicator reset, and unmount-safe callbacks.
 */
export function useClipboard(options: UseClipboardOptions = {}) {
	const resetMs = options.resetMs ?? 2000;
	const [copied, setCopied] = useState(false);
	const [copying, setCopying] = useState(false);
	const mounted = useRef(true);
	const pending = useRef(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const callbacks = useRef({
		onCopied: options.onCopied,
		onError: options.onError,
		fallbackClassName: options.fallbackClassName,
	});
	callbacks.current = {
		onCopied: options.onCopied,
		onError: options.onError,
		fallbackClassName: options.fallbackClassName,
	};

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			clearTimeout(timer.current);
		};
	}, []);

	async function copy(text: string): Promise<boolean> {
		if (pending.current) return false;
		pending.current = true;
		setCopying(true);
		try {
			await copyToClipboard(text, {
				fallbackClassName: callbacks.current.fallbackClassName,
			});
			if (!mounted.current) return true;
			setCopied(true);
			callbacks.current.onCopied?.(text);
			clearTimeout(timer.current);
			timer.current = setTimeout(() => {
				if (mounted.current) setCopied(false);
			}, resetMs);
			return true;
		} catch (error) {
			if (mounted.current) callbacks.current.onError?.(error);
			return false;
		} finally {
			pending.current = false;
			if (mounted.current) setCopying(false);
		}
	}

	return { copied, copying, copy };
}
