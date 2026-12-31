type Answer = (method: string, params: Record<string, unknown>) => unknown;

/** Stands in for the website of the Kisinode wallet, and answers like KIP-7 of Kisinode says. */
export class FakeKisinode {
  readonly account = "0xac74e0f0bcd5b0fa3bbbbf1d8d2b0ab4a5a7ba67";
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  /** Where the windows were opened, and with which look. */
  readonly windows: { url: string; name: string; features: string }[] = [];
  /** Whether the browser refuses to open windows. */
  isBlocked = false;
  /** Whether the user closes the window, instead of answering. */
  isClosed = false;
  /** Who the messages claim to come from. */
  origin = "https://kisinode.kevincode.space";
  /** Answers everything but `connect`. Throw an object with a `code` to refuse. */
  answer: Answer = () => `0x${"ab".repeat(32)}`;

  /** Takes the place of `window.open`. */
  readonly open = (url: string, name: string, features: string): unknown => {
    if (this.isBlocked) return null;
    this.windows.push({ url, name, features });
    const popup = {
      closed: false,
      postMessage: (request: { id: string; method: string; params: object }, to: string) => {
        if (to !== "https://kisinode.kevincode.space") throw new Error(`Sent to ${to}`);
        void this.#take(popup, request);
      },
    };
    setTimeout(() => {
      if (this.isClosed) popup.closed = true;
      else this.#say(popup, { type: "ready" });
    });
    return popup;
  };

  async #take(
    popup: { closed: boolean },
    { id, method, params }: { id: string; method: string; params: object },
  ): Promise<void> {
    this.calls.push({ method, params: { ...params } });
    try {
      const result =
        method === "connect" ? { account: this.account } : await this.answer(method, { ...params });
      this.#say(popup, { type: "answer", id, result });
    } catch (error) {
      this.#say(popup, { type: "answer", id, error });
    }
    popup.closed = true;
  }

  #say(popup: object, message: object): void {
    const event = new Event("message");
    const { origin } = this;
    // The constructor of jsdom takes only its own windows as a source.
    Object.assign(event, { source: popup, origin, data: { kisinode: 1, ...message } });
    window.dispatchEvent(event);
  }
}
