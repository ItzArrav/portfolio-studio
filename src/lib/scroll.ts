import Lenis from "lenis";

let lenis: Lenis | null = null;
let raf = 0;

export function initSmoothScroll(): () => void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  if (lenis) return destroy;

  lenis = new Lenis({
    lerp: 0.09,
    wheelMultiplier: 0.95,
    smoothWheel: true,
    allowNestedScroll: true,
  });

  function loop(time: number) {
    lenis?.raf(time);
    raf = requestAnimationFrame(loop);
  }
  raf = requestAnimationFrame(loop);

  function destroy() {
    cancelAnimationFrame(raf);
    lenis?.destroy();
    lenis = null;
  }
  return destroy;
}

export function scrollToId(id: string, offset = -72) {
  const el = document.getElementById(id);
  if (!el) return;
  if (lenis) {
    lenis.scrollTo(el, { offset, duration: 1.25 });
  } else {
    const top = el.getBoundingClientRect().top + window.scrollY + offset;
    window.scrollTo({ top, behavior: "smooth" });
  }
}

export function scrollToTop() {
  if (lenis) lenis.scrollTo(0, { duration: 1 });
  else window.scrollTo({ top: 0, behavior: "smooth" });
}
