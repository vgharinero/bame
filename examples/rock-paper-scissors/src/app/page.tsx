'use client';

import { createBameClient } from '@bame/core';
import {
	BameProvider,
	useBame,
	useLobby,
	useMatch,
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
	TextField,
} from '@radix-ui/themes';
import { useEffect, useState } from 'react';
import { type RpsChoice, rockPaperScissors } from '../game';

const bameClient = createBameClient({ url: '/api/bame' });

const CHOICES: Array<{ id: RpsChoice; label: string; emoji: string }> = [
	{ id: 'rock', label: 'Rock', emoji: '🪨' },
	{ id: 'paper', label: 'Paper', emoji: '📄' },
	{ id: 'scissors', label: 'Scissors', emoji: '✂️' },
];

function LobbyIdlePanel({
	acting,
	error,
	onCreate,
	onJoinByCode,
}: {
	acting: boolean;
	error: string | null;
	onCreate: () => Promise<unknown>;
	onJoinByCode: (code: string) => Promise<unknown>;
}) {
	const [code, setCode] = useState('');

	return (
		<Card size="3" style={{ width: '100%' }}>
			<Flex direction="column" gap="4">
				<Button size="3" disabled={acting} onClick={() => void onCreate()}>
					Create Lobby (Get Join Code)
				</Button>

				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (code.trim()) void onJoinByCode(code);
					}}
				>
					<Flex gap="2">
						<TextField.Root
							style={{ flex: 1, textTransform: 'uppercase' }}
							placeholder="Enter 6-letter code..."
							value={code}
							onChange={(e) => setCode(e.target.value.toUpperCase())}
						/>
						<Button
							type="submit"
							variant="soft"
							disabled={acting || !code.trim()}
						>
							Join
						</Button>
					</Flex>
				</form>

				{error && (
					<Callout.Root color="red" size="1">
						<Callout.Text>{error}</Callout.Text>
					</Callout.Root>
				)}
			</Flex>
		</Card>
	);
}

function MatchArena({
	matchId,
	onLeave,
}: {
	matchId: string;
	onLeave: () => void;
}) {
	const { userId } = useBame();
	const { view, state, turn, status, result, moves, error } = useMatch(
		rockPaperScissors,
		matchId,
	);
	const matchResult = useMatchResult(status, result);

	if (!view || !state || !turn) {
		return (
			<Text size="2" color="gray">
				Connecting to server match...
			</Text>
		);
	}

	return (
		<Card size="3" style={{ width: '100%' }}>
			<Flex direction="column" align="center" gap="5">
				<Flex justify="between" gap="3" style={{ width: '100%' }}>
					{view.players.map((p) => (
						<Card key={p.id} size="1" style={{ flex: 1 }}>
							<Flex direction="column" align="center" gap="1">
								<Text size="2" weight="bold">
									{p.id} {p.id === userId ? '(You)' : ''}
								</Text>
								<Text size="4" weight="bold" color="indigo">
									Score: {state.scores[p.id] ?? 0} / 2
								</Text>
							</Flex>
						</Card>
					))}
				</Flex>

				{state.lastRound && (
					<Card size="1" variant="surface" style={{ width: '100%' }}>
						<Flex direction="column" align="center" gap="1">
							<Text size="2" weight="bold">
								Round {state.lastRound.round} Reveal
							</Text>
							<Text size="2" color="gray">
								{Object.entries(state.lastRound.choices)
									.map(([id, c]) => `${id}: ${c.toUpperCase()}`)
									.join(' vs. ')}
							</Text>
							<Text size="2" color="green">
								{state.lastRound.winner === 'draw'
									? 'Round Draw!'
									: `${state.lastRound.winner} won the round!`}
							</Text>
						</Flex>
					</Card>
				)}

				{status === 'active' ? (
					<>
						<Text size="2" color="gray">
							Round <Text weight="bold">{state.round}</Text> —{' '}
							{!state.myChoice ? (
								<Text weight="bold" color="green">
									Lock in your secret move!
									{state.chosenPlayerIds.length > 0
										? ' (Opponent has locked in!)'
										: ''}
								</Text>
							) : (
								<Text color="amber">
									You locked in{' '}
									<Text weight="bold">{state.myChoice.toUpperCase()}</Text>.
									Waiting for opponent...
								</Text>
							)}
						</Text>

						<Grid columns="3" gap="3">
							{CHOICES.map((c) => (
								<Button
									key={c.id}
									size="4"
									variant="surface"
									disabled={Boolean(state.myChoice)}
									onClick={() => moves.choose(c.id)}
									style={{ height: 84 }}
								>
									<Flex direction="column" align="center" gap="1">
										<Text size="6">{c.emoji}</Text>
										<Text size="1" weight="bold">
											{c.label}
										</Text>
									</Flex>
								</Button>
							))}
						</Grid>
					</>
				) : (
					matchResult && (
						<Flex direction="column" align="center" gap="3">
							<Heading size="6" color="green">
								{matchResult.winner
									? `🏆 ${matchResult.winner} Wins Best of 3!`
									: 'Match Finished!'}
							</Heading>
							<Button onClick={onLeave}>Back to Lobby</Button>
						</Flex>
					)
				)}

				{error && (
					<Callout.Root color="red" size="1">
						<Callout.Text>{error}</Callout.Text>
					</Callout.Root>
				)}
			</Flex>
		</Card>
	);
}

function OnlineLobbyFlow() {
	const { profile, stats } = useProfile();
	const {
		lobby,
		matchId,
		isHost,
		canStart,
		acting,
		error,
		create,
		joinByCode,
		start,
		leave,
		reset,
	} = useLobby();

	const handleLeave = async () => {
		if (lobby?.status === 'open') {
			await leave().catch(() => reset());
		} else {
			reset();
		}
	};

	return (
		<>
			{profile && stats && (
				<Card size="1">
					<Flex align="center" gap="2">
						<Text size="2">
							Connected as <Text weight="bold">{profile.displayName}</Text>
						</Text>
						<Badge color="green" variant="soft">
							Wins: {stats.wins}
						</Badge>
						<Badge color="red" variant="soft">
							Losses: {stats.losses}
						</Badge>
					</Flex>
				</Card>
			)}

			{matchId ? (
				<MatchArena matchId={matchId} onLeave={() => void handleLeave()} />
			) : lobby ? (
				<Card size="3" style={{ width: '100%' }}>
					<Flex direction="column" align="center" gap="4">
						<Text size="2" color="gray">
							Share this Join Code in a second browser tab:
						</Text>
						<Badge size="3" color="indigo" variant="soft">
							{lobby.code ?? 'Public'}
						</Badge>
						<Text size="2" color="gray">
							Players ({lobby.members.length}/{lobby.maxPlayers}):{' '}
							<Text weight="bold">
								{lobby.members.map((m) => m.userId).join(', ')}
							</Text>
						</Text>
						<Flex gap="2" style={{ width: '100%' }}>
							{isHost && canStart && (
								<Button
									color="green"
									style={{ flex: 1 }}
									onClick={() => void start().catch(() => {})}
								>
									Start Online Match
								</Button>
							)}
							<Button
								variant="soft"
								color="gray"
								onClick={() => void handleLeave()}
							>
								Leave
							</Button>
						</Flex>
					</Flex>
				</Card>
			) : (
				<LobbyIdlePanel
					acting={acting}
					error={error}
					onCreate={() =>
						create({ game: rockPaperScissors, isPrivate: true }).catch(
							() => null,
						)
					}
					onJoinByCode={(c) => joinByCode(c).catch(() => null)}
				/>
			)}
		</>
	);
}

export default function Page() {
	const [userId, setUserId] = useState('Player-100');

	useEffect(() => {
		setUserId(`Player-${Math.floor(100 + Math.random() * 900)}`);
	}, []);

	return (
		<BameProvider bame={bameClient} userId={userId} onUserIdChange={setUserId}>
			<Container size="1" py="8" px="4">
				<Flex direction="column" align="center" gap="5">
					<Flex direction="column" align="center" gap="1">
						<Heading size="7" align="center">
							Rock-Paper-Scissors (Online Server)
						</Heading>
						<Text size="2" color="gray" align="center">
							Open this page in two browser tabs! Powered by{' '}
							<Code>createBameHandler</Code> & <Code>createBameClient</Code>.
						</Text>
					</Flex>

					<Flex align="center" gap="2">
						<Text size="2" color="gray">
							Your Tab Player ID:
						</Text>
						<TextField.Root
							size="2"
							value={userId}
							onChange={(e) => setUserId(e.target.value)}
						/>
					</Flex>

					<OnlineLobbyFlow />
				</Flex>
			</Container>
		</BameProvider>
	);
}
