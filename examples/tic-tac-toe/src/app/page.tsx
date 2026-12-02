'use client';

import { createBame } from '@bame/core';
import {
	BameProvider,
	useBame,
	useLocalMatch,
	useMatchResult,
	useProfile,
} from '@bame/react';
import {
	Badge,
	Button,
	Callout,
	Card,
	Code,
	Container,
	Flex,
	Grid,
	Heading,
	Text,
} from '@radix-ui/themes';
import { ticTacToe } from '../game';

const bame = createBame({
	games: [ticTacToe],
});

const PLAYERS = ['Alice', 'Bob'] as const;

function PlayerScoreCard({ userId }: { userId: string }) {
	const { profile, stats } = useProfile(userId);
	if (!profile || !stats) return null;
	return (
		<Card size="1">
			<Flex align="center" gap="2">
				<Text size="2" weight="bold">
					{profile.displayName}
				</Text>
				<Badge color="green" variant="soft">
					W:{stats.wins}
				</Badge>
				<Badge color="red" variant="soft">
					L:{stats.losses}
				</Badge>
				<Badge color="amber" variant="soft">
					D:{stats.draws}
				</Badge>
			</Flex>
		</Card>
	);
}

function GameLobbyAndTable() {
	const { userId, setUserId } = useBame();
	const {
		matchId,
		state,
		turn,
		status,
		result,
		isMyTurn,
		moves,
		canMove,
		undo,
		forfeit,
		error,
		startMatch,
	} = useLocalMatch(ticTacToe, {
		players: PLAYERS,
		autoStart: false,
		autoSwitchSeat: true,
	});
	const matchResult = useMatchResult(status, result);

	return (
		<Container size="1" py="8" px="4">
			<Flex direction="column" align="center" gap="5">
				<Flex direction="column" align="center" gap="1">
					<Heading size="7">Tic-Tac-Toe</Heading>
					<Text size="2" color="gray">
						Built with <Code>@bame/core</Code> & <Code>@bame/react</Code>
					</Text>
				</Flex>

				<Flex wrap="wrap" justify="center" gap="3">
					{PLAYERS.map((p) => (
						<PlayerScoreCard key={p} userId={p} />
					))}
				</Flex>

				<Card size="1">
					<Flex align="center" gap="2">
						<Text size="2" color="gray">
							Active Seat:
						</Text>
						{PLAYERS.map((player) => {
							const isActive = userId === player;
							return (
								<Button
									key={player}
									type="button"
									aria-pressed={isActive}
									onClick={() => setUserId(player)}
									size="1"
									variant={isActive ? 'solid' : 'soft'}
									color={isActive ? 'indigo' : 'gray'}
								>
									{player}
								</Button>
							);
						})}
					</Flex>
				</Card>

				{!matchId ? (
					<Card size="3">
						<Flex direction="column" align="center" gap="4">
							<Text size="2" color="gray" align="center">
								Start a local 2-player match between Alice (X) and Bob (O).
							</Text>
							<Button size="3" onClick={startMatch}>
								Start Match (Alice vs. Bob)
							</Button>
						</Flex>
					</Card>
				) : !state || !turn ? (
					<Text size="2" color="gray">
						Loading match...
					</Text>
				) : (
					<Flex direction="column" align="center" gap="5">
						{status === 'active' ? (
							<Text size="4" weight="medium">
								Current Turn:{' '}
								<Text weight="bold" color="indigo">
									{turn.currentPlayerId}
								</Text>{' '}
								({turn.currentPlayerIndex === 0 ? 'X' : 'O'})
								{!isMyTurn && (
									<Text size="1" color="amber" ml="2">
										(Switch active seat to {turn.currentPlayerId} to play)
									</Text>
								)}
							</Text>
						) : (
							matchResult && (
								<Flex direction="column" align="center" gap="3">
									<Heading size="6" color="green">
										{matchResult.winner
											? `Winner: ${matchResult.winner}!`
											: 'Draw Game!'}
									</Heading>
									<Button onClick={startMatch}>Play Another Round</Button>
								</Flex>
							)
						)}

						{error && (
							<Callout.Root color="red" size="1">
								<Callout.Text>{error}</Callout.Text>
							</Callout.Root>
						)}

						<Grid columns="3" gap="3">
							{state.board.map((cell, index) => (
								<Button
									// biome-ignore lint/suspicious/noArrayIndexKey: fixed 9-cell board
									key={index}
									size="4"
									variant="surface"
									color={
										cell === 'X' ? 'indigo' : cell === 'O' ? 'green' : 'gray'
									}
									disabled={!canMove('place', index)}
									onClick={() => moves.place(index)}
									style={{ width: 88, height: 88, fontSize: 32 }}
								>
									{cell}
								</Button>
							))}
						</Grid>

						{status === 'active' && (
							<Flex align="center" gap="3">
								<Button
									size="2"
									variant="soft"
									color="gray"
									disabled={turn.number <= 1}
									onClick={() => undo()}
								>
									Undo Move
								</Button>
								<Button
									size="2"
									variant="soft"
									color="red"
									onClick={() => forfeit()}
								>
									Forfeit ({userId})
								</Button>
							</Flex>
						)}

						<Text size="1" color="gray">
							Viewing as seat: <Text weight="bold">{userId}</Text>
						</Text>
					</Flex>
				)}
			</Flex>
		</Container>
	);
}

export default function Page() {
	return (
		<BameProvider bame={bame} userId="Alice">
			<GameLobbyAndTable />
		</BameProvider>
	);
}
