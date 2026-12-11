const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function setupLoop(film) {
  const video = film.querySelector("video");
  const toggle = film.querySelector(".film__toggle");
  let userChoice = null;
  let visible = false;

  const sync = () => {
    const play = visible && (userChoice ?? !reducedMotion.matches);
    if (play) video.play().catch(() => film.setAttribute("data-paused", ""));
    else video.pause();
    film.toggleAttribute("data-paused", !play);
    toggle.setAttribute("aria-label", play ? "Pause the film" : "Play the film");
  };

  toggle.addEventListener("click", () => {
    userChoice = film.hasAttribute("data-paused");
    sync();
  });
  reducedMotion.addEventListener("change", sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(film);
}

function setupWatch(film) {
  const button = film.querySelector(".watch__play");
  button.addEventListener("click", () => {
    const video = document.createElement("video");
    video.src = film.dataset.src;
    video.poster = film.querySelector("img").currentSrc;
    video.controls = true;
    video.playsInline = true;
    video.setAttribute("aria-label", button.getAttribute("aria-label"));
    film.replaceChildren(video);
    video.play();
    video.focus();
  });
}

document.querySelectorAll(".film[data-loop]").forEach(setupLoop);
document.querySelectorAll(".film[data-watch]").forEach(setupWatch);
