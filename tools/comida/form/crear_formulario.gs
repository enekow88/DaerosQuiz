/**
 * Creates the lunch game's Google Form ("Juego Preguntas Risa").
 * Paste into script.google.com (or `clasp push`), pick crearFormulario and Run.
 * The log prints the link to send and the link to edit.
 *
 * The question titles are what form_to_facts.py reads from the responses CSV:
 * change them in both places.
 */
var CATEGORIAS = ['Infancia', 'Manías', 'Vergonzoso', 'Fiesta', 'Comida', 'Viajes', 'Trabajo', 'Amor', 'Deporte', 'Otro'];

function crearFormulario() {
  var f = FormApp.create('Juego Preguntas Risa 🤫');
  f.setDescription(
    'Para el juego de la comida. Cuéntanos cosas tuyas que los demás NO sepan: luego ' +
    'tendrán que adivinar de quién es cada una.\n\n' +
    '• Nadie más ve tus respuestas, solo quien organiza.\n' +
    '• Cuanto más gracioso o inesperado, mejor (pero que te parezca bien que se lea en voz alta).\n' +
    '• Escribe los datos sin tu nombre, como si hablaras de otra persona: ' +
    '"Se comió una lombriz por 50 céntimos", no "Me comí…".\n' +
    '• No se lo cuentes a nadie: si te pillan, pierdes tu bonus.');
  f.setCollectEmail(false);
  f.setAllowResponseEdits(true);
  f.setLimitOneResponsePerUser(false);
  f.setProgressBar(true);
  f.setConfirmationMessage('¡Hecho! 🤐 Ni una palabra a nadie hasta la comida.');

  f.addTextItem().setTitle('Tu nombre').setHelpText('El que usa todo el mundo, tal cual saldrá en el juego.').setRequired(true);

  // Three secrets: each becomes "¿Quién …?" with 4 names.
  f.addPageBreakItem().setTitle('Tus 3 secretos')
    .setHelpText('Cosas que te han pasado, manías, anécdotas… Saldrán como "¿Quién se comió una lombriz por 50 céntimos?" con 4 nombres a elegir.');
  for (var i = 1; i <= 3; i++) {
    f.addListItem().setTitle('Secreto ' + i + ' — tema').setChoiceValues(CATEGORIAS).setRequired(true)
      .setHelpText('Se enseña como pista antes de apostar.');
    f.addParagraphTextItem().setTitle('Secreto ' + i).setRequired(true)
      .setHelpText(i === 1 ? 'Sin tu nombre y sin "yo": "Se quedó encerrado en el baño de un Burger King una hora".' : '');
  }

  // Truth or lie.
  f.addPageBreakItem().setTitle('¿Verdad o trola?')
    .setHelpText('Una frase sobre ti. Puede ser verdad o mentira: los demás tendrán que adivinar cuál. Ej.: "Sabe tocar la gaita".');
  f.addTextItem().setTitle('Verdad o trola — frase').setRequired(true);
  f.addMultipleChoiceItem().setTitle('¿Es verdad?').setChoiceValues(['Verdad', 'Trola']).setRequired(true);

  // A number.
  f.addPageBreakItem().setTitle('Un número')
    .setHelpText('Una pregunta sobre ti cuya respuesta sea un número. Ganan los 3 que más se acerquen. Ej.: "¿En cuántos países ha estado?" → 17 países.');
  f.addListItem().setTitle('Número — tema').setChoiceValues(CATEGORIAS).setRequired(true);
  f.addTextItem().setTitle('Número — pregunta').setRequired(true).setHelpText('En tercera persona: "¿Cuántas veces suspendió el teórico del carnet?"');
  f.addTextItem().setTitle('Número — respuesta').setRequired(true)
    .setValidation(FormApp.createTextValidation().requireNumber().setHelpText('Solo el número, sin letras.').build());
  f.addTextItem().setTitle('Número — unidad').setHelpText('Opcional: "países", "veces", "años"…');

  // A place (optional).
  f.addPageBreakItem().setTitle('Un sitio (opcional)')
    .setHelpText('¿Dónde te pasó algo? Pon el sitio de verdad y tres parecidos para despistar. Ej.: "¿Dónde perdió el móvil en unas fiestas?" → Pamplona (falsos: Bilbao, Vitoria, Logroño).');
  f.addListItem().setTitle('Sitio — tema').setChoiceValues(CATEGORIAS);
  f.addTextItem().setTitle('Sitio — pregunta');
  f.addTextItem().setTitle('Sitio — de verdad');
  f.addTextItem().setTitle('Sitio — falsos').setHelpText('Tres sitios separados por comas.');

  // Ideas for "most likely to".
  f.addPageBreakItem().setTitle('Para terminar');
  f.addParagraphTextItem().setTitle('Ideas para "¿Quién es más probable que…?"')
    .setHelpText('Opcional. Situaciones absurdas para votar entre todos: "…se duerma en su propia boda". Una por línea.');

  Logger.log('Enlace para enviar: ' + f.getPublishedUrl());
  Logger.log('Enlace para editar: ' + f.getEditUrl());
}
