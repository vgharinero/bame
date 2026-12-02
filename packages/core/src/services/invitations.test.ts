import { describe, expect, it } from 'vitest';
import {
	createInvitationUrl,
	parseLobbyCode,
	readInvitation,
	stripInvitationParams,
} from './invitations.js';

describe('invitation URL helpers', () => {
	it('creates and parses query and path invitations with extra metadata', () => {
		const urlString = createInvitationUrl('https://game.example', 'ABC123', {
			username: 'aria',
			avatar: 4,
			empty: undefined,
		});
		const parsed = readInvitation(new URL(urlString));
		expect(parsed).toEqual({
			lobbyCode: 'ABC123',
			params: { username: 'aria', avatar: '4' },
		});

		expect(
			readInvitation(new URL('https://game.example/join/ROOM99/?ref=friend')),
		).toEqual({
			lobbyCode: 'ROOM99',
			params: { ref: 'friend' },
		});
		expect(readInvitation(new URL('https://game.example/lobby'))).toBeNull();
	});

	it('strips invitation parameters without disturbing unrelated query or hash', () => {
		const url = new URL(
			'https://game.example/join/ROOM99?join=ROOM99&username=aria&theme=dark#top',
		);
		expect(
			stripInvitationParams(url, { keys: ['join', 'username', 'avatar'] }),
		).toBe('/?theme=dark#top');
	});

	it('parses raw lobby codes and full or relative invitation URLs', () => {
		expect(parseLobbyCode('  ABCD-123  ')).toBe('ABCD-123');
		expect(parseLobbyCode('https://game.example/?join=XYZ789')).toBe('XYZ789');
		expect(parseLobbyCode('/join/PATH42')).toBe('PATH42');
		expect(parseLobbyCode('?join=QUERY1')).toBe('QUERY1');
		expect(parseLobbyCode('x')).toBeNull();
		expect(parseLobbyCode('   ')).toBeNull();
	});

	it('handles malformed percent-encoding without throwing and preserves first-value precedence for repeated query params', () => {
		expect(readInvitation(new URL('https://game.example/join/%'))).toBeNull();
		expect(readInvitation(new URL('https://game.example/join/%ZZ'))).toBeNull();
		expect(parseLobbyCode('/join/%')).toBeNull();
		expect(
			readInvitation(
				new URL(
					'https://game.example/?join=FIRST&join=SECOND&username=aria&username=ben',
				),
			),
		).toEqual({
			lobbyCode: 'FIRST',
			params: { username: 'aria' },
		});
	});
});
