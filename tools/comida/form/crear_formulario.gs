/**
 * Creates the lunch game's Google Form ("Juego Preguntas Risa").
 * Paste into script.google.com (or `clasp push`), pick crearFormulario and Run.
 * The log prints the link to send and the link to edit.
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

function crearFormulario() {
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

  Logger.log('Enlace para enviar: ' + f.getPublishedUrl());
  Logger.log('Enlace para editar: ' + f.getEditUrl());
}
