import { createBame } from '@bame/core';
import {
	BameProvider,
	useLocalMatch,
	useMatchResult,
	useProfile,
} from '@bame/react';
import {
	Badge,
	Button,
	Card,
	Container,
	Flex,
	Grid,
	Heading,
	Text,
} from '@radix-ui/themes';
import { lightsOut } from './game';

const bame = createBame({
	games: [lightsOut],
});

function SingleplayerContainer() {
	const { state, status, result, moves, undo, restart } =
		useLocalMatch(lightsOut);
	const { profile, stats } = useProfile('SoloPlayer');
	const matchResult = useMatchResult(status, result);

	return (
		<Container size="1" py="8" px="4">
			<Flex direction="column" align="center" gap="5">
				<Flex direction="column" align="center" gap="1">
					<Heading size="7">Lights Out (Solo)</Heading>
					<Text size="2" color="gray" align="center">
						Turn off all the lights! Clicking a tile toggles it and its adjacent
						neighbors.
					</Text>
				</Flex>

				{profile && stats && (
					<Card size="1">
						<Flex align="center" gap="3">
							<Text size="2">
								Player: <Text weight="bold">{profile.displayName}</Text>
							</Text>
							<Badge color="green" variant="soft">
								Puzzles Solved: {stats.wins}
							</Badge>
						</Flex>
					</Card>
				)}

				{!state ? (
					<Text size="2" color="gray">
						Loading puzzle...
					</Text>
				) : (
					<Flex direction="column" align="center" gap="5">
						<Flex align="center" gap="3">
							<Text size="2" color="gray">
								Moves taken:{' '}
								<Text weight="bold" color="amber">
									{state.movesCount}
								</Text>
							</Text>
							{status === 'active' && state.movesCount > 0 && (
								<Button
									size="1"
									variant="soft"
									color="gray"
									onClick={() => undo()}
								>
									Undo Move
								</Button>
							)}
						</Flex>

						<Grid columns="3" gap="3">
							{state.grid.map((isOn, idx) => (
								<Button
									// biome-ignore lint/suspicious/noArrayIndexKey: fixed 9-tile grid
									key={idx}
									size="4"
									variant={isOn ? 'solid' : 'surface'}
									color={isOn ? 'amber' : 'gray'}
									disabled={status !== 'active'}
									onClick={() => moves.toggle(idx)}
									style={{ width: 88, height: 88 }}
								>
									{isOn ? 'ON' : ''}
								</Button>
							))}
						</Grid>

						{matchResult && (
							<Card>
								<Flex direction="column" align="center" gap="3">
									<Heading size="5" color="green">
										Puzzle Solved in {state.movesCount} moves!
									</Heading>
									<Button onClick={restart}>New Puzzle</Button>
								</Flex>
							</Card>
						)}
					</Flex>
				)}
			</Flex>
		</Container>
	);
}

export default function App() {
	return (
		<BameProvider bame={bame} userId="SoloPlayer">
			<SingleplayerContainer />
		</BameProvider>
	);
}
