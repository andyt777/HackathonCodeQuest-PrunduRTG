/**
 * Runtime configuration. EXPO_PUBLIC_* variables are inlined at build time by Expo.
 * Android emulator → host machine is 10.0.2.2; for a physical phone use the HTTPS tunnel URL.
 */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:8000';

/**
 * `real` (default): real accounts, end-to-end encryption, the FastAPI server.
 * `mock`: synthetic data and demo personas, for working on the UI without a backend.
 */
export const API_MODE: 'real' | 'mock' = process.env.EXPO_PUBLIC_API_MODE === 'mock' ? 'mock' : 'real';
