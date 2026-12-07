// Applies the theme picked in mash before the page paints, so there is no
// flash of the other one. "auto" (the default) follows the system.
(function () {
  try {
    var t = localStorage.getItem("theme");
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  } catch (e) {}
})();
