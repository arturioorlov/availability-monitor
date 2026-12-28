// Applies the saved theme before first paint (same logic as src/app/providers/ThemeProvider.tsx).
;(function () {
  var pref = 'system'
  try {
    var v = window.localStorage.getItem('storagemon-theme')
    if (v === 'dark' || v === 'light' || v === 'system') pref = v
  } catch (e) {
    /* storage blocked */
  }
  var theme = pref === 'system' ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : pref
  var root = document.documentElement
  root.setAttribute('data-theme', theme)
  root.style.colorScheme = theme
  var meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#15191d' : '#f4f6f8')
})()
