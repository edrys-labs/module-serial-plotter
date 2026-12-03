// The module's own texts in the classroom's languages; Edrys.language picks one,
// English when it or a text is missing
const TEXTS = {
  en: {
    wait: 'Waiting for data',
    live: 'Receiving',
    idle: 'No new data',
    stopped: 'Plotter stopped',
    loading: 'Loading…',
    clear: 'Clear the plot on this screen',
    plot: 'Plot of the serial data',
    noData: 'No data yet. The plot starts when the device sends values.',
    mustRun: 'The station terminal has to run {command}{execute}.',
    execute: ' (terminal execute: {subject})',
  },
  de: {
    wait: 'Warte auf Daten',
    live: 'Empfängt',
    idle: 'Keine neuen Daten',
    stopped: 'Plotter beendet',
    loading: 'Wird geladen…',
    clear: 'Plot auf diesem Bildschirm leeren',
    plot: 'Plot der seriellen Daten',
    noData: 'Noch keine Daten. Der Plot beginnt, sobald das Gerät Werte sendet.',
    mustRun: 'Das Terminal der Station muss {command} ausführen{execute}.',
    execute: ' (Terminal-execute: {subject})',
  },
  uk: {
    wait: 'Очікування даних',
    live: 'Отримання',
    idle: 'Нових даних немає',
    stopped: 'Плотер зупинено',
    loading: 'Завантаження…',
    clear: 'Очистити графік на цьому екрані',
    plot: 'Графік послідовних даних',
    noData: 'Даних ще немає. Графік почнеться, коли пристрій надішле значення.',
    mustRun: 'Термінал станції має запустити {command}{execute}.',
    execute: ' (execute термінала: {subject})',
  },
  ar: {
    wait: 'في انتظار البيانات',
    live: 'جارٍ الاستقبال',
    idle: 'لا توجد بيانات جديدة',
    stopped: 'توقف الراسم',
    loading: 'جارٍ التحميل…',
    clear: 'مسح الرسم على هذه الشاشة',
    plot: 'رسم البيانات التسلسلية',
    noData: 'لا توجد بيانات بعد. يبدأ الرسم عندما يرسل الجهاز قيمًا.',
    mustRun: 'يجب أن تشغّل طرفية المحطة {command}{execute}.',
    execute: ' (execute الطرفية: {subject})',
  },
  es: {
    wait: 'Esperando datos',
    live: 'Recibiendo',
    idle: 'Sin datos nuevos',
    stopped: 'Plotter detenido',
    loading: 'Cargando…',
    clear: 'Borrar el gráfico en esta pantalla',
    plot: 'Gráfico de los datos serie',
    noData: 'Aún no hay datos. El gráfico empieza cuando el dispositivo envía valores.',
    mustRun: 'El terminal de la estación tiene que ejecutar {command}{execute}.',
    execute: ' (execute del terminal: {subject})',
  },
}

function t(key) {
  const texts = TEXTS[(Edrys.language || 'en').split('-')[0]] || TEXTS.en
  return texts[key] || TEXTS.en[key]
}

/** The text of `key` with each {name} replaced by the node or string in `parts`. */
function fill(key, parts) {
  return t(key)
    .split(/\{(\w+)\}/)
    .flatMap((piece, i) => (i % 2 ? (parts[piece] ?? []) : piece))
    .filter((piece) => piece !== '')
}

// every language has every key
for (const lang of Object.keys(TEXTS)) {
  for (const key of Object.keys(TEXTS.en)) console.assert(TEXTS[lang][key], `i18n: ${lang}.${key} missing`)
}
