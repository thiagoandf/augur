// Loaded as a classic, blocking script in <head> so the saved theme applies
// before first paint (no flash of the wrong theme).
(() => {
  const STORAGE_KEY = "augur-theme";
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "light" || saved === "dark") root.dataset.theme = saved;

  const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : media.matches);

  const SUN =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';

  function sync(button: HTMLButtonElement): void {
    const dark = isDark();
    button.innerHTML = dark ? SUN : MOON;
    button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    button.title = button.getAttribute("aria-label")!;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]"));
    for (const button of buttons) {
      sync(button);
      button.addEventListener("click", () => {
        const next = isDark() ? "light" : "dark";
        root.dataset.theme = next;
        localStorage.setItem(STORAGE_KEY, next);
        buttons.forEach(sync);
      });
    }
    media.addEventListener("change", () => buttons.forEach(sync));
  });
})();
