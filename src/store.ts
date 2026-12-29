import { useSyncExternalStore } from "react";

type Listener = () => void;

/** A value outside of React that components can follow. */
export class Store<T> {
  private readonly listeners = new Set<Listener>();
  constructor(protected value: T) {}
  readonly get = () => this.value;
  readonly subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  protected set(value: T) {
    this.value = value;
    this.listeners.forEach((listener) => listener());
  }
}

export const useStore = <T>(store: Store<T>) =>
  useSyncExternalStore(store.subscribe, store.get, store.get);
