(function () {
  try {
    var v = localStorage.getItem('wi-theme');
    if (v === 'light' || v === 'dark') document.documentElement.classList.add('z-theme-' + v);
    if (localStorage.getItem('wi-wide') === '1') document.documentElement.classList.add('wi-wide');
  } catch (e) {}
})();
