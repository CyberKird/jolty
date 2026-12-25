// Before anything is drawn: the theme of the last start (theme.ts keeps it), so a window never opens in another theme's colours first.
;(function () {
  try {
    var look = JSON.parse(localStorage.getItem('jolty:look') || 'null')
    for (var k in look) document.documentElement.dataset[k] = String(look[k])
  } catch (e) {}
})()
