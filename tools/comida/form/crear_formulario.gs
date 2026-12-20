/**
 * Creates the lunch game's Google Form ("Juego Preguntas Risa").
 * `clasp push`, then either open the web app's URL (doGet, below: made for a
 * phone) or, in script.google.com, pick crearFormulario and Run.
 *
 * The question titles are what form_to_facts.py reads from the responses CSV
 * (SECCIONES there): change them in both places.
 */
var SECCIONES = [
  {
    titulo: 'Manías y TOCs',
    ayuda: 'Cosas que haces sí o sí, aunque nadie entienda por qué. Saldrán como "¿Quién …?" con 4 nombres a elegir.',
    campo: 'Manía', n: 5,
    ejemplo: 'Ej.: "Cuenta los escalones cada vez que sube una escalera".',
  },
  {
    titulo: 'Liadas',
    ayuda: 'Ahora te ríes, pero vaya liada. No tiene que ser de fiesta.',
    campo: 'Liada', n: 3,
    ejemplo: 'Ej.: "Se quedó dormido en el tren y amaneció en Hendaya".',
  },
  {
    titulo: 'Me da vergüenza (pero me da la risa)',
    ayuda: 'Lo que te avergüenza contar… pero te parte de risa.',
    campo: 'Vergüenza', n: 5,
    ejemplo: 'Ej.: "Saludó a un desconocido convencido de que era su primo".',
  },
  {
    titulo: 'Comida',
    ayuda: 'Solo el plato o la comida, sin "me encanta" ni "odio". Saldrá como "¿Quién mataría por …?" y "¿Quién no soporta …?".',
    campos: ['Comida que te encanta 1', 'Comida que te encanta 2', 'Comida que odias 1', 'Comida que odias 2'],
    ejemplo: 'Ej.: "las croquetas de bacalao", "el pepino".',
  },
  {
    titulo: 'Fantaseo con…',
    ayuda: 'Termina la frase "Fantasea con…". Saldrá como "¿Quién fantasea con …?".',
    campo: 'Fantasea con', n: 2,
    ejemplo: 'Ej.: "dejarlo todo y abrir un chiringuito en Tarifa".',
  },
  {
    titulo: 'Dato curioso',
    ayuda: 'Algo de ti que crees que nadie sabe.',
    campo: 'Dato curioso', n: 2,
    ejemplo: 'Ej.: "Tiene el récord de su pueblo en lanzamiento de alpargata".',
  },
];

/**
 * The web app (deployed "execute as me, only myself"): opening its URL on a
 * phone creates the form the first time (after Google's permission screen) and
 * shows the link to send, a ready message and a WhatsApp button. Opening it
 * again shows the same form: it is never created twice (see olvidarFormulario).
 */
function doGet() {
  var f = formulario_();
  var url = f.getPublishedUrl();
  var msg = '¡Hola! 🤫 Para el juego de la comida necesito que rellenéis este formulario: ' +
    'cosas vuestras que los demás no saben (manías, liadas, vergüenzas…). Solo lo veo yo, ' +
    'y en la comida tendréis que adivinar de quién es cada cosa. ¡Ni una palabra a nadie! 👉 ' + url;
  var esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); };
  var html =
    '<div style="font:18px system-ui,sans-serif;max-width:560px;margin:auto;padding:16px">' +
    '<h2>✅ Formulario listo</h2>' +
    '<p>Enlace para los invitados:<br><a href="' + esc(url) + '" target="_blank">' + esc(url) + '</a></p>' +
    '<p><a href="https://wa.me/?text=' + encodeURIComponent(msg) + '" target="_top" ' +
    'style="display:block;text-align:center;background:#25d366;color:#fff;padding:14px;border-radius:10px;text-decoration:none;font-weight:bold">' +
    'Enviar por WhatsApp</a></p>' +
    '<p>O copia este mensaje:</p>' +
    '<textarea style="width:100%;height:9em;font-size:16px" readonly onclick="this.select()">' + esc(msg) + '</textarea>' +
    '<p style="color:#666">Para ver o editar el formulario (y descargar las respuestas en CSV): ' +
    '<a href="' + esc(f.getEditUrl()) + '" target="_blank">abrir en Google Forms</a>. ' +
    'Respuestas hasta ahora: ' + f.getResponses().length + '.</p></div>';
  return HtmlService.createHtmlOutput(html).setTitle('Juego Preguntas Risa')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** The form made earlier, or a new one. */
function formulario_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FORM_ID');
  if (id) {
    try {
      return FormApp.openById(id);
    } catch (e) {
      // Deleted from Drive: make a new one.
    }
  }
  var f = crearFormulario_();
  props.setProperty('FORM_ID', f.getId());
  return f;
}

/** From the editor: create the form (or find the one already made) and log its links. */
function crearFormulario() {
  var f = formulario_();
  Logger.log('Enlace para enviar: ' + f.getPublishedUrl());
  Logger.log('Enlace para editar: ' + f.getEditUrl());
}

/** From the editor: forget the form, so the next run makes a new one (the old one stays in Drive). */
function olvidarFormulario() {
  PropertiesService.getScriptProperties().deleteProperty('FORM_ID');
}

function crearFormulario_() {
  var f = FormApp.create('Juego Preguntas Risa 🤫');
  f.setDescription(
    'Para el juego de la comida. Cuéntanos cosas tuyas que los demás NO sepan: luego ' +
    'tendrán que adivinar de quién es cada una.\n\n' +
    '• Nadie más ve tus respuestas, solo quien organiza.\n' +
    '• Cuanto más gracioso o inesperado, mejor (pero que te parezca bien que se lea en voz alta).\n' +
    '• Escribe sin tu nombre, como si hablaras de otra persona: ' +
    '"Se comió una lombriz por 50 céntimos", no "Me comí…".\n' +
    '• No se lo cuentes a nadie: si te pillan, pierdes tu bonus.');
  f.setCollectEmail(false);
  f.setAllowResponseEdits(true);
  f.setLimitOneResponsePerUser(false);
  f.setProgressBar(true);
  f.setConfirmationMessage('¡Hecho! 🤐 Ni una palabra a nadie hasta la comida.');

  f.addTextItem().setTitle('Tu nombre').setHelpText('El que usa todo el mundo, tal cual saldrá en el juego.').setRequired(true);

  SECCIONES.forEach(function (s) {
    f.addPageBreakItem().setTitle(s.titulo).setHelpText(s.ayuda);
    var campos = s.campos || [];
    for (var i = 1; !s.campos && i <= s.n; i++) campos.push(s.campo + ' ' + i);
    campos.forEach(function (c, k) {
      var item = s.campos ? f.addTextItem() : f.addParagraphTextItem();
      item.setTitle(c).setRequired(true);
      if (k === 0) item.setHelpText(s.ejemplo);
    });
  });

  // A number: the 3 closest win.
  f.addPageBreakItem().setTitle('Un número')
    .setHelpText('Una pregunta sobre ti cuya respuesta sea un número. Ganan los 3 que más se acerquen. Ej.: "¿En cuántos países ha estado?" → 17 países.');
  f.addTextItem().setTitle('Número — pregunta').setRequired(true).setHelpText('Ej.: "¿Cuántas veces suspendió el teórico del carnet?"');
  f.addTextItem().setTitle('Número — respuesta').setRequired(true)
    .setValidation(FormApp.createTextValidation().requireNumber().setHelpText('Solo el número, sin letras.').build());
  f.addTextItem().setTitle('Número — unidad').setHelpText('Opcional: "países", "veces", "años"…');

  // A place: the wrong options are the other guests' places.
  f.addPageBreakItem().setTitle('Un sitio')
    .setHelpText('¿Dónde te pasó algo? Solo el sitio de verdad: las opciones falsas salen de los sitios de los demás.');
  f.addTextItem().setTitle('Sitio — pregunta').setRequired(true).setHelpText('Ej.: "¿Dónde perdió el móvil en unas fiestas?"');
  f.addTextItem().setTitle('Sitio — de verdad').setRequired(true).setHelpText('Ej.: "Pamplona". Solo el nombre del sitio.');

  // Ideas for "most likely to".
  f.addPageBreakItem().setTitle('Para terminar');
  f.addParagraphTextItem().setTitle('Ideas para "¿Quién es más probable que…?"')
    .setHelpText('Opcional. Situaciones absurdas para votar entre todos: "…se duerma en su propia boda". Una por línea.');

  return f;
}
