import css from "virtual:jabat-styles";

let isApplied = false;

/** Adds the styles to the page, once. */
export function applyStyles(): void {
  if (isApplied) return;
  isApplied = true;
  try {
    // Unlike a <style> element, this needs no exception in a content security policy.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch {
    const element = document.createElement("style");
    element.textContent = css;
    document.head.append(element);
  }
}
