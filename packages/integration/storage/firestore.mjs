import { firestoreStorage } from '../../storage/firestore/dist/index.js';
import { loadClient } from './clients.mjs';

// Without this variable the client would talk to a real project.
if (!process.env.FIRESTORE_EMULATOR_HOST)
	throw new Error('Set FIRESTORE_EMULATOR_HOST to the emulator');
const { initializeApp } = loadClient('firebase-admin/app');
const { getFirestore } = loadClient('firebase-admin/firestore');

initializeApp({ projectId: 'demo-bame' });
const storage = firestoreStorage(getFirestore());
await storage.indexMatches();

export default storage;
