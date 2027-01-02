/**
 * Iconos del panel con transformación animada (morphing).
 * Trazos: Lucide (licencia ISC, ver /vendor/lucide-LICENSE.txt). Marcas: Simple Icons (CC0).
 * Sustituye cada <use href="#mod-…"> por trazos propios para poder interpolarlos.
 */
(() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    "activity": [["path",{"d":"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"}]],
    "archive-restore": [["rect",{"width":"20","height":"5","x":"2","y":"3","rx":"1"}],["path",{"d":"M4 8v11a2 2 0 0 0 2 2h2"}],["path",{"d":"M20 8v11a2 2 0 0 1-2 2h-2"}],["path",{"d":"m9 15 3-3 3 3"}],["path",{"d":"M12 12v9"}]],
    "audio-lines": [["path",{"d":"M2 10v3"}],["path",{"d":"M6 6v11"}],["path",{"d":"M10 3v18"}],["path",{"d":"M14 8v7"}],["path",{"d":"M18 5v13"}],["path",{"d":"M22 10v3"}]],
    "award": [["path",{"d":"m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"}],["circle",{"cx":"12","cy":"8","r":"6"}]],
    "bell": [["path",{"d":"M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"}],["path",{"d":"M10.3 21a1.94 1.94 0 0 0 3.4 0"}]],
    "check": [["path",{"d":"M20 6 9 17l-5-5"}]],
    "chevron-down": [["path",{"d":"m6 9 6 6 6-6"}]],
    "chevron-left": [["path",{"d":"m15 18-6-6 6-6"}]],
    "chevron-right": [["path",{"d":"m9 18 6-6-6-6"}]],
    "chevron-up": [["path",{"d":"m18 15-6-6-6 6"}]],
    "circle-arrow-down": [["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 8v8"}],["path",{"d":"m8 12 4 4 4-4"}]],
    "circle-help": [["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"}],["path",{"d":"M12 17h.01"}]],
    "circle-user-round": [["path",{"d":"M18 20a6 6 0 0 0-12 0"}],["circle",{"cx":"12","cy":"10","r":"4"}],["circle",{"cx":"12","cy":"12","r":"10"}]],
    "clapperboard": [["path",{"d":"M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"}],["path",{"d":"m6.2 5.3 3.1 3.9"}],["path",{"d":"m12.4 3.4 3.1 4"}],["path",{"d":"M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"}]],
    "cloud-download": [["path",{"d":"M12 13v8l-4-4"}],["path",{"d":"m12 21 4-4"}],["path",{"d":"M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284"}]],
    "code": [["polyline",{"points":"16 18 22 12 16 6"}],["polyline",{"points":"8 6 2 12 8 18"}]],
    "compass": [["path",{"d":"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"}],["circle",{"cx":"12","cy":"12","r":"10"}]],
    "copy": [["rect",{"width":"14","height":"14","x":"8","y":"8","rx":"2","ry":"2"}],["path",{"d":"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"}]],
    "eraser": [["path",{"d":"m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"}],["path",{"d":"M22 21H7"}],["path",{"d":"m5 11 9 9"}]],
    "external-link": [["path",{"d":"M15 3h6v6"}],["path",{"d":"M10 14 21 3"}],["path",{"d":"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"}]],
    "eye": [["path",{"d":"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"}],["circle",{"cx":"12","cy":"12","r":"3"}]],
    "eye-off": [["path",{"d":"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"}],["path",{"d":"M14.084 14.158a3 3 0 0 1-4.242-4.242"}],["path",{"d":"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"}],["path",{"d":"m2 2 20 20"}]],
    "film": [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2"}],["path",{"d":"M7 3v18"}],["path",{"d":"M3 7.5h4"}],["path",{"d":"M3 12h18"}],["path",{"d":"M3 16.5h4"}],["path",{"d":"M17 3v18"}],["path",{"d":"M17 7.5h4"}],["path",{"d":"M17 16.5h4"}]],
    "filter": [["polygon",{"points":"22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"}]],
    "flask-conical": [["path",{"d":"M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"}],["path",{"d":"M8.5 2h7"}],["path",{"d":"M7 16h10"}]],
    "folder": [["path",{"d":"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"}]],
    "folder-open": [["path",{"d":"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"}]],
    "gem": [["path",{"d":"M6 3h12l4 6-10 13L2 9Z"}],["path",{"d":"M11 3 8 9l4 13 4-13-3-6"}],["path",{"d":"M2 9h20"}]],
    "gift": [["rect",{"x":"3","y":"8","width":"18","height":"4","rx":"1"}],["path",{"d":"M12 8v13"}],["path",{"d":"M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"}],["path",{"d":"M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"}]],
    "hard-drive": [["line",{"x1":"22","x2":"2","y1":"12","y2":"12"}],["path",{"d":"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"}],["line",{"x1":"6","x2":"6.01","y1":"16","y2":"16"}],["line",{"x1":"10","x2":"10.01","y1":"16","y2":"16"}]],
    "heart": [["path",{"d":"M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"}]],
    "history": [["path",{"d":"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"}],["path",{"d":"M3 3v5h5"}],["path",{"d":"M12 7v5l4 2"}]],
    "house": [["path",{"d":"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"}],["path",{"d":"M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"}]],
    "image": [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2","ry":"2"}],["circle",{"cx":"9","cy":"9","r":"2"}],["path",{"d":"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"}]],
    "key-round": [["path",{"d":"M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"}],["circle",{"cx":"16.5","cy":"7.5","r":".5","fill":"currentColor"}]],
    "layers": [["path",{"d":"m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"}],["path",{"d":"m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"}],["path",{"d":"m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"}]],
    "layout-grid": [["rect",{"width":"7","height":"7","x":"3","y":"3","rx":"1"}],["rect",{"width":"7","height":"7","x":"14","y":"3","rx":"1"}],["rect",{"width":"7","height":"7","x":"14","y":"14","rx":"1"}],["rect",{"width":"7","height":"7","x":"3","y":"14","rx":"1"}]],
    "library-big": [["rect",{"width":"8","height":"18","x":"3","y":"3","rx":"1"}],["path",{"d":"M7 3v18"}],["path",{"d":"M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z"}]],
    "link": [["path",{"d":"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"}],["path",{"d":"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"}]],
    "list-checks": [["path",{"d":"m3 17 2 2 4-4"}],["path",{"d":"m3 7 2 2 4-4"}],["path",{"d":"M13 6h8"}],["path",{"d":"M13 12h8"}],["path",{"d":"M13 18h8"}]],
    "list-music": [["path",{"d":"M21 15V6"}],["path",{"d":"M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"}],["path",{"d":"M12 12H3"}],["path",{"d":"M16 6H3"}],["path",{"d":"M12 18H3"}]],
    "list-video": [["path",{"d":"M12 12H3"}],["path",{"d":"M16 6H3"}],["path",{"d":"M12 18H3"}],["path",{"d":"m16 12 5 3-5 3v-6Z"}]],
    "log-in": [["path",{"d":"M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"}],["polyline",{"points":"10 17 15 12 10 7"}],["line",{"x1":"15","x2":"3","y1":"12","y2":"12"}]],
    "menu": [["line",{"x1":"4","x2":"20","y1":"12","y2":"12"}],["line",{"x1":"4","x2":"20","y1":"6","y2":"6"}],["line",{"x1":"4","x2":"20","y1":"18","y2":"18"}]],
    "message-square": [["path",{"d":"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"}]],
    "messages-square": [["path",{"d":"M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"}],["path",{"d":"M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"}]],
    "mic": [["path",{"d":"M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"}],["path",{"d":"M19 10v2a7 7 0 0 1-14 0v-2"}],["line",{"x1":"12","x2":"12","y1":"19","y2":"22"}]],
    "monitor": [["rect",{"width":"20","height":"14","x":"2","y":"3","rx":"2"}],["line",{"x1":"8","x2":"16","y1":"21","y2":"21"}],["line",{"x1":"12","x2":"12","y1":"17","y2":"21"}]],
    "move": [["path",{"d":"M12 2v20"}],["path",{"d":"m15 19-3 3-3-3"}],["path",{"d":"m19 9 3 3-3 3"}],["path",{"d":"M2 12h20"}],["path",{"d":"m5 9-3 3 3 3"}],["path",{"d":"m9 5 3-3 3 3"}]],
    "music": [["path",{"d":"M9 18V5l12-2v13"}],["circle",{"cx":"6","cy":"18","r":"3"}],["circle",{"cx":"18","cy":"16","r":"3"}]],
    "palette": [["circle",{"cx":"13.5","cy":"6.5","r":".5","fill":"currentColor"}],["circle",{"cx":"17.5","cy":"10.5","r":".5","fill":"currentColor"}],["circle",{"cx":"8.5","cy":"7.5","r":".5","fill":"currentColor"}],["circle",{"cx":"6.5","cy":"12.5","r":".5","fill":"currentColor"}],["path",{"d":"M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"}]],
    "panel-left-close": [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2"}],["path",{"d":"M9 3v18"}],["path",{"d":"m16 15-3-3 3-3"}]],
    "panel-left-open": [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2"}],["path",{"d":"M9 3v18"}],["path",{"d":"m14 9 3 3-3 3"}]],
    "pause": [["rect",{"x":"14","y":"4","width":"4","height":"16","rx":"1"}],["rect",{"x":"6","y":"4","width":"4","height":"16","rx":"1"}]],
    "pencil": [["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]],
    "picture-in-picture-2": [["path",{"d":"M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4"}],["rect",{"width":"10","height":"7","x":"12","y":"13","rx":"2"}]],
    "pin": [["path",{"d":"M12 17v5"}],["path",{"d":"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"}]],
    "play": [["polygon",{"points":"6 3 20 12 6 21 6 3"}]],
    "plug": [["path",{"d":"M12 22v-5"}],["path",{"d":"M9 8V2"}],["path",{"d":"M15 8V2"}],["path",{"d":"M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"}]],
    "plus": [["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]],
    "radio": [["path",{"d":"M4.9 19.1C1 15.2 1 8.8 4.9 4.9"}],["path",{"d":"M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"}],["circle",{"cx":"12","cy":"12","r":"2"}],["path",{"d":"M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"}],["path",{"d":"M19.1 4.9C23 8.8 23 15.1 19.1 19"}]],
    "rectangle-horizontal": [["rect",{"width":"20","height":"12","x":"2","y":"6","rx":"2"}]],
    "rectangle-vertical": [["rect",{"width":"12","height":"20","x":"6","y":"2","rx":"2"}]],
    "refresh-cw": [["path",{"d":"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"}],["path",{"d":"M21 3v5h-5"}],["path",{"d":"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"}],["path",{"d":"M8 16H3v5"}]],
    "search": [["circle",{"cx":"11","cy":"11","r":"8"}],["path",{"d":"m21 21-4.3-4.3"}]],
    "settings": [["path",{"d":"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"}],["circle",{"cx":"12","cy":"12","r":"3"}]],
    "share-2": [["circle",{"cx":"18","cy":"5","r":"3"}],["circle",{"cx":"6","cy":"12","r":"3"}],["circle",{"cx":"18","cy":"19","r":"3"}],["line",{"x1":"8.59","x2":"15.42","y1":"13.51","y2":"17.49"}],["line",{"x1":"15.41","x2":"8.59","y1":"6.51","y2":"10.49"}]],
    "shield": [["path",{"d":"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"}]],
    "shield-check": [["path",{"d":"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"}],["path",{"d":"m9 12 2 2 4-4"}]],
    "skip-forward": [["polygon",{"points":"5 4 15 12 5 20 5 4"}],["line",{"x1":"19","x2":"19","y1":"5","y2":"19"}]],
    "sliders-horizontal": [["line",{"x1":"21","x2":"14","y1":"4","y2":"4"}],["line",{"x1":"10","x2":"3","y1":"4","y2":"4"}],["line",{"x1":"21","x2":"12","y1":"12","y2":"12"}],["line",{"x1":"8","x2":"3","y1":"12","y2":"12"}],["line",{"x1":"21","x2":"16","y1":"20","y2":"20"}],["line",{"x1":"12","x2":"3","y1":"20","y2":"20"}],["line",{"x1":"14","x2":"14","y1":"2","y2":"6"}],["line",{"x1":"8","x2":"8","y1":"10","y2":"14"}],["line",{"x1":"16","x2":"16","y1":"18","y2":"22"}]],
    "sparkles": [["path",{"d":"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"}],["path",{"d":"M20 3v4"}],["path",{"d":"M22 5h-4"}],["path",{"d":"M4 17v2"}],["path",{"d":"M5 18H3"}]],
    "square": [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2"}]],
    "star": [["path",{"d":"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"}]],
    "swords": [["polyline",{"points":"14.5 17.5 3 6 3 3 6 3 17.5 14.5"}],["line",{"x1":"13","x2":"19","y1":"19","y2":"13"}],["line",{"x1":"16","x2":"20","y1":"16","y2":"20"}],["line",{"x1":"19","x2":"21","y1":"21","y2":"19"}],["polyline",{"points":"14.5 6.5 18 3 21 3 21 6 17.5 9.5"}],["line",{"x1":"5","x2":"9","y1":"14","y2":"18"}],["line",{"x1":"7","x2":"4","y1":"17","y2":"20"}],["line",{"x1":"3","x2":"5","y1":"19","y2":"21"}]],
    "tags": [["path",{"d":"m15 5 6.3 6.3a2.4 2.4 0 0 1 0 3.4L17 19"}],["path",{"d":"M9.586 5.586A2 2 0 0 0 8.172 5H3a1 1 0 0 0-1 1v5.172a2 2 0 0 0 .586 1.414L8.29 18.29a2.426 2.426 0 0 0 3.42 0l3.58-3.58a2.426 2.426 0 0 0 0-3.42z"}],["circle",{"cx":"6.5","cy":"9.5","r":".5","fill":"currentColor"}]],
    "target": [["circle",{"cx":"12","cy":"12","r":"10"}],["circle",{"cx":"12","cy":"12","r":"6"}],["circle",{"cx":"12","cy":"12","r":"2"}]],
    "trash-2": [["path",{"d":"M3 6h18"}],["path",{"d":"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"}],["path",{"d":"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"}],["line",{"x1":"10","x2":"10","y1":"11","y2":"17"}],["line",{"x1":"14","x2":"14","y1":"11","y2":"17"}]],
    "triangle-alert": [["path",{"d":"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"}],["path",{"d":"M12 9v4"}],["path",{"d":"M12 17h.01"}]],
    "trophy": [["path",{"d":"M6 9H4.5a2.5 2.5 0 0 1 0-5H6"}],["path",{"d":"M18 9h1.5a2.5 2.5 0 0 0 0-5H18"}],["path",{"d":"M4 22h16"}],["path",{"d":"M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"}],["path",{"d":"M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"}],["path",{"d":"M18 2H6v7a6 6 0 0 0 12 0V2Z"}]],
    "upload": [["path",{"d":"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"}],["polyline",{"points":"17 8 12 3 7 8"}],["line",{"x1":"12","x2":"12","y1":"3","y2":"15"}]],
    "user-plus": [["path",{"d":"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"}],["circle",{"cx":"9","cy":"7","r":"4"}],["line",{"x1":"19","x2":"19","y1":"8","y2":"14"}],["line",{"x1":"22","x2":"16","y1":"11","y2":"11"}]],
    "user-round": [["circle",{"cx":"12","cy":"8","r":"5"}],["path",{"d":"M20 21a8 8 0 0 0-16 0"}]],
    "users": [["path",{"d":"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"}],["circle",{"cx":"9","cy":"7","r":"4"}],["path",{"d":"M22 21v-2a4 4 0 0 0-3-3.87"}],["path",{"d":"M16 3.13a4 4 0 0 1 0 7.75"}]],
    "video": [["path",{"d":"m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"}],["rect",{"x":"2","y":"6","width":"14","height":"12","rx":"2"}]],
    "video-off": [["path",{"d":"M10.66 6H14a2 2 0 0 1 2 2v2.5l5.248-3.062A.5.5 0 0 1 22 7.87v8.196"}],["path",{"d":"M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2"}],["path",{"d":"m2 2 20 20"}]],
    "volume-2": [["path",{"d":"M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"}],["path",{"d":"M16 9a5 5 0 0 1 0 6"}],["path",{"d":"M19.364 18.364a9 9 0 0 0 0-12.728"}]],
    "volume-x": [["path",{"d":"M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"}],["line",{"x1":"22","x2":"16","y1":"9","y2":"15"}],["line",{"x1":"16","x2":"22","y1":"9","y2":"15"}]],
    "workflow": [["rect",{"width":"8","height":"8","x":"3","y":"3","rx":"2"}],["path",{"d":"M7 11v4a2 2 0 0 0 2 2h4"}],["rect",{"width":"8","height":"8","x":"13","y":"13","rx":"2"}]],
    "x": [["path",{"d":"M18 6 6 18"}],["path",{"d":"m6 6 12 12"}]],
    "zap": [["path",{"d":"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"}]],
    "zoom-in": [["circle",{"cx":"11","cy":"11","r":"8"}],["line",{"x1":"21","x2":"16.65","y1":"21","y2":"16.65"}],["line",{"x1":"11","x2":"11","y1":"8","y2":"14"}],["line",{"x1":"8","x2":"14","y1":"11","y2":"11"}]],
  };
  const ALIAS = {
    "home": "house",
    "golive": "radio",
    "chat": "message-square",
    "bell": "bell",
    "video": "video",
    "bars": "activity",
    "award": "award",
    "settings": "sliders-horizontal",
    "gear": "settings",
    "grid": "layout-grid",
    "search": "search",
    "alert-triangle": "triangle-alert",
    "zap": "zap",
    "history": "history",
    "sparkles": "sparkles",
    "volume": "volume-2",
    "monitor": "monitor",
    "film": "film",
    "link": "link",
    "external": "external-link",
    "tags": "tags",
    "list-checks": "list-checks",
    "trophy": "trophy",
    "user": "user-round",
    "palette": "palette",
    "hard-drive": "hard-drive",
    "cloud-download": "cloud-download",
    "refresh": "refresh-cw",
    "code": "code",
    "key": "key-round",
    "help": "circle-help",
    "chevron-left": "chevron-left",
    "chevron-right": "chevron-right",
    "chevron-down": "chevron-down",
    "check": "check",
    "menu": "menu",
    "pin": "pin",
    "close": "x",
    "pencil": "pencil",
    "trash": "trash-2"
  };
  const sprite = document.querySelector(".svg-sprite");
  if (!sprite) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const still = () => reduced.matches;
  const node = (tag, attrs) => {
    const out = document.createElementNS(NS, tag);
    for (const key in attrs) out.setAttribute(key, attrs[key]);
    return out;
  };
  const resolve = (name) => ALIAS[name] || name;
  const STROKE = {
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.85",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };
  const group = (name) => {
    const g = node("g", STROKE);
    for (const [tag, attrs] of ICONS[name]) g.append(node(tag, attrs));
    return g;
  };

  // El sprite sigue sirviendo a los iconos que no están en un control (filas del chat, avisos).
  for (const name of new Set([...Object.keys(ALIAS), ...Object.keys(ICONS)])) {
    const symbol = node("symbol", { id: `mod-${name}`, viewBox: "0 0 24 24" });
    symbol.append(group(resolve(name)));
    sprite.append(symbol);
  }
  const obs = document.getElementById("icon-obs")?.cloneNode(true);
  if (obs) {
    obs.id = "mod-obs";
    obs.firstElementChild.setAttribute("fill", "currentColor");
    obs.firstElementChild.setAttribute("stroke", "none");
    sprite.append(obs);
  }

  // ---------- Geometría ----------
  const POINTS = 28;
  const cache = new Map();
  let probe = null;
  function sample(name) {
    if (cache.has(name)) return cache.get(name);
    if (!probe) {
      probe = node("svg", { viewBox: "0 0 24 24", width: 24, height: 24, "aria-hidden": "true" });
      probe.style.cssText = "position:fixed;left:-100px;top:0;visibility:hidden;pointer-events:none";
      document.body.append(probe);
    }
    const shapes = ICONS[name].map(([tag, attrs]) => {
      const shape = node(tag, attrs);
      probe.replaceChildren(shape);
      const length = shape.getTotalLength();
      const pts = [];
      for (let i = 0; i < POINTS; i++) {
        const p = shape.getPointAtLength((length * i) / (POINTS - 1));
        pts.push([p.x, p.y]);
      }
      return pts;
    });
    probe.replaceChildren();
    cache.set(name, shapes);
    return shapes;
  }
  const center = (pts) => {
    let x = 0;
    let y = 0;
    for (const p of pts) {
      x += p[0];
      y += p[1];
    }
    return [x / pts.length, y / pts.length];
  };
  const dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const collapse = (pts) => {
    const c = center(pts);
    return pts.map(() => c);
  };
  function pair(from, to) {
    const free = [...from];
    const pairs = to.map((target) => {
      if (!free.length) return [collapse(target), target];
      const c = center(target);
      let best = 0;
      for (let i = 1; i < free.length; i++) if (dist(center(free[i]), c) < dist(center(free[best]), c)) best = i;
      let source = free.splice(best, 1)[0];
      const end = POINTS - 1;
      if (dist(source[0], target[end]) + dist(source[end], target[0]) < dist(source[0], target[0]) + dist(source[end], target[end]))
        source = [...source].reverse();
      return [source, target];
    });
    for (const source of free) pairs.push([source, collapse(source)]);
    return pairs;
  }
  const pathOf = (pts) => `M${pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join("L")}`;
  const ease = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

  const live = new WeakMap();
  function settle(svg, state) {
    cancelAnimationFrame(state.frame);
    state.frame = 0;
    state.now = null;
    svg.replaceChildren(group(state.name));
  }
  function tween(svg, state, pairs, ms) {
    cancelAnimationFrame(state.frame);
    const g = node("g", STROKE);
    const paths = pairs.map(() => g.appendChild(node("path", {})));
    svg.replaceChildren(g);
    const start = performance.now();
    const step = (time) => {
      const t = Math.min(1, Math.max(0, (time - start) / ms));
      if (t === 1 || !svg.isConnected) return settle(svg, state);
      const k = ease(t);
      state.now = pairs.map(([a, b], i) => {
        const pts = a.map((p, j) => [p[0] + (b[j][0] - p[0]) * k, p[1] + (b[j][1] - p[1]) * k]);
        paths[i].setAttribute("d", pathOf(pts));
        return pts;
      });
      state.frame = requestAnimationFrame(step);
    };
    step(start);
  }
  const visible = (svg) => svg.isConnected && svg.getClientRects().length > 0;

  function morph(svg, name) {
    const state = live.get(svg);
    const next = resolve(name);
    if (!state || !ICONS[next] || state.name === next) return;
    const from = state.now || (still() ? null : sample(state.name));
    state.name = next;
    svg.dataset.icon = next;
    if (still() || !visible(svg)) return settle(svg, state);
    tween(svg, state, pair(from, sample(next)), 420);
  }

  // Al seleccionar, cada trazo parte recogido y girado hacia su propio centro y se despliega.
  function flourish(svg) {
    if (still() || !visible(svg)) return;
    const state = live.get(svg);
    if (!state) {
      if (svg.dataset.brand)
        svg.animate(
          [
            { transform: "scale(0.7) rotate(-18deg)" },
            { transform: "scale(1.18, 0.92) rotate(6deg)", offset: 0.45 },
            { transform: "scale(0.96, 1.06) rotate(-2deg)", offset: 0.75 },
            { transform: "none" },
          ],
          { duration: 480, easing: "ease-out" },
        );
      return;
    }
    const pairs = sample(state.name).map((pts, i) => {
      const c = center(pts);
      const angle = (i % 2 ? -1 : 1) * 0.9;
      const cos = Math.cos(angle) * 0.35;
      const sin = Math.sin(angle) * 0.35;
      const from = pts.map(([x, y]) => {
        const dx = x - c[0];
        const dy = y - c[1];
        const cx = 12 + (c[0] - 12) * 0.6;
        const cy = 12 + (c[1] - 12) * 0.6;
        return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
      });
      return [from, pts];
    });
    tween(svg, state, pairs, 520);
  }

  // ---------- Estados ----------
  const CONTROL = "button, summary, a[href], [role='tab']";
  const isOn = (control) =>
    control.getAttribute("aria-pressed") === "true" ||
    control.getAttribute("aria-selected") === "true" ||
    control.getAttribute("aria-checked") === "true" ||
    control.getAttribute("aria-expanded") === "true" ||
    (control.hasAttribute("aria-current") && control.getAttribute("aria-current") !== "false") ||
    control.classList.contains("is-active") ||
    (control.tagName === "SUMMARY" && control.parentElement.open);
  const memory = new Map();

  function hydrate(svg) {
    if (live.has(svg)) return;
    const href = svg.querySelector("use")?.getAttribute("href") || "";
    const control = svg.closest(CONTROL);
    if (href.startsWith("#icon-") || href === "#mod-obs") {
      if (control) svg.dataset.brand = href.replace(/^#(icon|mod)-/, "");
      return;
    }
    if (!href.startsWith("#mod-")) return;
    const name = resolve(href.slice(5));
    if (!ICONS[name] || !control) return;
    const state = { name, frame: 0, now: null };
    live.set(svg, state);
    svg.dataset.icon = name;
    svg.setAttribute("viewBox", "0 0 24 24");
    settle(svg, state);
    const key = svg.dataset.key;
    if (key) {
      const before = memory.get(key);
      memory.set(key, name);
      if (before && before !== name) {
        state.name = before;
        morph(svg, name);
      }
    }
  }

  // Iconos añadidos a controles existentes. Se reinsertan si el código reescribe textContent.
  const decorated = new Map();
  function decorate(control, spec) {
    if (!control || decorated.has(control)) return;
    const svg = node("svg", { viewBox: "0 0 24 24", width: 15, height: 15, "aria-hidden": "true", class: "mi" });
    const pick = () => (typeof spec === "function" ? spec(control) : spec);
    svg.append(node("use", { href: `#mod-${pick()}` }));
    control.prepend(svg);
    control.classList.add("has-mi");
    decorated.set(control, { svg, pick, dynamic: typeof spec === "function" });
    hydrate(svg);
  }
  const toggle = (off, on) => (control) => (isOn(control) ? on : off);
  const muted = (control) => (control.dataset.ttsControl === "unmute" ? "volume-x" : "volume-2");
  const $ = (id) => document.getElementById(id);
  const each = (selector, spec) => document.querySelectorAll(selector).forEach((c) => decorate(c, spec));

  function decorateAll() {
    decorate($("chat-pause"), toggle("pause", "play"));
    decorate($("chat-next"), "skip-forward");
    decorate($("sim-open"), "flask-conical");
    each("#chat-continuous-toggle, #obs-continuous-toggle", toggle("play", "square"));
    decorate($("chat-clear-tests"), "eraser");
    decorate($("chat-clear"), "trash-2");
    each('[data-tts-control="skip"]', "skip-forward");
    each('[data-tts-control="clear"]', "eraser");
    each("#chat-tts-mute, #tts-mute", muted);
    decorate($("rule-new"), "plus");
    decorate($("obs-copy-url"), "copy");
    decorate($("obs-open-url"), "external-link");
    decorate($("hud-toggle"), toggle("eye", "eye-off"));
    decorate($("media-record"), "mic");
    decorate($("media-upload"), "upload");
    const map = {
      '[data-overlay="chat"]': "message-square",
      '[data-overlay="alerts"]': "bell",
      '[data-overlay="goal"]': "target",
      '[data-overlay="leaderboard"]': "trophy",
      '[data-overlay="timer"]': "history",
      '[data-overlay="hud"]': "monitor",
      '[data-overlay="scene"]': "layers",
      '[data-format="landscape"]': "rectangle-horizontal",
      '[data-format="portrait"]': "rectangle-vertical",
      '[data-format="zoom"]': "zoom-in",
      '[data-media-filter="all"]': "layout-grid",
      '[data-media-filter="sounds"]': "music",
      '[data-media-filter="images"]': "image",
      '[data-media-filter="videos"]': "film",
      '[data-media-mode="mine"]': "folder",
      '[data-media-mode="explore"]': "compass",
    };
    for (const [selector, name] of Object.entries(map)) each(selector, name);
    const folder = $("media-location")?.closest("details")?.querySelector("summary");
    decorate(folder, toggle("folder", "folder-open"));
  }

  const previous = new WeakMap();
  let armed = false;
  function sync(control) {
    const on = isOn(control);
    const before = previous.get(control);
    previous.set(control, on);
    const extra = decorated.get(control);
    if (extra) {
      if (extra.svg.parentNode !== control) control.prepend(extra.svg);
      morph(extra.svg, extra.pick());
    }
    for (const svg of control.querySelectorAll("svg[data-icon]")) {
      if (svg.dataset.on) morph(svg, on ? svg.dataset.on : svg.dataset.off);
      if (!armed || before === undefined || before === on || svg.dataset.on || extra?.dynamic) continue;
      if (on || control.hasAttribute("aria-expanded")) flourish(svg);
    }
    if (armed && before === false && on) control.querySelectorAll("svg[data-brand]").forEach(flourish);
  }

  function scan(root) {
    if (root.nodeType !== 1) return;
    if (root.tagName === "svg") hydrate(root);
    else root.querySelectorAll("svg").forEach(hydrate);
  }
  function track(root) {
    if (root.nodeType !== 1) return;
    const controls = root.matches(CONTROL) ? [root] : root.querySelectorAll(CONTROL);
    for (const control of controls) if (!previous.has(control) && control.querySelector("svg")) previous.set(control, isOn(control));
  }

  function start() {
    for (const svg of document.querySelectorAll("svg[data-on]")) {
      svg.dataset.off = resolve(svg.querySelector("use").getAttribute("href").slice(5));
      const control = svg.closest(CONTROL);
      if (control && isOn(control)) svg.querySelector("use").setAttribute("href", `#mod-${svg.dataset.on}`);
    }
    scan(document.body);
    decorateAll();
    track(document.body);

    new MutationObserver((records) => {
      const touched = new Set();
      for (const record of records) {
        const target = record.target;
        if (record.type === "attributes") {
          if (record.attributeName === "open") {
            const summary = target.querySelector(":scope > summary");
            if (summary) touched.add(summary);
          } else if (target.matches?.(CONTROL)) touched.add(target);
          continue;
        }
        if (target.closest?.("svg")) continue;
        if (decorated.has(target)) touched.add(target);
        for (const added of record.addedNodes) {
          if (added.nodeType !== 1) continue;
          scan(added);
          if (added.matches(".rd-modes, .rd-menu")) decorateAll();
          track(added);
        }
      }
      for (const control of touched) if (decorated.has(control) || previous.has(control)) sync(control);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "open", "aria-pressed", "aria-selected", "aria-checked", "aria-expanded", "aria-current", "data-tts-control"],
    });

    document.addEventListener(
      "click",
      (event) => {
        const control = event.target.closest?.(CONTROL);
        if (!control || control.tagName === "SUMMARY") return;
        for (const svg of control.querySelectorAll("svg[data-icon], svg[data-brand]")) {
          if (svg.dataset.on || svg.dataset.key) continue;
          const extra = decorated.get(control);
          if (extra && extra.dynamic) continue;
          if (svg.dataset.icon === "copy") {
            morph(svg, "check");
            clearTimeout(svg.copyTimer);
            svg.copyTimer = setTimeout(() => morph(svg, "copy"), 1400);
          } else if (!isOn(control)) {
            setTimeout(() => {
              const state = live.get(svg);
              if (!state?.frame && !svg.getAnimations().length) flourish(svg);
            }, 30);
          }
        }
      },
      true,
    );
    setTimeout(() => (armed = true), 600);
  }

  window.afkIcons = {
    /** Anima la X de cierre de un panel recién abierto. */
    reveal(root) {
      for (const svg of root.querySelectorAll(".rd-close svg")) {
        const state = live.get(svg);
        if (!state || still()) continue;
        state.name = "plus";
        morph(svg, "x");
      }
    },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
