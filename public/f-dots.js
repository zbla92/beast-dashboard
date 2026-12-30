'use strict';
FEAT.dots = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const TURN = 1650, RING = TURN * 5 / 3, SWING = 617;
  const HALF = [[-10, -10], [-9, -8], [-8, -5.6], [-6.2, -1.3], [-3, 5], [1, 10.4], [4.4, 12], [6.4, 12], [8.2, 11.3], [9.3, 10.5], [10, 10]];
  const AT = [0, .11, .22, .32, .43, .54, .65, .7, .81, .92, 1];
  const at = (x, y, scale = 1) => `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(3)})`;

  const ring = k => Array.from({ length: 56 }, (_, i) => {
    const t = i / 55 * RING, turn = 2 * Math.PI * (t / TURN + k / 3 + 1 / 12), tilt = Math.sin(2 * Math.PI * t / RING);
    return { transform: at(-9 * Math.cos(turn), 5.2 * tilt * Math.sin(turn), 1 + .28 * Math.sin(turn)) };
  });
  const swing = (side, first) => {
    const path = HALF.map(([x, y], i) => ({ transform: at(x * side * .62, y * side * (first ? .62 : -.62)), offset: (AT[i] + (first ? 0 : 1)) / 2 }));
    return first ? [...path, { ...path.at(-1), offset: 1 }] : [{ ...path[0], offset: 0 }, ...path];
  };

  function dot(frames, duration) {
    const el = h('i'), run = el.animate(frames, { duration, iterations: Infinity });
    if (calm.matches) run.pause();
    run[calm.matches ? 'currentTime' : 'startTime'] = 0;
    return el;
  }
  const mark = () => [
    h('span', { class: 'dots ring' }, [0, 1, 2].map(k => dot(ring(k), RING))),
    h('span', { class: 'dots square' }, [[1, true], [-1, true], [1, false], [-1, false]].map(([side, first]) => dot(swing(side, first), SWING * 2))),
  ];
  return { mark };
})();
