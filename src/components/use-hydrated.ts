import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

/**
 * False for the server render and for the client's hydration render, true from
 * the next render on. A component that reads client-only or late-arriving state
 * (a context another component fills in an effect, window, storage) must show
 * the server's markup first, or React rejects the server HTML (error 418).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
}
