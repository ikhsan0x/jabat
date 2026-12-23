/** Runs on every page: the button that leads back to the top, and shows how much has been read. */
const button = document.querySelector<HTMLAnchorElement>(".to-top");

function update(): void {
  if (!button) return;
  const { scrollHeight, clientHeight } = document.documentElement;
  const rest = scrollHeight - clientHeight;
  button.toggleAttribute("data-hidden", window.scrollY < clientHeight);
  button.style.setProperty("--read", String(rest > 0 ? Math.min(1, window.scrollY / rest) : 1));
}

let isWaiting = false;
function updateSoon(): void {
  if (isWaiting) return;
  isWaiting = true;
  requestAnimationFrame(() => {
    isWaiting = false;
    update();
  });
}

button?.addEventListener("click", (event) => {
  event.preventDefault();
  // Smoothly, unless the user wants less motion. See `scroll-behavior` in the style sheet.
  window.scrollTo({ top: 0 });
  // Otherwise the next press of the tab key would lead back to the end of the page.
  document.getElementById("top")?.focus({ preventScroll: true });
});
window.addEventListener("scroll", updateSoon, { passive: true });
window.addEventListener("resize", updateSoon);
update();
