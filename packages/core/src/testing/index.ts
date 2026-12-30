/** `@bame/core/testing`: helpers for game and adapter tests (never imported by runtime code). */
export {
	type ContractConfigCase,
	defineGameContract,
	type GameContractSpec,
	type SampledMove,
	type TestCaseFn,
	type TestSuiteFn,
} from './contract.js';
export {
	checkReplayConsistency,
	type ReplayConsistencyReport,
} from './replay-consistency.js';
export { type SimulateOptions, type Simulation, simulate } from './simulate.js';
export {
	defineStorageContract,
	type StorageContractSpec,
} from './storage-contract.js';
