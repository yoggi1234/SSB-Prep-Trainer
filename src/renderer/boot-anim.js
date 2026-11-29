/*
 * The opening sheet's weapon scene: one of seven short loops, picked at random
 * on every start. Original drawings in plain SVG; the motion is CSS keyframes
 * in styles.css (.bs-*), so prefers-reduced-motion stops it. Runs before
 * app.js and also records when the page started, for the five-second minimum.
 *
 * Drawing rule: anything that moves sits inside a parent <g> whose transform
 * attribute puts it in place (a muzzle, a pivot, a shoulder) and the CSS
 * animation only moves the child around that local origin. So every piece is
 * already where it belongs before or without the animation, never at 0,0.
 */
(function () {
  'use strict';
  window.__bootAt = Date.now();

  // ---- tiny SVG helpers -------------------------------------------------
  function at(x, y, s, extra) {
    return '<g transform="translate(' + x + ' ' + y + ')' + (extra ? ' ' + extra : '') + '">' + s + '</g>';
  }
  function grp(cls, s) { return '<g class="' + cls + '">' + s + '</g>'; }
  function path(cls, d) { return '<path class="' + cls + '" d="' + d + '"/>'; }
  function circ(cls, x, y, r) { return '<circle class="' + cls + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>'; }
  function ell(cls, x, y, rx, ry) { return '<ellipse class="' + cls + '" cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '"/>'; }
  function rect(cls, x, y, w, h, rx) {
    return '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + (rx ? ' rx="' + rx + '"' : '') + '/>';
  }
  function rot(a) { return 'rotate(' + a + ')'; }

  var ground = rect('bs-ground', -10, 122, 340, 2.4, 1.2);

  // A soldier standing on (0,0) facing +x. Legs, upper body (hinged at the
  // hip, 0,-14) and arm (hinged at the shoulder) are separate groups so a
  // scene can crouch, bend or swing them. armRest is the arm's resting angle.
  function soldier(o) {
    var t = o.tone || 'bs-g';
    return grp(o.legs || '', path(t, 'M-3.5 -15.5 H3.7 L4.9 0 H1.5 L0.2 -8.6 L-1.2 0 H-4.6 Z')) +
      at(0, -14, grp(o.up || '',
        rect(t, -4.2, -12.6, 8.4, 13.4, 2.6) +
        circ(t, 0.7, -15.7, 3.3) +
        path(t, 'M-3.9 -16.2 A4.7 4.4 0 0 1 5.1 -17 L6.3 -15.6 H-4.3 Z') +
        at(0.7, -10.6, grp(o.arm || '', (o.hold || '') + rect(t, -1.7, -1.7, 14.6, 3.4, 1.7)), rot(o.armRest || 60))));
  }
  // A crewman kneeling on (0,0) facing +x; the arm is hinged at the shoulder.
  function kneeler(t, armAngle, armCls) {
    return path(t, 'M-4 -13.5 H3 L9.4 -11.5 L10 0 H6.8 L6.4 -8 L1.2 -8.6 L-1.4 -2.4 L-9.6 -0.6 L-9.6 -3.4 L-4.4 -5 Z') +
      rect(t, -4.2, -25, 8.2, 13, 2.6) + circ(t, 0.7, -28.2, 3.2) +
      path(t, 'M-3.7 -28.7 A4.5 4.2 0 0 1 4.9 -29.5 L6 -28.2 H-4.1 Z') +
      at(0.7, -22.6, grp(armCls || '', rect(t, -1.6, -1.6, 12.6, 3.2, 1.6)), rot(armAngle));
  }
  // Road or gun wheel: tyre, rim, hub.
  function wheel(x, y, r, tyre) {
    return circ(tyre || 'bs-d', x, y, r) + circ('bs-g', x, y, r * 0.64) + circ('bs-d', x, y, r * 0.26);
  }
  // Muzzle flash pointing along +x from the origin (the muzzle tip).
  function flash(big) {
    var s = path('bs-f', 'M0 -3 L8 -8.5 L9.5 -3.6 L25 0 L9.5 3.6 L8 8.5 L0 3 Z') +
      path('bs-y', 'M0 -2 L7 -3.8 L16 0 L7 3.8 L0 2 Z') + circ('bs-w', 2.2, 0, 2.8);
    if (big) s = path('bs-f', 'M-5 -3 L-9 -12 L-1 -4 Z M-5 3 L-9 12 L-1 4 Z') + s;
    return s;
  }
  // A soft puff of smoke centred on the origin.
  function puff(cls) {
    return grp(cls, circ('bs-s', 0, 0, 6.5) + circ('bs-s', 6.5, -3, 5.5) + circ('bs-s', -5.5, -2, 5) +
      circ('bs-s', 1.5, -7, 5) + circ('bs-s', 9, 2, 4.2) + circ('bs-s', -9, 2, 3.6));
  }
  function dust(cls, w) {
    return grp(cls, ell('bs-du', 0, -2.5, w, 4) + ell('bs-du', -w * 0.45, -4, w * 0.5, 4.5) + ell('bs-du', w * 0.5, -3.5, w * 0.45, 4));
  }
  // Exhaust flame pointing along -x from the origin (a nozzle).
  function plume(cls, len) {
    return grp(cls, path('bs-f', 'M0 -2.8 L' + (-len * 0.45) + ' -1.6 L' + (-len) + ' 0 L' + (-len * 0.45) + ' 1.6 L0 2.8 Z') +
      path('bs-y', 'M0 -1.6 L' + (-len * 0.5) + ' 0 L0 1.6 Z'));
  }

  // ---- 1 towed gun: the loader rams a shell, the gun elevates and fires ----
  // Trunnion at (168,92). The barrel group rests at 8 degrees (loading) and
  // the CSS lifts it a further 14 to fire; shell, flash and round live in the
  // same rotated frame, so they always line up with the breech and muzzle.
  var SHELL = rect('bs-br', -77, -3, 17, 6, 1) + path('bs-br', 'M-60.6 -3 Q-56 -2.8 -54 0 Q-56 2.8 -60.6 3 Z') + rect('bs-n', -72.5, -3, 1.3, 6);
  var UPSHELL = function (x) { return rect('bs-br', x, 103, 4.4, 10, 0.8) + path('bs-br', 'M' + x + ' 103.4 Q' + (x + 2.2) + ' 96.6 ' + (x + 4.4) + ' 103.4 Z') + rect('bs-n', x, 105.6, 4.4, 0.8); };
  var s1 = ground +
    // ammunition: two rounds standing behind a box, and the second crewman
    // who hands the next round to the loader
    UPSHELL(43) + UPSHELL(49.4) + rect('bs-d', 39, 112.6, 20, 9.4, 1) + rect('bs-n', 39, 115.2, 20, 0.8) +
    grp('bs-lay', at(69, 122, kneeler('bs-g', 38, 'bs-larm2'))) +
    grp('bs-jolt',
      path('bs-g bs-o', 'M171 102 L175 110 L99 121.8 L92 121.8 L90.5 118.6 Z') +
      path('bs-d', 'M88 114.6 L95 116 L94 122 L89 122 Z') +
      path('bs-g', 'M155 110 L159 89.5 L178 89.5 L182 110 Z')) +
    at(87.6, 122, grp('bs-ldr', soldier({ arm: 'bs-larm', armRest: 32 }))) +
    grp('bs-jolt',
      at(168, 92, grp('bs-elev',
        grp('bs-shell', SHELL) +
        rect('bs-d', -18, -8.2, 52, 4.4, 2.2) +
        grp('bs-rec',
          rect('bs-g', -40, -5.6, 14, 11.2, 1.6) + rect('bs-d', -37, -8, 7, 3, 1) +
          path('bs-g', 'M-27 -3.6 L104 -2.5 L104 2.5 L-27 3.6 Z') +
          rect('bs-g', 103, -4.5, 10, 9, 1.6) + rect('bs-n', 107.4, -4.5, 1.2, 9)) +
        rect('bs-g', -24, -2.4, 56, 8.4, 2) +
        at(113, 0, grp('bs-fl', flash(true))) +
        at(113, 0, grp('bs-trc', rect('bs-tr', -9, -1.1, 12, 2.2, 1.1) + circ('bs-w', 2, 0, 1.4)))
      ), rot(-8)) +
      path('bs-g bs-o', 'M175.5 106 L172.5 73.5 L187 69.5 L191 106 Z') +
      wheel(168, 108.5, 13.5)) +
    at(273, 50, puff('bs-smk')) +
    at(262, 122, dust('bs-dst', 22));

  // ---- 2 mortar: bomb held over the muzzle, dropped in, fired out ----
  // Tube on its ball joint at (150,117), 55 degrees. The bomb is drawn in the
  // tube's own frame and BEFORE the tube, so it slides into the muzzle and
  // later leaves it along the bore. The loader lifts the next bomb in his
  // hands (bs-bomb2, in his arm's frame) and hands over to bs-bomb at the
  // exact spot where the two coincide. The whole group is drawn 1.3x.
  var BOMB = path('bs-br', 'M-10.1 -3.2 H-6.5 L-4.5 -1.2 V1.2 L-6.5 3.2 H-10.1 Z') + rect('bs-br', -8.5, -1, 4.4, 2) +
    path('bs-br', 'M-5.5 -1.5 C-1.5 -2.4 1 -3.6 3.5 -3.6 C6.7 -3.6 8.7 -2 9.1 0 C8.7 2 6.7 3.6 3.5 3.6 C1 3.6 -1.5 2.4 -5.5 1.5 Z') +
    rect('bs-br', 8.4, -0.9, 2, 1.8, 0.5) + rect('bs-n', 2.6, -3.6, 0.9, 7.2) + rect('bs-n', -6.6, -3.2, 0.7, 6.4);
  var s2 = ground + at(155, 122, at(-155, -122,
    grp('bs-mate', at(124, 122, kneeler('bs-d', -8))) +
    path('bs-d', 'M162 98 L168.5 121.8 L165.4 121.8 L160 99.5 Z') +
    path('bs-g', 'M133 121.8 L138.5 116 L161.5 116 L167 121.8 Z') +
    at(150, 117, grp('bs-tube',
      at(47.5, 0, grp('bs-bomb', BOMB)) +
      circ('bs-g', 0, 0, 4) +
      path('bs-g', 'M-2 -3.3 L36 -3 L36 3 L-2 3.3 Z') +
      rect('bs-g', 33.8, -3.8, 3, 7.6, 0.8) +
      rect('bs-g', 21.5, -4.4, 4.5, 8.8, 1) +
      at(36.8, 0, grp('bs-mfl', flash(false)))
    ), rot(-55)) +
    path('bs-g', 'M163 96.5 L177.4 121.8 L173.8 121.8 L160.6 98.6 Z') +
    rect('bs-g', 166.4, 101, 3.4, 9, 1.2) + circ('bs-d', 168.1, 111, 2.4) +
    at(185.5, 122, soldier({ legs: 'bs-mlegs', up: 'bs-mup', arm: 'bs-marm', armRest: -51,
      hold: at(19.76, -6.28, grp('bs-bomb2', BOMB), rot(-74)) }), 'scale(-1 1)') +
    // ammunition box behind the loader: the next bomb comes up out of it
    rect('bs-d', 191, 108, 15, 15.6, 1) + rect('bs-n', 191, 110.8, 15, 0.8) +
    at(172, 84, puff('bs-msmk')) +
    at(150, 122, dust('bs-mdst', 20))), 'scale(1.3)');

  // ---- 3 helicopter: rotors turning, lifts off, dips the nose, flies away ----
  var HELI =
    path('bs-g', 'M122 89 L66 91.6 L66 95.6 L122 101 Z') +
    path('bs-g', 'M70.5 95.5 L60.5 71.5 L54 71.5 L59.5 96.5 Z') +
    path('bs-g', 'M77 95.6 H92 L94 98.4 H79 Z') +
    circ('bs-trd', 57.5, 80, 7.6) +
    at(57.5, 80, grp('bs-trot', rect('bs-g', -7.6, -0.95, 15.2, 1.9, 0.95) + rect('bs-g', -0.95, -7.6, 1.9, 15.2, 0.95))) +
    circ('bs-d', 57.5, 80, 1.7) +
    path('bs-g', 'M141.5 108 L137 119.4 H140.4 L145 108 Z M179.5 108 L184 119.4 H187.4 L183 108 Z') +
    path('bs-g', 'M124 118.8 H198 Q202.5 118.8 204 115 L206 115.6 Q204.6 121.6 198 121.6 H124 Q122.6 121.6 122.6 120.2 Q122.6 118.8 124 118.8 Z') +
    path('bs-g', 'M120 99 C120 89 128 84 142 84 H178 C192 84 202 89 207 97 C209 101.5 206.5 107.5 200 109 H130 C124 109 120 105 120 99 Z') +
    path('bs-g', 'M135 84.5 C137 78.5 143.5 76.5 151 76.5 H168 C174 76.5 178.5 80 180.5 84.5 Z') +
    rect('bs-d', 128.5, 80.5, 9, 4.2, 1.8) +
    path('bs-n', 'M184 88.6 C193 89 199.6 92.2 203.6 97.6 L186 97.6 Z') +
    rect('bs-n', 158.5, 89, 15, 7, 2) + rect('bs-n', 150, 88, 1, 19) +
    rect('bs-g', 155.6, 70.5, 4, 7) + rect('bs-g', 152.6, 68.8, 10, 3, 1.5) +
    ell('bs-disc', 157.6, 69.6, 66, 4.6) +
    at(157.6, 69.6, '<g transform="scale(1 0.07)">' + grp('bs-rot', '<path class="bs-bl" d="M-66 0 H66 M0 -66 V66"/>') + '</g>');
  var s3 = ground +
    at(160, 122, grp('bs-hsh', ell('bs-sh', 0, 0, 42, 2.2))) +
    at(160, 122, dust('bs-hdst', 30)) +
    at(160, 100, grp('bs-heli', at(-160, -100, HELI)));

  // ---- 4 tank: lays the gun, fires, rocks on its suspension ----
  var tWheels = '';
  for (var i = 0; i < 6; i++) tWheels += wheel(92 + i * 22, 114.6, 6.6, 'bs-g');
  var s4 = ground +
    at(68, 95, puff('bs-ex1')) + at(68, 95, puff('bs-ex2')) +
    path('bs-d', 'M77 103.5 H221 C228 103.5 232 108.5 229.5 113.4 L225.6 120 C224.6 121.4 223 121.9 221 121.9 H81 C78 121.9 76.4 121 75.4 119.6 L70.6 112.4 C68.6 107.4 71.6 103.5 77 103.5 Z') +
    tWheels + wheel(77.5, 110.5, 5.2, 'bs-g') + wheel(220.5, 110.5, 4.8, 'bs-g') +
    at(70, 104, grp('bs-hull', at(-70, -104,
      path('bs-g', 'M66 96 L70 92 H206 L238 101.4 L236 105 H70 L66 103 Z') +
      path('bs-g bs-o', 'M73 101 H226 L231 107.6 H73 Z') +
      rect('bs-n', 112, 101.6, 0.8, 5.6) + rect('bs-n', 150, 101.6, 0.8, 5.6) + rect('bs-n', 188, 101.6, 0.8, 5.6) +
      path('bs-g', 'M99 92 L103 82 L112 79 H178 L196 84.5 L199.5 92 Z') +
      rect('bs-n', 104, 86, 22, 0.8) +
      path('bs-g', 'M121 79.5 L122.5 74.5 H136.5 L138 79.5 Z') +
      path('bs-g', 'M124 75 L118.6 68.4 L121.2 67 L127.4 74.6 Z') +
      path('bs-ln', 'M131 73.4 L148 71.4') + path('bs-ln', 'M109 80 Q107 66 101 52') +
      circ('bs-d', 186, 87.4, 1.5) + circ('bs-d', 190.4, 87.4, 1.5) +
      at(196, 88.4, grp('bs-tgun',
        rect('bs-g', -4, -5.2, 9, 10.4, 2) +
        grp('bs-trec',
          path('bs-g', 'M2 -1.9 L92 -1.6 L92 1.6 L2 1.9 Z') + rect('bs-g', 40, -2.9, 13, 5.8, 2.6) +
          rect('bs-g', 89.5, -2.2, 4, 4.4, 1) + rect('bs-n', 24, -1.9, 0.7, 3.8) + rect('bs-n', 66, -1.7, 0.7, 3.4)) +
        at(93.5, 0, grp('bs-tfl', flash(true))) +
        at(93.5, 0, grp('bs-ttr', rect('bs-tr', -12, -1.2, 16, 2.4, 1.2) + circ('bs-w', 3, 0, 1.5)))
      ))
    ))) +
    at(292, 84, puff('bs-tsmk')) +
    at(270, 122, dust('bs-tdst', 26));

  // ---- 5 BMP: turret cannon fires two short bursts ----
  var bWheels = '';
  for (var j = 0; j < 6; j++) bWheels += wheel(87 + j * 23.6, 115.6, 6.2, 'bs-g');
  var s5 = ground +
    path('bs-d', 'M74 106.6 H219 C225.6 106.6 228.8 111 226.6 115.4 L223 120.6 C222 121.6 220.8 121.9 219 121.9 H80 C77.6 121.9 76 121.2 75 120 L70.4 113.6 C68.6 109.6 70.6 106.6 74 106.6 Z') +
    circ('bs-g', 105, 108.6, 1.9) + circ('bs-g', 140, 108.6, 1.9) + circ('bs-g', 175, 108.6, 1.9) +
    bWheels + wheel(222, 112.2, 4.8, 'bs-g') + wheel(74.6, 112.4, 4.4, 'bs-g') +
    at(150, 104, grp('bs-bhull', at(-150, -104,
      // low hull with the long, flat wedge nose of the BMP
      path('bs-g', 'M63 100 L67 93 H162 L233 102 L235 104.2 L229 106.6 H67 L62.5 104.2 Z') +
      path('bs-n', 'M188 96.8 L194 97.6 L193.6 98.4 L187.6 97.6 Z M200 98.3 L206 99.1 L205.6 99.9 L199.6 99.1 Z M212 99.8 L218 100.6 L217.6 101.4 L211.6 100.6 Z') +
      circ('bs-n', 92, 100.4, 1.2) + circ('bs-n', 110, 100.4, 1.2) + circ('bs-n', 128, 100.4, 1.2) +
      path('bs-g', 'M79 93 L81.5 90 H95.5 L98 93 Z') +
      path('bs-g', 'M134 93 L139.5 84 H163 L171 93 Z') +
      rect('bs-g', 138.6, 80.8, 8, 3.6, 1.4) +
      rect('bs-g', 147, 75.8, 22, 3.6, 1.8) + rect('bs-g', 155.5, 79, 3, 5.4) + rect('bs-d', 168, 76.2, 1.4, 2.8) +
      at(170, 88.6, grp('bs-bgun',
        rect('bs-g', -3, -2.4, 14, 4.8, 1.4) +
        grp('bs-brec', path('bs-g', 'M0 -1.15 L76 -0.95 L76 0.95 L0 1.15 Z') + rect('bs-g', 73.5, -1.6, 4.6, 3.2, 0.8)) +
        at(78, 0, grp('bs-bfl', flash(false))) +
        at(78, 0, grp('bs-bt bs-bt1', rect('bs-tr', -9, -0.9, 12, 1.8, 0.9) + circ('bs-w', 2.4, 0, 1.1))) +
        at(78, 0, grp('bs-bt bs-bt2', rect('bs-tr', -9, -0.9, 12, 1.8, 0.9) + circ('bs-w', 2.4, 0, 1.1))) +
        at(78, 0, grp('bs-bt bs-bt3', rect('bs-tr', -9, -0.9, 12, 1.8, 0.9) + circ('bs-w', 2.4, 0, 1.1)))
      ), rot(-6))
    ))) +
    at(251, 79, puff('bs-bsmk'));

  // ---- 6 missile: the erector raises, the missile lights and climbs away ----
  // Erector hinged at (62,100). Missile, rail and the ram's piston rotate
  // with it; the flight path is in the erector's own frame, so it leaves
  // straight along the rail before it curves.
  var MISSILE = rect('bs-g', -44, -3.4, 76, 6.8, 1.2) +
    path('bs-g', 'M31.6 -3.4 Q40 -3.2 44.4 0 Q40 3.2 31.6 3.4 Z') +
    path('bs-g', 'M-44 -3.4 H-36 L-41.6 -9.8 H-45.2 Z M-44 3.4 H-36 L-41.6 9.8 H-45.2 Z') +
    path('bs-g', 'M6 -3.4 H11 L9 -6.4 H7 Z M6 3.4 H11 L9 6.4 H7 Z') +
    rect('bs-n', 26, -3.4, 0.9, 6.8) + rect('bs-n', -20, -3.4, 0.9, 6.8) + rect('bs-d', -46.4, -2.4, 2.6, 4.8, 0.6) +
    at(-46.4, 0, plume('bs-mpl', 26));
  var s6 = ground +
    '<path class="bs-trail bs-mtrail" pathLength="100" d="M61.7 91.3 L133.1 27.1 L139 21.8 L145 16.4 L151 11 L157.1 5.7 L163.3 0.6 L169.5 -4.4 L175.9 -9.2 L182.4 -14 L184.5 -15.4"/>' +
    at(140, 104.5, grp('bs-cyl', rect('bs-d', 0, -2.4, 28, 4.8, 1.4)), rot(-177.14)) +
    path('bs-g', 'M54 111 V104 H238 V111 Z') +
    path('bs-g', 'M206 104 V91 Q206 86.5 210.5 86.5 H229 L240.5 98 L242 111 H206 Z') +
    path('bs-n', 'M224.6 89.6 H229 L237.4 98 H224.6 Z') + rect('bs-n', 210.5, 90.5, 10, 6.6, 1.2) +
    rect('bs-g', 152, 95.5, 4, 9) + path('bs-g', 'M55 104 L62 96 L69 104 Z') +
    wheel(78, 114.5, 7.4) + wheel(100, 114.5, 7.4) + wheel(162, 114.5, 7.4) + wheel(222, 114.5, 7.4) +
    at(62, 100, grp('bs-rail',
      at(40, 2.6, grp('bs-rod', rect('bs-g', 0, -1.2, 32, 2.4, 1.2)), rot(2.86)) +
      rect('bs-g', 0, -1.6, 100, 3.6, 1) + rect('bs-d', 14, -3.4, 4, 2, 0.6) + rect('bs-d', 80, -3.4, 4, 2, 0.6) +
      at(52, -6.6, grp('bs-msl', MISSILE))
    )) +
    at(64, 112, puff('bs-ls1')) + at(42, 116, puff('bs-ls2')) + at(88, 116, puff('bs-ls3'));

  // ---- 7 air defence: radar locks on, interceptor leaves the rail, hits ----
  // Threat flies a straight line to the meeting point (264,30); the
  // interceptor leaves its rail along the rail and curves onto the same point.
  // The radar dish (and its beam) follows the threat.
  var INTERCEPTOR = rect('bs-g', -20, -2.6, 38, 5.2, 1) + path('bs-g', 'M17.6 -2.6 Q24 -2.4 27.4 0 Q24 2.4 17.6 2.6 Z') +
    path('bs-g', 'M-20 -2.6 H-14 L-18 -7.4 H-21 Z M-20 2.6 H-14 L-18 7.4 H-21 Z') +
    rect('bs-n', 12, -2.6, 0.8, 5.2) + at(-20.5, 0, plume('bs-ipl', 20));
  var THREAT = rect('bs-g', -16, -2.3, 30, 4.6, 1) + path('bs-g', 'M13.6 -2.3 Q19 -2 22 0 Q19 2 13.6 2.3 Z') +
    path('bs-g', 'M-16 -2.3 H-11 L-14.6 -6.6 H-17 Z M-2 2.3 H6 L1 6.6 H-1 Z') + at(-16.4, 0, plume('bs-tpl', 14));
  var s7 = ground +
    '<path class="bs-trail bs-ttrail" pathLength="100" d="M425.7 -45.4 L298.8 13.8"/>' +
    '<path class="bs-trail bs-itrail" pathLength="100" d="M159.4 91.6 L190.5 60.5 L193.5 57.9 L196.7 55.5 L200 53.2 L203.5 51.2 L207 49.3 L210.6 47.5 L214.2 45.8 L217.9 44.3 L218.3 44.1"/>' +
    // radar truck
    path('bs-g', 'M22 112 V106 H100 V112 Z') + path('bs-g', 'M84 106 V93 Q84 90 87 90 H96 L103 98 V112 H84 Z') +
    path('bs-n', 'M94 92.6 H96 L101 98.4 H94 Z') +
    rect('bs-d', 26, 99, 30, 7, 1.4) + path('bs-g', 'M58 106 L62 88 H68 L72 106 Z') +
    // tracking dish on its pedestal: a bowl seen from the side, feed horn on struts
    at(65, 84, grp('bs-dish',
      '<path class="bs-beam" d="M8 0 L230 -8 L230 8 Z"/>' +
      path('bs-g', 'M2 -15 C-8 -12 -8 12 2 15 Z') + ell('bs-d', 2, 0, 2.6, 15) +
      path('bs-ln', 'M3 -13 L14 0 L3 13 M3 0 H14') + circ('bs-g', 14.6, 0, 1.8)
    ), rot(-25)) + circ('bs-g', 65, 84, 3) +
    wheel(36, 114.8, 6.6) + wheel(54, 114.8, 6.6) + wheel(92, 114.8, 6.6) +
    // launcher
    path('bs-g', 'M126 112 V106 H222 V112 Z') + path('bs-g', 'M200 106 V93 Q200 90 203 90 H213 L222 99 V112 H200 Z') +
    path('bs-n', 'M211 92.6 H213 L219.6 99 H211 Z') +
    path('bs-g', 'M147 106 L151 98 H169 L173 106 Z') +
    // launcher frame: pivot (160,100), 45 degrees; the far missile stays, the
    // near one (the interceptor) runs out along the rail
    at(160, 100,
      at(22, -12.4, rect('bs-d', -18, -2.4, 34, 4.8, 1) + path('bs-d', 'M15.6 -2.4 Q21 -2.2 24 0 Q21 2.2 15.6 2.4 Z') + path('bs-d', 'M-18 -2.4 H-13 L-16.4 -6.6 H-19 Z')) +
      rect('bs-d', -2, -10, 62, 2.4, 1) +
      at(26, -6.4, grp('bs-int', INTERCEPTOR)) +
      rect('bs-g', -3, -1.6, 66, 3.4, 1) + rect('bs-g', 6, -3.6, 4, 2.4, 0.6) + rect('bs-g', 44, -3.6, 4, 2.4, 0.6),
    rot(-45)) +
    path('bs-g', 'M153 100.5 L160 93.5 L167 100.5 Z') +
    wheel(140, 114.8, 6.6) + wheel(160, 114.8, 6.6) + wheel(208, 114.8, 6.6) +
    at(162, 92, puff('bs-lsm')) +
    at(283.94, 20.7, grp('bs-thr', THREAT), rot(155)) +
    // the burst, centred where the two noses meet
    at(264, 30, grp('bs-boom',
      grp('bs-ring', circ('bs-rg', 0, 0, 6)) +
      grp('bs-spk', '<path class="bs-spl" d="M5 -1.5 L10.6 -3.8 M-4.6 2.6 L-9.6 6 M1.2 5.6 L2.6 11.6 M-1.8 -5.4 L-3.8 -10.8 M4.8 3.6 L8.8 7.6 M-5.6 -1.2 L-11.6 -2.6 M2.6 -4.8 L5.4 -8.4"/>') +
      grp('bs-fire', circ('bs-f', 0, 0, 6.2) + circ('bs-y', 0, 0, 4.6) + circ('bs-w', 0, 0, 2.4)) +
      puff('bs-bsm') +
      grp('bs-deb bs-deb1', rect('bs-y', -1.4, -0.6, 2.8, 1.2, 0.6)) +
      grp('bs-deb bs-deb2', rect('bs-g', -1.6, -0.7, 3.2, 1.4, 0.6)) +
      grp('bs-deb bs-deb3', rect('bs-y', -1.2, -0.6, 2.4, 1.2, 0.6)) +
      grp('bs-deb bs-deb4', rect('bs-g', -1.4, -0.7, 2.8, 1.4, 0.6))
    ));

  var SCENES = [
    { name: 'Artillery gun: load and fire', svg: s1 },
    { name: 'Mortar: drop the bomb and fire', svg: s2 },
    { name: 'Helicopter: lift off', svg: s3 },
    { name: 'Tank: main gun fires', svg: s4 },
    { name: 'BMP: cannon bursts', svg: s5 },
    { name: 'Missile: launch', svg: s6 },
    { name: 'Air defence: track and intercept', svg: s7 }
  ];

  // Soft fade at the left, right and top edges so a shell, missile or
  // helicopter leaving the picture melts away instead of being cut off.
  var DEFS = '<defs>' +
    '<linearGradient id="bsFadeX" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.08" stop-color="#fff"/><stop offset="0.9" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
    '<linearGradient id="bsFadeY" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset="0.14" stop-color="#000" stop-opacity="0"/></linearGradient>' +
    '<linearGradient id="bsBeamG" gradientUnits="userSpaceOnUse" x1="6" y1="0" x2="240" y2="0"><stop offset="0" stop-color="#c9a45c" stop-opacity="0.55"/><stop offset="1" stop-color="#c9a45c" stop-opacity="0"/></linearGradient>' +
    '<mask id="bsFade" maskUnits="userSpaceOnUse" x="0" y="0" width="320" height="140"><rect width="320" height="140" fill="url(#bsFadeX)"/><rect width="320" height="140" fill="url(#bsFadeY)"/></mask>' +
    '<filter id="bsSoft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.3"/></filter>' +
    '</defs>';

  function mount() {
    var host = document.getElementById('bootScene');
    if (!host) return;
    // Take turns: every start shows the next scene, so all seven come round in
    // seven starts (the first start of a fresh install begins at a random one).
    var i;
    try {
      var last = parseInt(window.localStorage.getItem('ssb-boot-scene'), 10);
      i = isNaN(last) ? Math.floor(Math.random() * SCENES.length) : (last + 1) % SCENES.length;
      window.localStorage.setItem('ssb-boot-scene', String(i));
    } catch (_) {
      i = Math.floor(Math.random() * SCENES.length);
    }
    var pick = SCENES[i];
    host.innerHTML = '<svg class="bs-svg bs-' + (i + 1) + '" viewBox="0 0 320 140" role="img" aria-label="' + pick.name + '">' +
      DEFS + '<g mask="url(#bsFade)">' + pick.svg + '</g></svg>' +
      '<div class="bs-cap">' + pick.name + '</div>';
    window.__bootScene = pick.name;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
