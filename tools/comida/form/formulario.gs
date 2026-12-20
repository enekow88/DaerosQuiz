/**
 * The lunch game's questionnaire ("Juego Preguntas Risa"), as an Apps Script web app.
 *
 * Two deployments of this same code (deploy.sh):
 *  - guests: anyone, no Google account. Pick your name, enter your PIN (the first
 *    time you choose it), answer; come back with the PIN to finish or change.
 *  - admin (`?admin=1`, only the owner): how many answered, the link + WhatsApp
 *    message, reset a forgotten PIN, and mail the answers to the owner as a CSV
 *    for Claude to read unopened (nobody reads them, not even the organizer).
 *
 * deploy.sh writes despliegue.gs (URL_INVITADOS), also kept out of git.
 * Answers live in the script properties (`r:<name>` JSON, `p:<name>` salted PIN hash);
 * photos are mailed on upload (`foto:<name>` = when, `mini:<name>` = a thumbnail).
 * The field titles are the CSV's columns, which form_to_facts.py reads: change them
 * in both places. The guest list (NOMBRES) is in nombres.gs, kept out of git.
 */
var SECCIONES = [
  { titulo: 'Manías y TOCs', ayuda: 'Cosas que haces sí o sí, aunque nadie entienda por qué. Saldrán como "¿Quién …?" con 4 nombres a elegir.',
    ejemplo: 'Ej.: "Cuenta los escalones cada vez que sube una escalera".', campos: serie_('Manía', 5) },
  { titulo: 'Liadas', ayuda: 'Ahora te ríes, pero vaya liada. No tiene que ser de fiesta.',
    ejemplo: 'Ej.: "Se quedó dormido en el tren y amaneció en Hendaya".', campos: serie_('Liada', 3) },
  { titulo: 'Me da vergüenza (pero me da la risa)', ayuda: 'Lo que te avergüenza contar… pero te parte de risa.',
    ejemplo: 'Ej.: "Saludó a un desconocido convencido de que era su primo".', campos: serie_('Vergüenza', 5) },
  { titulo: 'Comida', ayuda: 'Solo el plato o la comida, sin "me encanta" ni "odio". Saldrá como "¿Quién mataría por …?" y "¿Quién no soporta …?".',
    ejemplo: 'Ej.: "las croquetas de bacalao", "el pepino".', corto: true,
    campos: ['Comida que te encanta 1', 'Comida que te encanta 2', 'Comida que odias 1', 'Comida que odias 2'] },
  { titulo: 'Fantaseo con…', ayuda: 'Termina la frase "Fantasea con…". Saldrá como "¿Quién fantasea con …?".',
    ejemplo: 'Ej.: "dejarlo todo y abrir un chiringuito en Tarifa".', campos: serie_('Fantasea con', 2) },
  { titulo: 'Dato curioso', ayuda: 'Algo de ti que crees que nadie sabe.',
    ejemplo: 'Ej.: "Tiene el récord de su pueblo en lanzamiento de alpargata".', campos: serie_('Dato curioso', 2) },
  { titulo: 'Un número', ayuda: 'Una pregunta sobre ti cuya respuesta sea un número. Ganan los 3 que más se acerquen.',
    ejemplo: 'Ej.: "¿En cuántos países ha estado?" → 17 → países.', corto: true,
    campos: ['Número — pregunta', 'Número — respuesta', 'Número — unidad'], numero: 'Número — respuesta', opcionales: ['Número — unidad'] },
  { titulo: 'Un sitio', ayuda: '¿Dónde te pasó algo? Solo el sitio de verdad: las opciones falsas salen de los sitios de los demás.',
    ejemplo: 'Ej.: "¿Dónde perdió el móvil en unas fiestas?" → Pamplona.', corto: true,
    campos: ['Sitio — pregunta', 'Sitio — de verdad'] },
  { titulo: 'Para terminar', ayuda: 'Opcional. Situaciones absurdas para votar entre todos: "…se duerma en su propia boda". Una por línea.',
    campos: ['Ideas para "¿Quién es más probable que…?"'], opcionales: ['Ideas para "¿Quién es más probable que…?"'] },
];
var MAX_LEN = 400;
// The organizer collects the photos (the ¿Quién es quién? artifact): guests aren't asked for one.
var PIDE_FOTO = false;
var MAX_FOTO = 4 * 1024 * 1024; // bytes of the (already shrunk) photo
var MAX_FALLOS = 5; // wrong PINs in a row before a name is locked for a while
var BLOQUEO_S = 15 * 60;
var ASUNTO = 'Juego Preguntas Risa: respuestas (NO ABRIR, son para Claude)';
var ASUNTO_FOTO = 'Juego Preguntas Risa: foto (NO ABRIR, para Claude) - ';

function serie_(nombre, n) {
  var out = [];
  for (var i = 1; i <= n; i++) out.push(nombre + ' ' + i);
  return out;
}

function campos_() {
  var out = [];
  SECCIONES.forEach(function (s) { out = out.concat(s.campos); });
  return out;
}

function opcional_(campo) {
  return SECCIONES.some(function (s) { return (s.opcionales || []).indexOf(campo) >= 0; });
}

/** Required answers still missing, the photo included. */
function faltan_(nombre, r) {
  var n = campos_().filter(function (c) { return !opcional_(c) && !r[c]; }).length;
  return n + (!PIDE_FOTO || props_().getProperty('foto:' + nombre) ? 0 : 1);
}

function nombres_() {
  return typeof NOMBRES === 'undefined' ? [] : NOMBRES;
}

function props_() {
  return PropertiesService.getScriptProperties();
}

function esOwner_() {
  try {
    var me = Session.getEffectiveUser().getEmail();
    var who = Session.getActiveUser().getEmail();
    return !!me && who === me;
  } catch (e) {
    return false; // not authorized yet, or a guest
  }
}

// ------------------------------------------------------------------ pages

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.admin === '1') {
    if (!esOwner_()) return pagina_('<p>Esta página es solo para quien organiza.</p>');
    return admin_(p);
  }
  var t = HtmlService.createTemplateFromFile('invitado');
  t.datos = JSON.stringify({ nombres: nombres_(), secciones: SECCIONES, maxLen: MAX_LEN, pideFoto: PIDE_FOTO });
  return t.evaluate().setTitle('Juego Preguntas Risa 🤫').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function pagina_(cuerpo) {
  return HtmlService.createHtmlOutput('<div style="font:18px system-ui,sans-serif;max-width:560px;margin:auto;padding:16px">' + cuerpo + '</div>')
    .setTitle('Juego Preguntas Risa').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function esc_(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function admin_(p) {
  var props = props_();
  var aviso = '';
  if (p.enviar === '1') aviso = enviarRespuestas_();
  if (p.olvidarPin && nombres_().indexOf(p.olvidarPin) >= 0) {
    props.deleteProperty('p:' + p.olvidarPin);
    CacheService.getScriptCache().remove('f:' + p.olvidarPin);
    aviso = 'PIN de ' + p.olvidarPin + ' borrado: la próxima vez que entre elegirá uno nuevo (sus respuestas siguen ahí).';
  }
  var url = typeof URL_INVITADOS === 'undefined' ? '(falta: ejecuta deploy.sh)' : URL_INVITADOS;
  var self = ScriptApp.getService().getUrl();
  var msg = '¡Hola! 🤫 Para el juego de la comida necesito que rellenéis esto: cosas vuestras que los demás ' +
    'no saben (manías, liadas, vergüenzas…). Elegid vuestro nombre y un PIN de 4 cifras (apuntadlo: con él ' +
    'podéis volver y terminarlo otro día). Nadie lee las respuestas, ni yo: las prepara una IA y las veremos ' +
    'todos por primera vez en la comida, donde habrá que adivinar de quién es cada cosa. ¡Ni una palabra a nadie! 👉 ' + url;
  var total = campos_().filter(function (c) { return !opcional_(c); }).length + (PIDE_FOTO ? 1 : 0);
  var filas = nombres_().map(function (n) {
    var r = JSON.parse(props.getProperty('r:' + n) || '{}');
    var hechos = total - faltan_(n, r);
    var estado = hechos === total ? '✅ completo' : hechos ? '✍️ ' + hechos + '/' + total : '— sin empezar';
    var pin = props.getProperty('p:' + n)
      ? ' <a href="' + esc_(self + '?admin=1&olvidarPin=' + encodeURIComponent(n)) + '" target="_top" style="font-size:14px">olvidar PIN</a>'
      : '';
    return '<tr><td>' + esc_(n) + '</td><td>' + estado + pin + '</td></tr>';
  }).join('');
  var boton = function (href, color, texto) {
    return '<p><a href="' + esc_(href) + '" target="_top" style="display:block;text-align:center;background:' + color +
      ';color:#fff;padding:14px;border-radius:10px;text-decoration:none;font-weight:bold">' + texto + '</a></p>';
  };
  return pagina_(
    '<h2>🤫 Juego Preguntas Risa</h2>' +
    (aviso ? '<p style="background:#e8f5e9;padding:12px;border-radius:8px">' + esc_(aviso) + '</p>' : '') +
    '<p style="overflow-wrap:anywhere">Enlace para los invitados:<br><a href="' + esc_(url) + '" target="_blank">' + esc_(url) + '</a></p>' +
    boton('https://wa.me/?text=' + encodeURIComponent(msg), '#25d366', 'Enviar por WhatsApp') +
    '<p>O copia este mensaje:</p>' +
    '<textarea style="width:100%;height:9em;font-size:16px" readonly onclick="this.select()">' + esc_(msg) + '</textarea>' +
    '<h3>Quién ha contestado</h3><table style="width:100%;font-size:17px">' + filas + '</table>' +
    '<p style="color:#666;font-size:15px">Solo se ve cuánto lleva cada uno, nunca qué ha puesto.</p>' +
    '<p>Cuando hayan contestado todos:</p>' +
    boton(self + '?admin=1&enviar=1', '#1a73e8', 'Mandar las respuestas a Claude sin verlas') +
    '<p style="color:#666">Te llega un correo a ti mismo con las respuestas adjuntas: <b>no lo abras</b>, Claude lo lee desde Gmail.</p>');
}

// ------------------------------------------------------- guests (google.script.run)

function hash_(nombre, pin) {
  var props = props_();
  var sal = props.getProperty('SAL');
  if (!sal) {
    sal = Utilities.getUuid();
    props.setProperty('SAL', sal);
  }
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + '|' + nombre + '|' + pin));
}

/** Whether a name already has a PIN (so the page asks for it once or twice). */
function estado(nombre) {
  if (nombres_().indexOf(nombre) < 0) throw new Error('Ese nombre no está en la lista.');
  return { tienePin: !!props_().getProperty('p:' + nombre) };
}

/** Checks the PIN (sets it the first time) and returns this guest's answers so far. */
function entrar(nombre, pin) {
  if (nombres_().indexOf(nombre) < 0) throw new Error('Ese nombre no está en la lista.');
  if (!/^\d{4}$/.test(String(pin))) throw new Error('El PIN son 4 cifras.');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = props_();
    var cache = CacheService.getScriptCache();
    var fallos = Number(cache.get('f:' + nombre) || 0);
    if (fallos >= MAX_FALLOS) throw new Error('Demasiados intentos. Espera un cuarto de hora y vuelve a probar.');
    var guardado = props.getProperty('p:' + nombre);
    if (!guardado) {
      props.setProperty('p:' + nombre, hash_(nombre, pin));
    } else if (guardado !== hash_(nombre, pin)) {
      cache.put('f:' + nombre, String(fallos + 1), BLOQUEO_S);
      throw new Error('PIN incorrecto.' + (fallos + 1 >= MAX_FALLOS ? ' Demasiados intentos: espera un cuarto de hora.' : ''));
    }
    cache.remove('f:' + nombre);
    var r = JSON.parse(props.getProperty('r:' + nombre) || '{}');
    r._mini = props.getProperty('mini:' + nombre) || ''; // their photo, small, to show it's there
    return r;
  } finally {
    lock.releaseLock();
  }
}

/** Saves this guest's answers (any part of them: they can come back and finish). */
function guardar(nombre, pin, respuestas) {
  entrar(nombre, pin);
  var limpio = {};
  campos_().forEach(function (c) {
    var v = respuestas && respuestas[c] != null ? String(respuestas[c]).trim().slice(0, MAX_LEN) : '';
    if (v) limpio[c] = v;
  });
  var num = limpio['Número — respuesta'];
  if (num && !/^-?\d+([.,]\d+)?$/.test(num)) throw new Error('La respuesta del número tiene que ser solo un número.');
  limpio._hora = new Date().toISOString();
  props_().setProperty('r:' + nombre, JSON.stringify(limpio));
  return { faltan: faltan_(nombre, limpio) };
}

/**
 * The guest's photo: `grande` (~1024 px, for the avatar) is mailed to the owner at once
 * (subject ASUNTO_FOTO + name: Claude reads it from Gmail, unopened; no Drive access needed);
 * `mini` (~120 px) is kept to show it back. A new photo sends a new mail: the latest one counts.
 */
function subirFoto(nombre, pin, grande, mini) {
  entrar(nombre, pin);
  var m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/.exec(String(grande));
  var m2 = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(String(mini)) && String(mini).length < 8500;
  if (!m || !m2) throw new Error('No se ha podido leer la foto. Prueba con otra.');
  var bytes = Utilities.base64Decode(m[1]);
  if (bytes.length > MAX_FOTO) throw new Error('La foto es demasiado grande.');
  var hora = new Date().toISOString();
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), ASUNTO_FOTO + nombre,
    'Foto para el avatar de ' + nombre + ' (' + hora + '), para Claude.',
    { attachments: [Utilities.newBlob(bytes, 'image/jpeg', nombre + '.jpg')] });
  var props = props_();
  props.setProperty('foto:' + nombre, hora);
  props.setProperty('mini:' + nombre, mini);
  var r = JSON.parse(props.getProperty('r:' + nombre) || '{}');
  return { faltan: faltan_(nombre, r) };
}

// ------------------------------------------------------------ the CSV for Claude

function enviarRespuestas_() {
  var props = props_();
  var cols = campos_();
  var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
  var rows = [['Marca temporal', 'Tu nombre'].concat(cols).map(q).join(',')];
  nombres_().forEach(function (n) {
    var r = props.getProperty('r:' + n);
    if (!r) return;
    r = JSON.parse(r);
    rows.push([r._hora, n].concat(cols.map(function (c) { return r[c]; })).map(q).join(','));
  });
  if (rows.length === 1) return 'Todavía no ha contestado nadie: no se ha enviado nada.';
  var adjuntos = [Utilities.newBlob(rows.join('\r\n'), 'text/csv', 'respuestas.csv')];
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), ASUNTO,
    'Respuestas del juego, para Claude (las fotos llegan en correos aparte). No las abras si juegas.', { attachments: adjuntos });
  return 'Enviadas las respuestas de ' + (rows.length - 1) + ' personas a tu correo («' + ASUNTO + '»). No lo abras: díselo a Claude.';
}
