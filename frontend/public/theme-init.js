// Light or dark mode before the app loads, so the screen doesn't flash (see core/services/theme.ts).
// A file rather than an inline script because the server's Content Security Policy blocks inline scripts.
(function () {
  // The app was renamed from Tether to Atarline: carry saved settings and logins over to the new keys once.
  try {
    var oldKeys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf('tether_') === 0) oldKeys.push(key);
    }
    for (var j = 0; j < oldKeys.length; j++) {
      var oldKey = oldKeys[j];
      var newKey = 'atarline_' + oldKey.slice('tether_'.length);
      if (localStorage.getItem(newKey) === null) localStorage.setItem(newKey, localStorage.getItem(oldKey));
      localStorage.removeItem(oldKey);
    }
  } catch (e) {}
  try {
    var mode = localStorage.getItem('atarline_theme') || 'light';
    var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) {}
})();
