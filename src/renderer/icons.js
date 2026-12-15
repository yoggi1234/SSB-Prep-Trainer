/* Military tile icons for the Home grid (original drawings). Each value is an inline SVG string: viewBox 0 0 64 64, fill="currentColor" / stroke="currentColor" only, no hard-coded colours, no text, no external references. */
(function () {
  'use strict';
  window.SSB_ICONS = {
    /* Home (menu): a barracks hut with a flag on the roof */
    home: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path d="M8,32 L32,13 L56,32 L51,32 L51,54 L13,54 L13,32 Z M27,54 L27,40 L37,40 L37,54 Z" fill-rule="evenodd"/>' +
      '<rect x="31" y="4" width="2.8" height="11"/><path d="M33.8,4.5 L45,7.5 L33.8,10.5 Z"/></svg>',
    /* Owner desk (menu): a shield with a star, the owner's badge */
    owner: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path d="M32,5 L54,13 V30 C54,44 44,54 32,59 C20,54 10,44 10,30 V13 Z M32,17 L35.5,26.5 L45.5,26.8 L37.6,33 L40.4,42.6 L32,37 L23.6,42.6 L26.4,33 L18.5,26.8 L28.5,26.5 Z" fill-rule="evenodd"/></svg>',
    /* TAT: main battle tank, side view, gun to the right */
    tat: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="translate(0 -4)">' +
      '<path d="M7,40 L10,33.5 H50 L58,38 L56,40 Z"/>' +
      '<path d="M16,33.5 L18,26 L23,23 H38 L45,27.5 V33.5 Z"/>' +
      '<rect x="25" y="19.5" width="7" height="4" rx="1"/>' +
      '<rect x="44" y="26" width="18.5" height="3.2" rx="1"/>' +
      '<rect x="50" y="25" width="5" height="5.2" rx="1"/>' +
      '<path fill-rule="evenodd" d="M12,42 H46 A7,7 0 0 1 46,56 H12 A7,7 0 0 1 12,42 Z' +
      'M15.2,49 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z' +
      'M23.7,49 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z' +
      'M32.2,49 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z' +
      'M40.7,49 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z' +
      'M49.2,49 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z"/>' +
      '</g></svg>',

    /* WAT: assault rifle, side view, muzzle up-right */
    wat: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="rotate(-20 32 34)">' +
      '<path d="M3,28.8 L18,28 V35 L5,40.5 Q3,41 3,39.5 Z"/>' +
      '<rect x="17" y="27" width="24" height="8" rx="1"/>' +
      '<path d="M21,27 L22.5,24.5 H27 L28,27 Z"/>' +
      '<path d="M23.5,34 H29.5 L26.5,44.5 Q26,45.5 24.8,45.2 L21.2,44 Q20.5,43.6 20.8,42.8 Z"/>' +
      '<path d="M29.5,35 Q30,39.5 35,39 V35" fill="none" stroke="currentColor" stroke-width="2.5"/>' +
      '<path d="M34.5,34 H41 Q42,40.5 45.5,45.5 L39.5,48.5 Q35.5,42.5 34.5,34 Z"/>' +
      '<rect x="40" y="28" width="12" height="6.5" rx="2"/>' +
      '<rect x="51" y="30" width="8" height="2.6"/>' +
      '<path d="M53,30.2 L53.6,24.5 H55 L55.6,30.2 Z"/>' +
      '<rect x="58" y="29.2" width="4.5" height="4.2" rx="0.8"/>' +
      '</g></svg>',

    /* SRT: submarine, side view, bow to the right */
    srt: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="translate(0 2)">' +
      '<path d="M4,41 C8,37 12,34 20,34 H50 C58,34 61,37 61,41 C61,45 58,48 50,48 H20 C12,48 8,45 4,41 Z"/>' +
      '<path d="M6,40 L4,31 H8.5 L12,37 Z M6,42 L4,51 H8.5 L12,45 Z"/>' +
      '<rect x="1.5" y="38" width="2.5" height="6" rx="1"/>' +
      '<path d="M26,34.5 L28,23 H38.5 L41,34.5 Z"/>' +
      '<rect x="24" y="27" width="19" height="3" rx="1.5"/>' +
      '<path d="M31,23 V11 H35.5 M36.5,23 V16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</g></svg>',

    /* PPDT: multi-barrel rocket launcher truck, pod raised, rocket leaving */
    ppdt: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<rect x="4" y="41" width="56" height="5" rx="1"/>' +
      '<path fill-rule="evenodd" d="M44,41 V30 H53 L59.5,36.5 V41 Z M47,32.5 H52 L56,36.5 H47 Z"/>' +
      '<path d="M6,41 L8,37 H14 L15,41 Z"/>' +
      '<path d="M27,41 L23,32.5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>' +
      '<path fill-rule="evenodd" d="M14.5,50.5 a4.5,4.5 0 1 0 -9,0 a4.5,4.5 0 1 0 9,0 Z M11.8,50.5 a1.8,1.8 0 1 0 -3.6,0 a1.8,1.8 0 1 0 3.6,0 Z' +
      'M25,50.5 a4.5,4.5 0 1 0 -9,0 a4.5,4.5 0 1 0 9,0 Z M22.3,50.5 a1.8,1.8 0 1 0 -3.6,0 a1.8,1.8 0 1 0 3.6,0 Z' +
      'M42.5,50.5 a4.5,4.5 0 1 0 -9,0 a4.5,4.5 0 1 0 9,0 Z M39.8,50.5 a1.8,1.8 0 1 0 -3.6,0 a1.8,1.8 0 1 0 3.6,0 Z' +
      'M53,50.5 a4.5,4.5 0 1 0 -9,0 a4.5,4.5 0 1 0 9,0 Z M50.3,50.5 a1.8,1.8 0 1 0 -3.6,0 a1.8,1.8 0 1 0 3.6,0 Z"/>' +
      '<g transform="translate(10 40) rotate(-30)">' +
      '<rect x="0" y="-10" width="26" height="10" rx="1.5"/>' +
      '<path d="M36,-6.8 H46 L50.5,-5 L46,-3.2 H36 Z M34,-8.8 L38,-6.8 V-3.2 L34,-1.2 Z"/>' +
      '<path d="M34,-7.2 L29.5,-5 L34,-2.8 Z"/>' +
      '</g></svg>',

    /* Lecturette: delta-wing light combat fighter, top view */
    lecturette: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path fill-rule="evenodd" d="M32,3.5 L34.5,12 L35.3,17.5 L37.4,18.5 L37.4,22 L45,34 L57,46.5 V51.5 H37.2 L36.4,55.5 L35,59.5 H29 L27.6,55.5 L26.8,51.5 H7 V46.5 L19,34 L26.6,22 L26.6,18.5 L28.7,17.5 L29.5,12 Z' +
      'M32,9.5 C33,9.5 33.5,12.5 33.5,15 C33.5,17.5 33,19.5 32,19.5 C31,19.5 30.5,17.5 30.5,15 C30.5,12.5 31,9.5 32,9.5 Z"/>' +
      '<rect x="56" y="37" width="3.4" height="16" rx="1.7"/>' +
      '<rect x="4.6" y="37" width="3.4" height="16" rx="1.7"/>' +
      '</svg>',

    /* Important Topics: aircraft carrier with ski-jump bow, side view */
    topics: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path d="M3,33 H46 C52,33 57,30.5 61.5,26.5 L57,47 H10 L4,39 Z"/>' +
      '<path d="M33,33.5 V24 H35.5 V19 H44 L46,24 V33.5 Z"/>' +
      '<path d="M38.8,19.5 L39.8,13 H42.2 L43.2,19.5 Z"/>' +
      '<rect x="36.5" y="9.5" width="9" height="3" rx="1.5" transform="rotate(-18 41 11)"/>' +
      '<path d="M8,33 V27.5 H10.2 L13.5,31 H21 L25,32.3 L21,33 Z"/>' +
      '<path d="M3,54 q3.5,-3 7,0 t7,0 t7,0 t7,0 t7,0 t7,0 t7,0 t7,0" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>' +
      '</svg>',

    /* News Digest: guided missile in flight with exhaust */
    digest: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="rotate(-35 32 32)">' +
      '<path d="M15,29 H48 C55,29 59,30.5 62,32 C59,33.5 55,35 48,35 H15 Z"/>' +
      '<path d="M30,29 L33.5,22.5 H37.5 L38,29 Z M30,35 L33.5,41.5 H37.5 L38,35 Z"/>' +
      '<path d="M15,29 L14,21.5 H17.5 L23,29 Z M15,35 L14,42.5 H17.5 L23,35 Z"/>' +
      '<path d="M12.5,29.5 C8,30 5,30.5 1.5,32 C5,33.5 8,34 12.5,34.5 Z"/>' +
      '</g></svg>',

    /* News Timeline: airborne early-warning jet with radar beam on top */
    timeline: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="translate(0 5)">' +
      '<path fill-rule="evenodd" d="M5,35 L13,33 H50 C56,33 60,35.5 61.5,38.3 C61,40.3 59,41.5 55,41.5 H19 C13,41.5 8.5,39.5 5,37 Z M52,35.2 H56.2 L58.6,37.8 H52 Z"/>' +
      '<path d="M7,34.5 L3.5,21 H8.5 L16,33.2 Z"/>' +
      '<rect x="1" y="18.5" width="12" height="3.2" rx="1.6"/>' +
      '<rect x="12" y="29" width="11" height="5.5" rx="2.75"/>' +
      '<path d="M21,24.5 L24,22 H50 L53,24.5 L50,27 H24 Z"/>' +
      '<rect x="29" y="26" width="3" height="8"/>' +
      '<rect x="42" y="26" width="3" height="8"/>' +
      '<path d="M28,40.5 H42 L38,44.5 H30.5 Z"/>' +
      '<path d="M31.3,18.3 A8,8 0 0 1 42.7,18.3 M27.1,14.1 A14,14 0 0 1 46.9,14.1" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
      '</g></svg>',

    /* Newspaper: destroyer / frigate, side view, bow to the right */
    paper: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path d="M3,40 H45 L62,36 L55.5,48 H8.5 L3,43 Z"/>' +
      '<path d="M12,40 V32 H20.5 L22,25 H27.5 L27,32 H30 V29.5 H36.5 V25 H43 L46,30 V40 Z"/>' +
      '<path d="M35.5,25.5 L37.5,15.5 H42.5 L44.5,25.5 Z"/>' +
      '<rect x="35.5" y="10.5" width="9" height="3" rx="1.5" transform="rotate(-15 40 12)"/>' +
      '<path d="M47.5,39.5 V36 Q47.5,34 50,34 H52 L54.5,36.3 V38.5 Z"/>' +
      '<path d="M16,32 V22 M53,35.6 L59,33.6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M3,54 q3.5,-3 7,0 t7,0 t7,0 t7,0 t7,0 t7,0 t7,0 t7,0" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>' +
      '</svg>',

    /* How to use this app: attack helicopter, side view, nose to the right */
    tutorial: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="translate(0 5)">' +
      '<rect x="5" y="11" width="54" height="3" rx="1.5"/>' +
      '<rect x="30.5" y="13.5" width="3.5" height="7.5"/>' +
      '<path fill-rule="evenodd" d="M24,23 L29,20.5 H40 L46,23.5 L48,24.5 L52,27 L57.5,31.3 L56.5,33.6 L50,35.5 H32.5 L26,30.2 L8,27.8 L7,24.6 Z' +
      'M38,24 H43.6 L45,25 V31.4 H38 Z M47,26.5 L49.6,28.5 L52.4,31.4 H47 Z"/>' +
      '<path d="M5,26.5 L2.5,15.5 H6.5 L11,25 Z"/>' +
      '<rect x="34" y="35" width="11" height="4.4" rx="2.2"/>' +
      '<circle cx="51.5" cy="36.5" r="2.4"/>' +
      '<path d="M1.8,12.5 L9.2,20.5 M9.2,12.5 L1.8,20.5 M52,37.5 L58,38.3" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M33,35 L31,42 M47,35 L49,42 M25,42.5 H53 Q56.5,42.5 57.5,39.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</g></svg>',

    /* Discover: field binoculars, front view, with the two objective lenses cut out */
    discover: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<rect x="13" y="8" width="12" height="9" rx="2"/>' +
      '<rect x="39" y="8" width="12" height="9" rx="2"/>' +
      '<rect x="29" y="13" width="6" height="6" rx="1.5"/>' +
      '<rect x="27.5" y="21" width="9" height="13" rx="2"/>' +
      '<path fill-rule="evenodd" d="M12,16 H26 L30,30 V50 a6,6 0 0 1 -6,6 H10 a6,6 0 0 1 -6,-6 V30 Z' +
      'M9.5,23 H27 V25.5 H8.3 Z M23.5,46 a6.5,6.5 0 1 0 -13,0 a6.5,6.5 0 1 0 13,0 Z"/>' +
      '<path fill-rule="evenodd" d="M38,16 H52 L60,30 V50 a6,6 0 0 1 -6,6 H40 a6,6 0 0 1 -6,-6 V30 Z' +
      'M37,23 H54.5 L55.7,25.5 H37 Z M53.5,46 a6.5,6.5 0 1 0 -13,0 a6.5,6.5 0 1 0 13,0 Z"/>' +
      '<circle cx="15" cy="43.5" r="2.2"/><circle cx="45" cy="43.5" r="2.2"/>' +
      '</svg>',

    /* Add material: supply crate with a plus cut-out */
    add: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<rect x="6" y="16" width="52" height="8" rx="2"/>' +
      '<path d="M24,16 V11.5 H40 V16" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round"/>' +
      '<path fill-rule="evenodd" d="M9,26.5 H55 V52 Q55,55 52,55 H12 Q9,55 9,52 Z M29,31 H35 V37.5 H41.5 V43.5 H35 V50 H29 V43.5 H22.5 V37.5 H29 Z"/>' +
      '<rect x="4.5" y="34" width="5" height="10" rx="1.5"/>' +
      '<rect x="54.5" y="34" width="5" height="10" rx="1.5"/>' +
      '</svg>',

    /* Bin: ammo-can style bin with lid, handle and latch */
    bin: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path d="M25,16 V11.5 H39 V16" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>' +
      '<rect x="9" y="16" width="46" height="7" rx="2"/>' +
      '<rect x="50" y="18" width="6.5" height="11" rx="1.5"/>' +
      '<path fill-rule="evenodd" d="M12,25.5 H52 L50,53 Q49.8,56 47,56 H17 Q14.2,56 14,53 Z M22.5,31 h4 v19 h-4 Z M30,31 h4 v19 h-4 Z M37.5,31 h4 v19 h-4 Z"/>' +
      '</svg>',

    /* Settings: eight-tooth gear with a five-point star at its centre */
    settings: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path fill-rule="evenodd" d="M26.8,8.6L27.9,2.8L36.1,2.8L37.2,8.6A24,24 0 0 1 44.9,11.8L49.8,8.4L55.6,14.2L52.2,19.1A24,24 0 0 1 55.4,26.8L61.2,27.9L61.2,36.1L55.4,37.2A24,24 0 0 1 52.2,44.9L55.6,49.8L49.8,55.6L44.9,52.2A24,24 0 0 1 37.2,55.4L36.1,61.2L27.9,61.2L26.8,55.4A24,24 0 0 1 19.1,52.2L14.2,55.6L8.4,49.8L11.8,44.9A24,24 0 0 1 8.6,37.2L2.8,36.1L2.8,27.9L8.6,26.8A24,24 0 0 1 11.8,19.1L8.4,14.2L14.2,8.4L19.1,11.8A24,24 0 0 1 26.8,8.6Z' +
      'M32,17A15,15 0 1 0 32,47A15,15 0 1 0 32,17Z"/>' +
      '<path d="M32,20.5L34.7,28.3L42.9,28.4L36.4,33.4L38.8,41.3L32,36.6L25.2,41.3L27.6,33.4L21.1,28.4L29.3,28.3Z"/>' +
      '</svg>',

    /* Suggestions: field radio set with whip antenna and signal waves */
    suggest: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<g transform="translate(4 0)">' +
      '<path fill-rule="evenodd" d="M11,29 H49 Q52,29 52,32 V53 Q52,56 49,56 H11 Q8,56 8,53 V32 Q8,29 11,29 Z' +
      'M28,43 a8,8 0 1 0 -16,0 a8,8 0 1 0 16,0 Z M44.5,37 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z M44.5,48 a3.2,3.2 0 1 0 -6.4,0 a3.2,3.2 0 1 0 6.4,0 Z"/>' +
      '<circle cx="20" cy="43" r="3"/>' +
      '<rect x="12" y="24" width="7" height="5" rx="1"/>' +
      '<path d="M15.5,24 V10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M30,29 V24.5 H46 V29" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M20.1,7.4 A6.5,6.5 0 0 1 20.1,16.6 M24,3.5 A12,12 0 0 1 24,20.5 M10.9,7.4 A6.5,6.5 0 0 0 10.9,16.6 M7,3.5 A12,12 0 0 0 7,20.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>' +
      '</g></svg>',

    /* Donate: medal on a striped ribbon with a heart cut-out */
    /* Share the app (menu): three linked points, the usual share mark */
    shareapp: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<circle cx="46" cy="14" r="8"/><circle cx="46" cy="50" r="8"/><circle cx="16" cy="32" r="8"/>' +
      '<path d="M18.6,29.6 L43.4,15.6 L45.4,19 L20.6,33 Z M20.6,31 L45.4,45 L43.4,48.4 L18.6,34.4 Z"/></svg>',
    donate: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path fill-rule="evenodd" d="M20,4 H44 V22 L32,31 L20,22 Z M27,7 H30 V21 H27 Z M34,7 H37 V21 H34 Z"/>' +
      '<path fill-rule="evenodd" d="M47,45 a15,15 0 1 0 -30,0 a15,15 0 1 0 30,0 Z' +
      'M32,52.5 C22.5,46 23,37.5 27.8,37.5 C30,37.5 31.3,39 32,40.5 C32.7,39 34,37.5 36.2,37.5 C41,37.5 41.5,46 32,52.5 Z"/>' +
      '</svg>',

    /* Menu (hamburger): three bold rounded bars */
    menu: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<rect x="10" y="14" width="44" height="7" rx="3.5"/>' +
      '<rect x="10" y="28.5" width="44" height="7" rx="3.5"/>' +
      '<rect x="10" y="43" width="44" height="7" rx="3.5"/>' +
      '</svg>',

    /* Bulletin / notifications: army bugle with sound lines */
    bell: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">' +
      '<path d="M2.5,28.5 H5 V30.5 H9 V33.5 H5 V35.5 H2.5 Z"/>' +
      '<rect x="8" y="29.5" width="28" height="5" rx="1"/>' +
      '<path d="M34,29.5 C41,29.5 46,25.5 50,20 C51.8,25 51.8,39 50,44 C46,38.5 41,34.5 34,34.5 Z"/>' +
      '<rect x="13" y="31" width="24" height="14" rx="7" fill="none" stroke="currentColor" stroke-width="3.6"/>' +
      '<path d="M54,21 L58.5,16.5 M55,32 H61.5 M54,43 L58.5,47.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>' +
      '</svg>'
  };
})();
