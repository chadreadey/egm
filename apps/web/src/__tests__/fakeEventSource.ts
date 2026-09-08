/**
 * Minimal `EventSource` stand-in for tests. Real network SSE is never exercised in this
 * suite — `client.ts`'s `subscribeRunEvents` is driven entirely through this fake so tests
 * can push named events (`"step"`) synchronously and assert on the resulting UI state.
 */
type Listener = (ev: MessageEvent) => void;

export class FakeEventSource {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  private listeners = new Map<string, Listener[]>();
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  close(): void {
    this.closed = true;
  }

  /** Test helper: push a named SSE event with JSON-serializable `data`. */
  emit(type: string, data: unknown): void {
    const event = { data: JSON.stringify(data) } as MessageEvent;
    for (const cb of this.listeners.get(type) ?? []) cb(event);
  }

  static reset(): void {
    FakeEventSource.instances = [];
  }

  static latest(): FakeEventSource {
    const instance = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    if (!instance) throw new Error("no FakeEventSource instance was created");
    return instance;
  }
}
