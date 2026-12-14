// Keep the same links and tab order when the full row folds into a disclosure.
export function setupNavigation() {
  const toggle = document.querySelector(".nav__toggle");
  const options = document.getElementById("nav-options");
  const close = () => toggle.setAttribute("aria-expanded", "false");
  const expanded = () => toggle.getAttribute("aria-expanded") === "true";

  toggle.addEventListener("click", () => toggle.setAttribute("aria-expanded", String(!expanded())));
  options.addEventListener("click", (event) => {
    if (event.target.closest("a")) close();
  });

  const dismissOutside = (event) => {
    if (expanded() && !options.contains(event.target) && !toggle.contains(event.target)) close();
  };
  document.addEventListener("click", dismissOutside);
  document.addEventListener("focusin", dismissOutside);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && expanded()) {
      close();
      toggle.focus();
    }
  });
  matchMedia("(max-width: 70rem)").addEventListener("change", close);
}
