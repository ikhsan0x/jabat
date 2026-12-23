import {
  deriveSessionKeys,
  deriveSessionSecret,
  generateKeyPair,
  open,
  randomSecret,
  seal,
} from "../../packages/core/src/crypto.ts";
import "./site.ts";

const wantsMotion = window.matchMedia("(prefers-reduced-motion: no-preference)").matches;

/** Calls back once, when enough of the element is in view. */
function whenSeen(element: Element, onSeen: () => void): void {
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      onSeen();
    },
    // A line in the lower part of the window, which works for elements of any height.
    { rootMargin: "0px 0px -28% 0px" },
  );
  observer.observe(element);
}

/** Lets the drawings play once they are in view. Without this, they show how they end. */
function playScenes(): void {
  if (!wantsMotion) return;
  for (const scene of document.querySelectorAll<HTMLElement>("[data-scene]")) {
    scene.dataset.scene = "wait";
    whenSeen(scene, () => {
      scene.dataset.scene = "play";
    });
  }
  if (CSS.supports("animation-timeline: view()")) return;
  for (const element of document.querySelectorAll<HTMLElement>(".rise")) {
    element.dataset.rise = "wait";
    whenSeen(element, () => {
      element.dataset.rise = "in";
    });
  }
}

/** Lets the drawing follow the step that is in the middle of the window. */
function followSteps(): void {
  const stage = document.querySelector<HTMLElement>(".flow-stage");
  if (!stage) return;
  stage.dataset.step = "1";
  const steps = document.querySelectorAll<HTMLElement>(".flow-steps li");
  const observer = new IntersectionObserver(
    (entries) => {
      const current = entries.find(({ isIntersecting }) => isIntersecting)?.target;
      if (!(current instanceof HTMLElement)) return;
      stage.dataset.step = current.dataset.step;
      for (const step of steps) step.toggleAttribute("data-current", step === current);
    },
    // A line below the middle, because the drawing covers the upper half on phones.
    { rootMargin: "-62% 0px -37% 0px" },
  );
  for (const step of steps) observer.observe(step);
}

function enableCopying(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
    const label = button.textContent;
    button.hidden = false;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy ?? "");
        button.textContent = "Copied";
      } catch {
        button.textContent = "Failed";
      }
      setTimeout(() => {
        button.textContent = label;
      }, 2000);
    });
  }
}

/** Random nonce, in hex, at the start of every sealed message. */
const NONCE_LENGTH = 48;

/** Seals what the visitor types, and opens it again, like an app and a wallet do. */
function sealMessages(): void {
  const lane = document.querySelector<HTMLElement>(".lane");
  const input = lane?.querySelector("input");
  const cipher = lane?.querySelector(".cipher");
  const output = lane?.querySelector("output");
  if (!lane || !input || !cipher || !output) return;

  const app = generateKeyPair();
  const wallet = generateKeyPair();
  const pairing = randomSecret();
  const appKeys = deriveSessionKeys(
    "app",
    deriveSessionSecret("app", app, wallet.publicKey, pairing),
  );
  const walletKeys = deriveSessionKeys(
    "wallet",
    deriveSessionSecret("wallet", wallet, app.publicKey, pairing),
  );

  let arrival: ReturnType<typeof setTimeout> | undefined;
  const send = (): void => {
    const box = seal(appKeys.send, input.value, appKeys.outbox);
    const nonce = document.createElement("span");
    nonce.textContent = box.slice(0, NONCE_LENGTH);
    cipher.replaceChildren(nonce, box.slice(NONCE_LENGTH));
    lane.toggleAttribute("data-sending", true);
    clearTimeout(arrival);
    arrival = setTimeout(
      () => {
        output.textContent = open(walletKeys.receive, box, walletKeys.inbox);
        lane.toggleAttribute("data-sending", false);
      },
      wantsMotion ? 950 : 0,
    );
  };
  input.addEventListener("input", send);

  // It types the first message itself, until the visitor takes over.
  const message = input.value;
  let typed = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const typeByItself = (): void => {
    if (typed > 0) return;
    timer = setInterval(() => {
      typed++;
      input.value = message.slice(0, typed);
      if (typed === message.length) clearInterval(timer);
      send();
    }, 45);
  };
  const takeOver = (): void => {
    const isTyping = typed > 0 && typed < message.length;
    typed = message.length;
    if (!isTyping) return;
    clearInterval(timer);
    input.value = message;
    send();
  };
  input.addEventListener("focus", takeOver, { once: true });
  if (wantsMotion) whenSeen(lane, typeByItself);
  else send();
}

/** Turns the examples, which are below each other in the page, into tabs. */
function makeTabs(): void {
  const list = document.querySelector<HTMLElement>(".tab-list");
  const panels = [...document.querySelectorAll<HTMLElement>(".panel")];
  if (!list || panels.length === 0) return;
  const marker = document.createElement("span");
  marker.className = "marker";

  const tabs = panels.map((panel, index) => {
    const heading = panel.querySelector("h3");
    const tab = document.createElement("button");
    tab.type = "button";
    tab.id = `tab-${index}`;
    tab.textContent = heading?.textContent ?? "";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    heading?.remove();
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    for (const [line, element] of panel.querySelectorAll<HTMLElement>(".line").entries()) {
      element.style.animationDelay = `${line * 30}ms`;
    }
    return tab;
  });

  const select = (selected: number): void => {
    for (const [index, tab] of tabs.entries()) {
      const isSelected = index === selected;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
      const panel = panels[index];
      if (panel) panel.hidden = !isSelected;
    }
    const { offsetLeft = 0, offsetWidth = 0 } = tabs[selected] ?? {};
    marker.style.transform = `translateX(${offsetLeft}px) scaleX(${offsetWidth})`;
  };
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => select(index));
    tab.addEventListener("keydown", (event) => {
      const last = tabs.length - 1;
      const target = {
        ArrowRight: index === last ? 0 : index + 1,
        ArrowLeft: index === 0 ? last : index - 1,
        Home: 0,
        End: last,
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      select(target);
      tabs[target]?.focus();
    });
  }
  list.setAttribute("role", "tablist");
  list.append(...tabs, marker);
  list.hidden = false;
  const current = (): number => tabs.findIndex((tab) => tab.tabIndex === 0);
  select(0);
  // The width of the letters changes when the typeface is there.
  void document.fonts.ready.then(() => select(current()));
  window.addEventListener("resize", () => select(current()));
}

followSteps();
enableCopying();
makeTabs();
sealMessages();
playScenes();
