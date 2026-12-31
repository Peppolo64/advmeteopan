/** Tailwind 3 compilato in locale (al posto dello script CDN) così l'app funziona offline.
 *  I colori puntano alle variabili CSS dei temi (../sg-theme.js, condiviso con il sito). */
const { tailwindConfig } = require('../sg-theme.js');

module.exports = {
  darkMode: 'class',
  // skydata.js e geoid.js contengono solo dati: esaminarli rallentava la compilazione di decine di secondi
  content: ['./www/**/*.html', './www/*.js', '!./www/vendor/**', '!./www/skydata.js', '!./www/geoid.js'],
  theme: tailwindConfig.theme,
  plugins: [],
};
