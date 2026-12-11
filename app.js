/* Cuentas Claras · app del celular (versión 1.5)
 * Habla con el Apps Script de la hoja (self.CC_SERVIDOR). Todo pedido lleva el PIN guardado en este celular.
 * Vistas: Registro (el único lugar donde se crea o se cambia un movimiento) · Por definir · Movimientos · Resumen · Ajustes.
 * Sin internet, lo nuevo queda en una cola en el celular (IndexedDB) y se envía solo al volver la conexión, aunque se cierre la app.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LS = { pin: 'cc_pin', listas: 'cc_listas' };
  const PD = 'Por definir';
  /** Íconos dibujados (SVG), en vez de emojis: se ven igual en cualquier celular. */
  const ICONOS = {
    clip: '<path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>',
    archivo: '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    flecha: '<path d="M9 6l6 6-6 6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  };
  function icono(n) { return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">' + ICONOS[n] + '</svg>'; }
  const MAX_SOPORTES = 2;
  const estado = { movimiento: PD, moneda: 'COP', archivos: [], listas: null, editando: null, resumen: null,
                   textoCompartido: '', ultimaCarga: null };

  /* ---------------- servidor (con barra de carga) ---------------- */
  let enCurso = 0;
  function cargando(mas) { enCurso = Math.max(0, enCurso + mas); $('barra-carga').hidden = enCurso === 0; }
  async function api(accion, extra) {
    const pin = localStorage.getItem(LS.pin) || '';
    cargando(1);
    try {
      const r = await fetch(self.CC_SERVIDOR, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ pin: pin, accion: accion }, extra || {})),   // text/plain: sin "preflight"
        redirect: 'follow',
      });
      if (!r.ok) throw new Error('El servidor respondió ' + r.status);
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Error desconocido');
      estado.ultimaCarga = new Date();
      return j;
    } finally { cargando(-1); pintarSync(); }
  }
  function textoError(e) {
    if (!navigator.onLine) return 'No hay internet. Revisa la conexión e intenta otra vez; lo que escribiste sigue aquí.';
    if (e instanceof TypeError) return 'No pude hablar con el servidor. Intenta otra vez en un momento.';
    return e.message || String(e);
  }
  function ocupado(si, texto) { $('ocupado').hidden = !si; if (texto) $('ocupado-texto').textContent = texto; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
  function mostrarError(id, t) { const p = $(id); p.textContent = t; p.hidden = !t; }
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function nombreMes(m) { const p = String(m).split('-'); return MESES[Number(p[1]) - 1] + ' ' + p[0]; }
  function fechaCorta(iso) { return iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''; }
  function sinTildes(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function id3(id) { return String(id).padStart(3, '0'); }
  function hoy() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
  function hora(d) { return d ? d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : ''; }

  /* ---------------- vistas ---------------- */
  function mostrar(vista) {
    document.querySelectorAll('.pestanas button').forEach(b => b.classList.toggle('activa', b.dataset.vista === vista));
    document.querySelectorAll('.vista').forEach(s => { s.hidden = s.id !== 'vista-' + vista; });
    if (vista === 'pendientes') cargarPendientes();
    if (vista === 'recientes') cargarMovimientos();
    if (vista === 'resumen') cargarResumen();
    if (vista === 'ajustes') pintarSync();
    if (vista !== 'nuevo') visor.cerrar();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.pestanas button').forEach(b => b.addEventListener('click', () => mostrar(b.dataset.vista)));

  /* ---------------- listas ---------------- */
  function llenar(sel, opciones, porDefecto) {
    const s = $(sel); const actual = s.value;
    s.innerHTML = '';
    opciones.forEach(o => { const op = document.createElement('option'); op.value = op.textContent = o; s.appendChild(op); });
    // Solo se conserva lo que la persona eligió; si no tocó el campo, arranca en el valor por defecto ("Por definir").
    s.value = s.dataset.tocado && opciones.includes(actual) ? actual : (opciones.includes(porDefecto) ? porDefecto : opciones[0] || '');
    marcarPD(s);
  }
  function marcarPD(s) { s.classList.toggle('es-pd', s.value === PD); }
  const CAMPOS_LISTA = ['tipo', 'detalle', 'cuenta', 'estado', 'apartamento'];
  CAMPOS_LISTA.forEach(id => $(id).addEventListener('change', () => { $(id).dataset.tocado = '1'; marcarPD($(id)); }));
  function tocar(id) { $(id).dataset.tocado = '1'; }
  function aplicarListas(L) {
    estado.listas = L;
    llenar('tipo', L.tipo, PD);
    llenar('cuenta', L.cuenta, PD);
    llenar('estado', L.estado, PD);
    llenar('apartamento', L.apartamento.map(String), PD);
    llenarDetalles();
  }
  /** Detalle: solo lo que está en la lista (hoja Listas, columna H). "Por definir" siempre está; el botón + agrega uno nuevo. */
  function llenarDetalles(valor) {
    if (!estado.listas) return;
    const s = $('detalle'), antes = valor != null ? valor : s.value;
    const lista = estado.listas.detalles || (estado.listas.conceptos || []).map(c => c.detalle);
    const unicos = [PD].concat([...new Set(lista)].sort((a, b) => a.localeCompare(b)));
    if (antes && !unicos.includes(antes)) unicos.push(antes);   // un detalle viejo que no está en la lista se conserva
    const conservar = valor != null || s.dataset.tocado;
    llenar('detalle', unicos, PD);
    s.value = conservar && unicos.includes(antes) ? antes : PD; marcarPD(s);
  }
  async function cargarListas() {
    const guardadas = localStorage.getItem(LS.listas);
    if (guardadas) { try { aplicarListas(JSON.parse(guardadas)); } catch (e) { /* se recargan abajo */ } }
    if (!localStorage.getItem(LS.pin)) return;
    try {
      const L = await api('listas');
      delete L.ok;
      localStorage.setItem(LS.listas, JSON.stringify(L));
      if (!estado.editando) aplicarListas(L); else estado.listas = L;
    } catch (e) { if (!guardadas) mostrarError('error-nuevo', 'No pude traer las listas: ' + textoError(e)); }
  }
  $('mas-detalle').addEventListener('click', async () => {
    const nuevo = (prompt('Nuevo detalle para la lista (por ejemplo: Gas, Portería, Arreglo baño):') || '').trim();
    if (!nuevo) return;
    try {
      ocupado(true, 'Agregando a la lista…');
      const r = await api('agregarDetalle', { detalle: nuevo });
      const L = Object.assign({}, r); delete L.ok; delete L.detalle;
      localStorage.setItem(LS.listas, JSON.stringify(L));
      estado.listas = L;
      llenarDetalles(r.detalle);
    } catch (e) { alert(textoError(e)); }
    finally { ocupado(false); }
  });

  /* ---------------- valores ---------------- */
  function aNumero(x) {
    let s = String(x || '').replace(/[^\d.,-]/g, '');
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    return Number(s);
  }
  function pesos(n) { return '$' + Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 }); }
  function leerValor() {
    const n = aNumero($('valor').value);
    $('valor-leido').textContent = n > 0 ? (estado.moneda === 'USD' ? 'US' : '') + pesos(n) : '';
    pintarAyudaValor();
  }
  $('valor').addEventListener('input', leerValor);

  function segmentos(id, clave, alCambiar) {
    $(id).querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      elegirSegmento(id, clave, b.dataset.valor);
      if (alCambiar) alCambiar(b.dataset.valor);
    }));
  }
  function elegirSegmento(id, clave, valor) {
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('activo', x.dataset.valor === valor));
    estado[clave] = valor;
    if (id === 'seg-movimiento') $('form-nuevo').dataset.mov = codigoMov(valor);   // el color del formulario sigue al movimiento
  }
  function codigoMov(m) { return m === 'Salida' || m === 'Entrada' || m === 'Control' ? m : 'PD'; }
  segmentos('seg-movimiento', 'movimiento', v => {
    // El Tipo sigue al Movimiento cada vez que se cambia: Entró → Ingreso, Saldo del banco → Saldo extracto,
    // Salió o Por definir → Por definir. Solo se respeta un Tipo que la persona eligió a mano (uno distinto de estos).
    const L = estado.listas;
    if (L) {
      const actual = $('tipo').value, automatico = actual === PD || actual === 'Ingreso' || actual === 'Saldo extracto';
      let nuevo = v === 'Control' ? 'Saldo extracto' : v === 'Entrada' ? 'Ingreso' : PD;
      if (nuevo !== PD && !L.tipo.includes(nuevo)) nuevo = PD;
      if (automatico && actual !== nuevo) {
        $('tipo').value = nuevo;
        if (nuevo === PD) delete $('tipo').dataset.tocado; else tocar('tipo');
        llenarDetalles(); marcarPD($('tipo'));
      }
      if (v === 'Control' && L.estado.includes('Control')) { $('estado').value = 'Control'; tocar('estado'); marcarPD($('estado')); }
      else if (v !== 'Control' && $('estado').value === 'Control') { $('estado').value = PD; delete $('estado').dataset.tocado; marcarPD($('estado')); }
    }
    pintarAyudaValor();
  });
  segmentos('seg-moneda', 'moneda', leerValor);
  $('cuenta').addEventListener('change', pintarAyudaValor);

  /** Debajo del valor: en USD, cuánto es en pesos; en "Saldo del banco", si cuadra con lo registrado. */
  function pintarAyudaValor() {
    const p = $('valor-extra'); let t = '';
    const n = aNumero($('valor').value), L = estado.listas;
    if (estado.moneda === 'USD' && L && L.dolar && L.dolar.promedio) {
      t = (n > 0 ? '≈ ' + pesos(Math.round(n * L.dolar.promedio)) + ' en pesos, con el ' : 'En pesos se calcula con el ') +
          'dólar del ' + fechaCorta(L.dolar.fecha) + ' (' + pesos(L.dolar.promedio) + ').';
    } else if (estado.movimiento === 'Control') {
      if (!estado.resumen) { if (localStorage.getItem(LS.pin) && navigator.onLine) api('resumen').then(r => { estado.resumen = r; pintarAyudaValor(); }).catch(() => {}); }
      else {
        const b = estado.resumen.bancos.find(x => x.banco === $('cuenta').value);
        if (b) {
          const reg = aNumero(b.actual) || 0;
          t = 'Según tus registros, ' + b.banco + ' debería tener ' + pesos(reg) + '.';
          if (n > 0) t += Math.round(n - reg) === 0 ? ' Cuadra.' : ' Diferencia: ' + pesos(n - reg) + ' (revisa si falta registrar algo).';
        }
      }
    }
    p.textContent = t; p.hidden = !t;
  }

  /* ---------------- archivos adjuntos ---------------- */
  function cupoSoportes() { return MAX_SOPORTES - (estado.editando ? estado.editando.soportes.length : 0); }
  function pintarAdjuntos() {
    const n = estado.archivos.length, cupo = cupoSoportes();
    $('caja-adjunto').classList.toggle('con-archivo', n > 0);
    $('texto-adjunto').textContent = cupo <= 0 ? 'Ya tiene 2 soportes' : (n === 0 ? (estado.editando ? 'Agregar soporte' : 'Foto o PDF del recibo') : (n < cupo ? 'Agregar el otro soporte' : 'Ya están los 2 soportes'));
    const cont = $('lista-adjuntos'); cont.innerHTML = '';
    estado.archivos.forEach((f, i) => {
      const d = document.createElement('div'); d.className = 'adj';
      d.innerHTML = /^image\//.test(f.type) ? '<img alt="Soporte ' + (i + 1) + '">' : '<div class="pdf">' + icono('archivo') + '</div>';
      if (/^image\//.test(f.type)) d.querySelector('img').src = URL.createObjectURL(f);
      d.firstChild.addEventListener('click', () => verBlob(f, f.type, f.name || 'Soporte ' + (i + 1)));
      const nom = document.createElement('div'); nom.textContent = (i + 1) + '. ' + (f.name || 'archivo'); d.appendChild(nom);
      const q = document.createElement('button'); q.type = 'button'; q.innerHTML = icono('x'); q.title = 'Quitar'; q.setAttribute('aria-label', 'Quitar');
      q.addEventListener('click', () => { estado.archivos.splice(i, 1); pintarAdjuntos(); });
      d.appendChild(q); cont.appendChild(d);
    });
    $('leer-ia').hidden = !(n > 0 || (estado.editando && estado.editando.soportes.length));
  }
  function agregarArchivos(lista) {
    const nuevos = [];
    for (const f of Array.from(lista || [])) {
      if (f.type && !/^image\/|pdf$/.test(f.type)) continue;   // solo fotos y PDF
      if (estado.archivos.length >= cupoSoportes()) break;
      estado.archivos.push(f); nuevos.push(f);
    }
    pintarAdjuntos();
    if (nuevos.length && pantallaAncha()) verBlob(nuevos[0], nuevos[0].type, nuevos[0].name || 'Soporte');   // en el PC: al lado del formulario
    return nuevos.length;
  }
  $('archivo').addEventListener('change', e => { agregarArchivos(e.target.files); e.target.value = ''; });

  /** Fotos: se achican (lado mayor 1800 px, JPEG) para que suban rápido. PDF y otros: tal cual. */
  async function prepararArchivo(f) {
    if (/^image\/(jpeg|png|webp|heic|heif)$/.test(f.type)) {
      try {
        const bmp = await createImageBitmap(f);
        const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
        if (k < 1 || f.size > 900000) {
          const c = document.createElement('canvas');
          c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
          c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
          const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
          return { blob: blob, tipo: 'image/jpeg', nombre: (f.name || 'foto').replace(/\.\w+$/, '') + '.jpg' };
        }
      } catch (e) { /* si el navegador no puede, se manda el original */ }
    }
    return { blob: f, tipo: f.type || 'application/octet-stream', nombre: f.name || 'archivo' };
  }
  function aBase64(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1]);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
  }

  /* ---------------- leer con IA (botón + ruedita) ---------------- */
  $('leer-ia').addEventListener('click', async () => {
    const boton = $('leer-ia');
    boton.hidden = true; $('leyendo').hidden = false;
    const inicio = Date.now();
    const reloj = setInterval(() => { $('leyendo-texto').textContent = 'Leyendo el recibo con IA… ' + Math.round((Date.now() - inicio) / 1000) + ' s'; }, 500);
    try {
      // Se leen JUNTOS todos los soportes del movimiento (máximo 2): los ya guardados y los nuevos sin guardar.
      const notasSinIA = quitarNotaIA($('notas').value);
      const comp = estado.textoCompartido && !notasSinIA.includes(estado.textoCompartido) ? estado.textoCompartido : '';
      const extra = { texto: [comp, notasSinIA].filter(Boolean).join('\n'), archivos: [] };
      if (estado.editando) extra.id = estado.editando.id;
      for (const f of estado.archivos) {
        const p = await prepararArchivo(f);
        extra.archivos.push({ nombre: p.nombre, tipo: p.tipo, base64: await aBase64(p.blob) });
      }
      const r = await api('leer', extra);
      llenarConLectura(r.datos, r.fuente, r.leidos || []);
    } catch (e) { mostrarError('error-nuevo', 'No se pudo leer: ' + textoError(e)); }
    finally { clearInterval(reloj); $('leyendo').hidden = true; $('leyendo-texto').textContent = 'Leyendo el recibo…'; pintarAdjuntos(); }
  });
  /** Se recuerda lo que escribió la última lectura en Notas, para reemplazarlo (y no repetirlo) al volver a leer. */
  function quitarNotaIA(txt) {
    txt = String(txt || '');
    if (estado.notaIA) txt = txt.split(estado.notaIA).join('');
    return txt.replace(/\n{2,}/g, '\n').trim();
  }
  function llenarConLectura(d, fuente, leidos) {
    // Lo que llenó la lectura anterior vuelve a "Por definir" antes de poner lo nuevo
    document.querySelectorAll('.leido-ia').forEach(x => {
      if (x.tagName === 'SELECT') { x.value = PD; delete x.dataset.tocado; marcarPD(x); }
      if (x.id === 'valor') x.value = '';
      if (x.id === 'seg-movimiento') elegirSegmento('seg-movimiento', 'movimiento', PD);
      x.classList.remove('leido-ia');
    });
    const marca = el => el.classList.add('leido-ia');
    const poner = (id, v) => { if (v && v !== PD) { ponerEnLista(id, v); marcarPD($(id)); marca($(id)); } };
    if (d.fecha) { $('fecha').value = d.fecha; marca($('fecha')); }
    if (d.valor) { $('valor').value = String(d.valor); marca($('valor')); }
    elegirSegmento('seg-moneda', 'moneda', d.moneda || 'COP');
    if (d.movimiento && d.movimiento !== PD) { elegirSegmento('seg-movimiento', 'movimiento', d.movimiento); marca($('seg-movimiento')); }
    poner('tipo', d.tipo); llenarDetalles(); poner('detalle', d.detalle);
    poner('cuenta', d.cuenta); poner('apartamento', String(d.apartamento || '')); poner('estado', d.estado);
    const docs = (leidos || []).map((n, i) => 'Soporte ' + (i + 1) + ' (' + n + ')' + (d.documentos && d.documentos[i] ? ': ' + d.documentos[i] : ''));
    const nota = ['Leído con IA (' + fuente + ') de ' + (leidos.length === 1 ? '1 soporte' : leidos.length + ' soportes juntos'),
                  d.resumen, d.contraparte ? 'Contraparte: ' + d.contraparte : ''].filter(Boolean).join('. ');
    $('notas').value = [quitarNotaIA($('notas').value), nota].filter(Boolean).join('\n');
    estado.notaIA = nota;
    leerValor();
    $('aviso').innerHTML = 'La IA leyó ' + (leidos.length === 1 ? 'el soporte' : 'los ' + leidos.length + ' soportes juntos') +
      ' y llenó lo marcado en amarillo (confianza ' + esc(d.confianza || '?') + '). Revísalo, corrige lo que haga falta y guarda.' +
      (docs.length ? '<br><span class="pequeno">' + docs.map(esc).join('<br>') + '</span>' : '');
    $('aviso').hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- guardar ---------------- */
  function limpiarFormulario(conservarCompartido) {
    if (!conservarCompartido) borrarCompartido();
    estado.editando = null; estado.textoCompartido = ''; estado.notaIA = '';
    $('modo-edicion').hidden = true; $('soportes-existentes').hidden = true; $('aviso').hidden = true;
    $('boton-guardar').textContent = 'Guardar';
    $('form-nuevo').reset();
    document.querySelectorAll('.leido-ia').forEach(x => x.classList.remove('leido-ia'));
    $('fecha').value = hoy();
    elegirSegmento('seg-movimiento', 'movimiento', PD);
    elegirSegmento('seg-moneda', 'moneda', 'COP');
    estado.archivos = []; pintarAdjuntos();
    CAMPOS_LISTA.forEach(id => { delete $(id).dataset.tocado; });
    if (estado.listas) aplicarListas(estado.listas);
    visor.cerrar();
    leerValor(); mostrarError('error-nuevo', '');
  }

  $('form-nuevo').addEventListener('submit', async e => {
    e.preventDefault();
    mostrarError('error-nuevo', '');
    if (!localStorage.getItem(LS.pin)) { mostrar('ajustes'); return; }
    const valor = aNumero($('valor').value);
    const faltan = [];
    if (!$('fecha').value) faltan.push('la fecha');
    if (!(valor > 0)) faltan.push('el valor');
    if (faltan.length) { mostrarError('error-nuevo', 'Falta ' + faltan.join(' y ') + '. Lo demás puede quedar "Por definir".'); return; }
    const datos = {
      fecha: $('fecha').value, movimiento: estado.movimiento, tipo: $('tipo').value, detalle: $('detalle').value,
      valor: valor, moneda: estado.moneda, cuenta: $('cuenta').value, estado: $('estado').value,
      apartamento: $('apartamento').value, notas: $('notas').value.trim(),
    };
    const editando = estado.editando;
    if (!editando) datos.idCliente = idNuevo();   // si se reenvía (cola sin internet), el servidor no lo duplica
    $('boton-guardar').disabled = true;
    const archivos = [];
    try {
      for (const [i, f] of estado.archivos.entries()) {
        ocupado(true, 'Preparando el soporte ' + (i + 1) + '…');
        const p = await prepararArchivo(f);
        archivos.push({ nombre: p.nombre, tipo: p.tipo, base64: await aBase64(p.blob) });
      }
      ocupado(true, editando ? 'Guardando los cambios…' : 'Guardando…');
      const r = editando ? await api('editar', { id: editando.id, datos: datos, archivos: archivos })
                         : await api('guardar', { datos: datos, archivos: archivos });
      estado.resumen = null;
      borrarCompartido();
      mostrarResultado('Guardado', (editando ? 'Cambios guardados en el movimiento ' : 'Quedó como el movimiento ') + id3(r.id) + ': ' +
        (datos.detalle !== PD ? datos.detalle : datos.tipo) + ' · ' + (datos.moneda === 'USD' ? 'US' : '') + pesos(valor) + '.' +
        (r.corridos ? ' Por su fecha, quedó en su lugar y ' + r.corridos + ' movimiento(s) cambiaron de número.' : ''),
        r.soportes && r.soportes.length ? 'Soportes: ' + r.soportes.join(' · ') : 'Sin soporte adjunto.');
      actualizarGlobo();
    } catch (err) {
      if (!editando && (err instanceof TypeError || !navigator.onLine) && archivos.length === estado.archivos.length) {
        try {
          await cola.poner({ idCliente: datos.idCliente, datos: datos, archivos: archivos, cuando: Date.now() });
          pedirEnvioEnSegundoPlano();
          pintarSync(); borrarCompartido();
          mostrarResultado('Guardado en el celular', 'Sin internet: quedó guardado en este celular (' + (datos.detalle !== PD ? datos.detalle : datos.tipo) + ' · ' +
            (datos.moneda === 'USD' ? 'US' : '') + pesos(valor) + '). Se envía solo apenas vuelva la conexión, aunque cierres la app. Arriba ves cuántos faltan por subir.',
            archivos.length ? archivos.length + ' soporte(s) esperando con él.' : '');
          return;
        } catch (e2) { /* sin espacio en el celular: se muestra el error normal */ }
      }
      mostrarError('error-nuevo', textoError(err));
    } finally {
      ocupado(false); $('boton-guardar').disabled = false;
    }
  });
  function mostrarResultado(titulo, texto, sub) {
    $('form-nuevo').hidden = true; $('resultado').hidden = false; visor.cerrar();
    $('resultado-titulo').textContent = titulo; $('resultado-texto').textContent = texto; $('resultado-soporte').textContent = sub || '';
    window.scrollTo(0, 0);
  }
  $('otro').addEventListener('click', () => { $('resultado').hidden = true; $('form-nuevo').hidden = false; limpiarFormulario(); window.scrollTo(0, 0); });

  /* ---------------- editar un movimiento (se abre desde Por definir, Movimientos o Resumen) ---------------- */
  function ponerEnLista(sel, valor) {
    const s = $(sel); const v = valor == null ? '' : String(valor);
    if (v && ![...s.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = o.textContent = v; s.appendChild(o); }
    s.value = v || PD;
    s.dataset.tocado = '1';
  }
  async function abrirEdicion(id) {
    try {
      ocupado(true, 'Abriendo el movimiento…');
      const m = (await api('obtener', { id: id })).mov;
      limpiarFormulario();
      estado.editando = m;
      $('resultado').hidden = true; $('form-nuevo').hidden = false;
      $('edicion-id').textContent = id3(m.id);
      $('modo-edicion').hidden = false;
      $('fecha').value = m.fecha;
      elegirSegmento('seg-movimiento', 'movimiento', m.movimiento || PD);
      ponerEnLista('tipo', m.tipo); llenarDetalles(m.detalle);
      $('valor').value = m.valor === '' || m.valor == null ? '' : String(m.valor);
      elegirSegmento('seg-moneda', 'moneda', m.moneda || 'COP');
      ponerEnLista('cuenta', m.cuenta); ponerEnLista('estado', m.estado); ponerEnLista('apartamento', m.apartamento);
      ['tipo', 'detalle', 'cuenta', 'estado', 'apartamento'].forEach(x => marcarPD($(x)));
      $('notas').value = m.notas || '';
      if (m.porConfirmar) { $('aviso').textContent = 'Este movimiento todavía no está revisado. Revisa cada campo contra el soporte; al guardar queda marcado como revisado.'; $('aviso').hidden = false; }
      leerValor();
      pintarExistentes();
      pintarAdjuntos();
      $('boton-guardar').textContent = m.porConfirmar ? 'Guardar y marcar revisado' : 'Guardar cambios';
      mostrar('nuevo');
      if (m.soportes.length && pantallaAncha()) verSoporte(m.id, 0, m.soportes[0]);
    } catch (e) { alert(textoError(e)); }
    finally { ocupado(false); }
  }
  $('cancelar-edicion').addEventListener('click', () => { limpiarFormulario(); window.scrollTo(0, 0); });
  $('limpiar').addEventListener('click', () => {
    const hay = estado.archivos.length || aNumero($('valor').value) > 0 || $('notas').value.trim() || estado.movimiento !== PD ||
                CAMPOS_LISTA.some(id => $(id).value !== PD);
    if (hay && !confirm('¿Borrar todo lo que hay en Registro (campos y fotos sin guardar)? Lo que ya está guardado en la hoja no se toca.')) return;
    limpiarFormulario(); window.scrollTo(0, 0);
  });

  function pintarExistentes() {
    const m = estado.editando, se = $('soportes-existentes');
    if (!m) { se.hidden = true; return; }
    se.innerHTML = m.soportes.length ? '<b>Soportes guardados (' + m.soportes.length + ' de 2):</b>' : '<b>Sin soportes todavía.</b>';
    m.soportes.forEach((s, k) => {
      const d = document.createElement('div'); d.className = 'sop-fila';
      const v = document.createElement('button'); v.type = 'button'; v.className = 'enlace-azul'; v.innerHTML = icono('clip'); v.appendChild(document.createTextNode(s.nombre));
      v.addEventListener('click', () => verSoporte(m.id, k, s));
      const q = document.createElement('button'); q.type = 'button'; q.className = 'enlace'; q.textContent = 'Quitar';
      q.addEventListener('click', () => quitarSoporte(m, k, s));
      d.appendChild(v); d.appendChild(q); se.appendChild(d);
    });
    se.hidden = false;
  }
  async function quitarSoporte(m, k, s) {
    if (!confirm('¿Quitar el soporte "' + s.nombre + '"?\n\nEl archivo no se borra: queda en la carpeta Soportes › Quitados. ' +
                 'Si era el equivocado, después agrega el correcto aquí mismo.')) return;
    try {
      ocupado(true, 'Quitando el soporte…');
      const r = await api('quitarSoporte', { id: m.id, n: k });
      m.soportes = r.soportes; visor.cerrar(); pintarExistentes(); pintarAdjuntos();
    } catch (e) { alert(textoError(e)); }
    finally { ocupado(false); }
  }

  /* ---------------- por definir ---------------- */
  async function actualizarGlobo() {
    try { const r = await api('pendientes'); pintarGlobo(r.filas.length); return r.filas; } catch (e) { return null; }
  }
  function pintarGlobo(n) { $('cuenta-pendientes').textContent = n; $('cuenta-pendientes').hidden = !n; }
  function tarjetaMov(f, conFaltas) {
    const t = document.createElement('div'); t.className = 'tarjeta reciente tocable' + (conFaltas ? ' pendiente' : '');
    t.dataset.mov = codigoMov(f.movimiento);
    t.addEventListener('click', () => abrirEdicion(f.id));
    t.innerHTML = '<div class="linea1"><span>' + id3(f.id) + ' · ' + esc(f.detalle !== PD ? f.detalle : f.tipo) + '</span>' +
      '<span class="valor ' + esc(f.movimiento) + '">' + (f.moneda === 'USD' ? 'US' : '') + pesos(f.valor || 0) + '</span></div>' +
      '<div class="meta"><span>' + fechaCorta(f.fecha) + '</span><span>' + esc(f.tipo) + '</span><span>' + esc(f.cuenta) + '</span>' +
      (f.apartamento && f.apartamento !== 'General' && f.apartamento !== PD ? '<span>Apto ' + esc(f.apartamento) + '</span>' : '') +
      '<span>' + (f.soportes ? f.soportes + ' soporte' + (f.soportes === 1 ? '' : 's') : 'sin soporte') + '</span></div>' +
      (conFaltas && f.faltan && f.faltan.length ? '<div class="faltas">' + f.faltan.map(x => '<span class="falta">Falta ' + esc(x) + '</span>').join('') + '</div>' : '') +
      (f.porConfirmar ? '<span class="leido">Sin revisar</span>' : '') +
      '<span class="flecha">' + icono('flecha') + '</span>';
    return t;
  }
  async function cargarPendientes() {
    mostrarError('error-pendientes', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-pendientes', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-pendientes').hidden = false;
    try {
      const r = await api('pendientes');
      pintarGlobo(r.filas.length);
      const cont = $('lista-pendientes'); cont.innerHTML = '';
      r.filas.forEach(f => cont.appendChild(tarjetaMov(f, true)));
      $('sin-pendientes').hidden = r.filas.length > 0;
    } catch (e) { mostrarError('error-pendientes', textoError(e)); }
    finally { $('cargando-pendientes').hidden = true; }
  }

  /* ---------------- movimientos: buscar y filtrar ---------------- */
  let todos = null, cuantosVer = 40;
  function opciones(id, primera, valores, texto) {
    const s = $(id), antes = s.value; s.innerHTML = '';
    [['', primera]].concat(valores.map(v => [v, texto ? texto(v) : v])).forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); });
    if (valores.includes(antes)) s.value = antes;
  }
  const distintos = (fs, k) => [...new Set(fs.map(k).filter(Boolean))];
  async function cargarMovimientos() {
    mostrarError('error-recientes', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-recientes', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-recientes').hidden = false;
    try {
      todos = (await api('lista')).filas;
      opciones('f-mes', 'Todos los meses', distintos(todos, f => (f.fecha || '').slice(0, 7)).sort().reverse(), nombreMes);
      opciones('f-tipo', 'Todos los tipos', distintos(todos, f => f.tipo).sort());
      opciones('f-cuenta', 'Todas las cuentas', distintos(todos, f => f.cuenta).sort());
      cuantosVer = 40; pintarLista();
    } catch (e) { mostrarError('error-recientes', textoError(e)); }
    finally { $('cargando-recientes').hidden = true; }
  }
  function filtrados() {
    const tx = sinTildes($('f-texto').value.trim()), mes = $('f-mes').value, tipo = $('f-tipo').value,
          cta = $('f-cuenta').value, mov = $('f-mov').value;
    return (todos || []).filter(f => (!mes || (f.fecha || '').startsWith(mes)) && (!tipo || f.tipo === tipo) &&
      (!cta || f.cuenta === cta) && (mov ? f.movimiento === mov : f.movimiento !== 'Control') &&
      (!tx || sinTildes([id3(f.id), f.detalle, f.tipo, f.cuenta, f.apartamento, fechaCorta(f.fecha), f.valor, f.estado, f.notas].join(' ')).includes(tx)));
  }
  function pintarLista() {
    const fs = filtrados(), cont = $('lista-recientes'); cont.innerHTML = '';
    let ent = 0, sal = 0, usd = 0;
    fs.forEach(f => {
      if (f.movimiento === 'Control') return;
      if (f.moneda === 'USD') { usd++; }
      const v = Number(f.valorCop) || 0;
      if (f.movimiento === 'Entrada') ent += v; else if (f.movimiento === 'Salida') sal += v;
    });
    $('f-totales').innerHTML = '<b>' + fs.length + '</b> movimiento' + (fs.length === 1 ? '' : 's') +
      (ent ? ' · Entró <b class="ok">' + pesos(ent) + '</b>' : '') + (sal ? ' · Salió <b class="mal">' + pesos(sal) + '</b>' : '') +
      (usd ? ' · ' + usd + ' en dólares (sumados en pesos)' : '') +
      (estado.ultimaCarga ? '<br><span class="pequeno">Datos traídos a las ' + hora(estado.ultimaCarga) + '</span>' : '');
    fs.slice(0, cuantosVer).forEach(f => cont.appendChild(tarjetaMov(f, false)));
    $('mas-recientes').hidden = fs.length <= cuantosVer;
    $('sin-resultados').hidden = fs.length > 0;
  }
  ['f-texto', 'f-mes', 'f-tipo', 'f-cuenta', 'f-mov'].forEach(id => $(id).addEventListener(id === 'f-texto' ? 'input' : 'change', () => { cuantosVer = 40; pintarLista(); }));
  $('mas-recientes').addEventListener('click', () => { cuantosVer += 40; pintarLista(); });

  /* ---------------- resumen: por mes (por defecto el actual) y el año actual ---------------- */
  $('r-mes').addEventListener('change', () => cargarResumen($('r-mes').value));
  async function cargarResumen(mes) {
    mostrarError('error-resumen', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-resumen', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-resumen').hidden = false;
    try {
      const r = await api('resumen', mes ? { mes: mes } : {});
      estado.resumen = r;
      const sel = $('r-mes'); sel.innerHTML = '';
      r.anio.meses.slice().reverse().forEach(m => { const o = document.createElement('option'); o.value = m.clave; o.textContent = m.nombre; sel.appendChild(o); });
      if (![...sel.options].some(o => o.value === r.mes.clave)) { const o = document.createElement('option'); o.value = r.mes.clave; o.textContent = r.mes.nombre; sel.appendChild(o); }
      sel.value = r.mes.clave;
      const c = $('contenido-resumen'); c.innerHTML = '';
      const tarjeta = (html, clase) => { const d = document.createElement('div'); d.className = 'tarjeta resumen ' + (clase || ''); d.innerHTML = html; c.appendChild(d); return d; };
      const fila = (et, num, cl) => '<span class="et">' + esc(et) + '</span><span class="num ' + (cl || '') + '">' + esc(num) + '</span>';
      const p = n => n ? pesos(Math.round(n)) : '-';
      const m = r.mes;
      const cuentas = Object.keys(m.porCuenta).filter(k => m.porCuenta[k].entro || m.porCuenta[k].salio);
      const t = tarjeta('<h2>' + esc(m.nombre[0].toUpperCase() + m.nombre.slice(1)) + '</h2><div class="cifras">' +
        fila('Entró', p(m.entro), 'ok') + fila('Salió', p(m.salio), 'mal') + fila('Neto', (m.entro - m.salio < 0 ? '-' : '') + p(Math.abs(m.entro - m.salio))) +
        fila('Movimientos', String(m.cantidad)) + '</div>' +
        (cuentas.length ? '<div class="meses" style="margin-top:10px"><div class="mes-fila cab"><span>Cuenta</span><span class="num">Entró</span><span class="num">Salió</span><span class="num">Neto</span></div>' +
          cuentas.map(k => { const x = m.porCuenta[k]; return '<div class="mes-fila" data-cuenta="' + esc(k) + '"><span>' + esc(k) + '</span><span class="num ok">' + p(x.entro) + '</span><span class="num mal">' + p(x.salio) + '</span><span class="num">' + ((x.entro - x.salio) < 0 ? '-' : '') + p(Math.abs(x.entro - x.salio)) + '</span></div>'; }).join('') + '</div>' : '') +
        '<p class="pequeno">Toca una cuenta para ver sus movimientos.</p>');
      t.querySelectorAll('[data-cuenta]').forEach(d => d.addEventListener('click', () => verEnMovimientos(m.clave, d.dataset.cuenta)));

      r.bancos.forEach(b => {
        const esTotal = /total/i.test(b.banco);
        const dif = String(b.diferencia || '').trim();
        const d = tarjeta('<h2>' + esc(b.banco) + '</h2><div class="grande">' + esc(b.actual) + '</div><div class="pequeno">Saldo hoy, según lo registrado</div>' +
          '<div class="cifras">' + fila('Saldo inicial', b.inicial || '-') + fila('Entradas', b.entradas || '-', 'ok') + fila('Salidas', b.salidas || '-', 'mal') +
          (esTotal ? '' : fila('Último saldo reportado' + (b.fechaSaldoBanco ? ' (' + b.fechaSaldoBanco + ')' : ''), b.saldoBanco || '-') +
            fila('Diferencia con lo reportado', dif || '-', dif && !/^\$?\s*-?0([.,]0+)?$|^-$/.test(dif) ? 'mal' : 'ok')) + '</div>',
          'banco-' + (b.banco || '').split(' ')[0]);
        if (!esTotal) { const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'secundario'; bt.textContent = 'Anotar el saldo de hoy'; bt.addEventListener('click', () => anotarSaldo(b.banco)); d.appendChild(bt); }
      });

      const a = r.anio;
      const ta = tarjeta('<h2>Año ' + esc(a.anio) + '</h2><div class="cifras">' + fila('Entró', p(a.entro), 'ok') + fila('Salió', p(a.salio), 'mal') +
        fila('Neto', (a.entro - a.salio < 0 ? '-' : '') + p(Math.abs(a.entro - a.salio))) + '</div>' +
        '<div class="meses" style="margin-top:10px"><div class="mes-fila cab"><span>Mes</span><span class="num">Entró</span><span class="num">Salió</span><span class="num">Neto</span></div>' +
        a.meses.slice().reverse().map(x => '<div class="mes-fila' + (x.clave === m.clave ? ' elegido' : '') + '" data-mes="' + x.clave + '"><span>' + esc(x.nombre.split(' ')[0]) + '</span><span class="num ok">' + p(x.entro) + '</span><span class="num mal">' + p(x.salio) + '</span><span class="num">' + ((x.entro - x.salio) < 0 ? '-' : '') + p(Math.abs(x.entro - x.salio)) + '</span></div>').join('') +
        '</div><p class="pequeno">Toca un mes para verlo arriba.</p>');
      ta.querySelectorAll('[data-mes]').forEach(d => d.addEventListener('click', () => { cargarResumen(d.dataset.mes); }));

      const pd = tarjeta('<h2>Por definir</h2><div class="cifras">' + fila('Con algo por definir o sin revisar', String(r.pendientes)) + '</div>');
      if (r.pendientes) { const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'secundario'; bt.textContent = 'Ver cuáles'; bt.addEventListener('click', () => mostrar('pendientes')); pd.appendChild(bt); }
      tarjeta('<h2>Dólar</h2><div class="cifras">' + fila('Promedio del ' + r.dolar.fecha, '$' + r.dolar.promedio) + fila('Fuentes', r.dolar.fuentes) + '</div>');
    } catch (e) { mostrarError('error-resumen', textoError(e)); }
    finally { $('cargando-resumen').hidden = true; }
  }
  function verEnMovimientos(mes, cuenta) {
    mostrar('recientes');
    const aplicar = () => {
      ['f-texto', 'f-tipo', 'f-mov'].forEach(id => { $(id).value = ''; });
      if ([...$('f-mes').options].some(o => o.value === mes)) $('f-mes').value = mes;
      if ([...$('f-cuenta').options].some(o => o.value === cuenta)) $('f-cuenta').value = cuenta;
      pintarLista();
    };
    const esperar = setInterval(() => { if (todos && $('cargando-recientes').hidden) { clearInterval(esperar); aplicar(); } }, 200);
    setTimeout(() => clearInterval(esperar), 15000);
  }
  /** Registro listo para anotar el saldo que muestra la app del banco hoy. */
  function anotarSaldo(banco) {
    limpiarFormulario();
    $('resultado').hidden = true; $('form-nuevo').hidden = false;
    mostrar('nuevo');
    elegirSegmento('seg-movimiento', 'movimiento', 'Control');
    if (estado.listas && estado.listas.tipo.includes('Saldo extracto')) { $('tipo').value = 'Saldo extracto'; tocar('tipo'); llenarDetalles(); }
    if (estado.listas && estado.listas.estado.includes('Control')) { $('estado').value = 'Control'; tocar('estado'); }
    ponerEnLista('cuenta', banco);
    if ([...$('detalle').options].some(o => o.value === banco)) { $('detalle').value = banco; tocar('detalle'); }
    ['tipo', 'detalle', 'cuenta', 'estado'].forEach(x => marcarPD($(x)));
    $('aviso').textContent = 'Escribe el saldo que ves hoy en la app de ' + banco + '. Abajo te digo si cuadra con tus registros.';
    $('aviso').hidden = false;
    pintarAyudaValor(); $('valor').focus();
  }

  /* ---------------- visor de soportes (en el celular a pantalla completa; en el PC al lado del formulario) ---------------- */
  const pantallaAncha = () => window.matchMedia('(min-width: 1000px)').matches;
  const visor = {
    abrir(titulo, enlace) {
      $('visor-titulo').textContent = titulo || '';
      $('visor-abrir').hidden = !enlace; if (enlace) $('visor-abrir').href = enlace;
      $('visor-contenido').innerHTML = '<p class="centro">Cargando…</p>';
      $('visor').hidden = false; document.body.classList.add('con-visor');
    },
    cerrar() { $('visor').hidden = true; document.body.classList.remove('con-visor'); $('visor-contenido').innerHTML = ''; },
  };
  $('visor-cerrar').addEventListener('click', () => visor.cerrar());
  function deBase64(b64, tipo) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: tipo });
  }
  async function verBlob(blob, tipo, titulo, enlace) {
    visor.abrir(titulo, enlace);
    const c = $('visor-contenido');
    if (/^image\//.test(tipo)) {
      const img = new Image(); img.alt = titulo || 'Soporte'; img.src = URL.createObjectURL(blob);
      img.addEventListener('click', () => img.classList.toggle('zoom'));
      c.innerHTML = ''; c.appendChild(img); return;
    }
    if (/pdf$/.test(tipo)) {
      try { await pintarPdf(blob, c); }
      catch (e) { c.innerHTML = '<p class="centro">No pude mostrar este PDF aquí.' + (enlace ? ' Usa "Abrir en Drive".' : '') + '</p>'; }
      return;
    }
    c.innerHTML = '<p class="centro">Este tipo de archivo no se puede ver aquí.</p>';
  }
  let pdfjs = null;
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/';
  async function pintarPdf(blob, c) {
    if (!pdfjs) { pdfjs = await import(PDFJS + 'pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs'; }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    c.innerHTML = '';
    for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
      const pg = await doc.getPage(i);
      const vp = pg.getViewport({ scale: Math.min(2.5, 1400 / pg.getViewport({ scale: 1 }).width) });
      const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
      cv.addEventListener('click', () => cv.classList.toggle('zoom'));
      c.appendChild(cv);
      await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }
  }
  async function verSoporte(id, n, s) {
    visor.abrir(s.nombre, s.enlace);
    try {
      const r = await api('verSoporte', { id: id, n: n });
      await verBlob(deBase64(r.base64, r.tipo), r.tipo, r.nombre, r.enlace);
    } catch (e) { $('visor-contenido').innerHTML = '<p class="centro">' + esc(textoError(e)) + '</p>'; }
  }

  /* ---------------- PC: arrastrar y soltar, pegar con Ctrl+V ---------------- */
  const hayArchivos = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragover', e => {
    if (!hayArchivos(e)) return;
    e.preventDefault();   // sin esto el navegador abre el archivo y se sale de la app
    $('caja-adjunto').classList.toggle('soltar', !$('vista-nuevo').hidden && !$('form-nuevo').hidden);
  });
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('caja-adjunto').classList.remove('soltar'); });
  document.addEventListener('drop', e => {
    if (!hayArchivos(e)) return;
    e.preventDefault(); $('caja-adjunto').classList.remove('soltar');
    if ($('vista-nuevo').hidden || $('form-nuevo').hidden) mostrar('nuevo');
    agregarArchivos(e.dataTransfer.files);
  });
  document.addEventListener('paste', e => {
    if ($('vista-nuevo').hidden || $('form-nuevo').hidden) return;
    const fs = Array.from((e.clipboardData && e.clipboardData.files) || []);
    if (!fs.length) return;
    e.preventDefault();
    agregarArchivos(fs.map((f, i) => (f.name && !/^image\.\w+$/.test(f.name)) ? f :
      new File([f], 'pegado ' + hoy() + ' ' + (i + 1) + '.' + ((f.type || 'image/png').split('/')[1] || 'png'), { type: f.type })));
  });

  /* ---------------- cola sin internet y estado de conexión ---------------- */
  function idNuevo() { return (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2); }
  function abrirDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('cuentas-claras', 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('cola')) db.createObjectStore('cola', { keyPath: 'idCliente' });
        if (!db.objectStoreNames.contains('config')) db.createObjectStore('config');
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function enDB(store, modo, fn) {
    const db = await abrirDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, modo); const q = fn(tx.objectStore(store));
      tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error);
    });
  }
  const cola = {
    poner: x => enDB('cola', 'readwrite', s => s.put(x)),
    todos: () => enDB('cola', 'readonly', s => s.getAll()),
    quitar: k => enDB('cola', 'readwrite', s => s.delete(k)),
  };
  const config = {
    poner: (k, v) => enDB('config', 'readwrite', s => s.put(v, k)),
    leer: k => enDB('config', 'readonly', s => s.get(k)),
  };
  /** Le pide a Chrome que envíe la cola apenas haya internet, aunque la app esté cerrada (Background Sync). */
  function pedirEnvioEnSegundoPlano() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.ready.then(r => r.sync && r.sync.register('cola')).catch(() => {});
  }
  let enviando = false;
  async function enviarCola() {
    if (enviando || !navigator.onLine || !localStorage.getItem(LS.pin)) { pintarSync(); return; }
    enviando = true; pintarSync();
    let enviados = 0;
    try {
      for (const it of await cola.todos()) {
        try { await api('guardar', { datos: it.datos, archivos: it.archivos }); await cola.quitar(it.idCliente); enviados++; }
        catch (e) { if (e instanceof TypeError) break; it.error = textoError(e); await cola.poner(it); }
      }
      if (enviados) await config.poner('ultimoEnvio', new Date().toISOString());
    } catch (e) { /* se intenta otra vez después */ }
    finally { enviando = false; pintarSync(); if (enviados) actualizarGlobo(); }
  }
  async function pintarSync() {
    let items = [];
    try { items = await cola.todos(); } catch (e) { /* sin IndexedDB */ }
    const n = items.length, enLinea = navigator.onLine;
    const luz = $('luz');
    luz.className = 'luz ' + (!enLinea ? 'roja' : (n || enviando || enCurso ? 'amarilla' : 'verde'));
    $('estado-texto').textContent = !enLinea ? (n ? 'Sin internet · ' + n + ' por subir' : 'Sin internet')
      : (enviando ? 'Subiendo ' + n + '…' : (n ? n + ' por subir' : (enCurso ? 'Cargando…' : 'Al día')));
    let ultimo = null; try { ultimo = await config.leer('ultimoEnvio'); } catch (e) {}
    const err = items.find(x => x.error);
    $('detalle-sync').innerHTML =
      '<b>Conexión:</b> ' + (enLinea ? '<span class="punto si"></span>hay internet' : '<span class="punto no"></span>sin internet') + '<br>' +
      '<b>Por subir:</b> ' + (n ? n + ' movimiento(s) guardado(s) en este celular. Se envían solos al volver internet, aunque cierres la app.' : 'nada, todo está en la hoja') + '<br>' +
      (err ? '<b>Ojo:</b> el servidor no aceptó uno: ' + esc(err.error) + '<br>' : '') +
      '<b>Último envío desde la cola:</b> ' + (ultimo ? new Date(ultimo).toLocaleString('es-CO') : '—') + '<br>' +
      '<b>Datos traídos de la hoja:</b> ' + (estado.ultimaCarga ? 'hoy a las ' + hora(estado.ultimaCarga) : '—') +
      '';
    $('enviar-ya').hidden = !n;
  }
  $('estado-sync').addEventListener('click', () => mostrar('ajustes'));
  $('enviar-ya').addEventListener('click', enviarCola);
  window.addEventListener('online', () => { pintarSync(); enviarCola(); });
  window.addEventListener('offline', pintarSync);
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', ev => { if (ev.data && ev.data.tipo === 'cola-enviada') { pintarSync(); actualizarGlobo(); } });
  setInterval(enviarCola, 120000);

  /* ---------------- ajustes ---------------- */
  $('form-ajustes').addEventListener('submit', async e => {
    e.preventDefault();
    const pin = $('pin').value.trim();
    if (!/^\d{4,8}$/.test(pin)) { $('mensaje-ajustes').textContent = 'El PIN tiene de 4 a 8 números.'; return; }
    const anterior = localStorage.getItem(LS.pin);
    localStorage.setItem(LS.pin, pin);
    $('mensaje-ajustes').textContent = 'Probando…';
    try {
      await api('probar');
      config.poner('pin', pin).catch(() => {});   // para que el envío en segundo plano pueda usarlo
      $('mensaje-ajustes').textContent = 'Listo, el PIN funciona.';
      await cargarListas(); actualizarGlobo(); enviarCola();
      setTimeout(() => mostrar('nuevo'), 700);
    } catch (err) {
      if (anterior) localStorage.setItem(LS.pin, anterior); else localStorage.removeItem(LS.pin);
      $('mensaje-ajustes').textContent = textoError(err);
    }
  });
  let avisoInstalar = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); avisoInstalar = e; $('boton-instalar').hidden = false; });
  $('boton-instalar').addEventListener('click', async () => { if (avisoInstalar) { avisoInstalar.prompt(); avisoInstalar = null; $('boton-instalar').hidden = true; } });
  $('version').textContent = self.CC_VERSION;

  /* ---------------- lo que llega desde Compartir (WhatsApp): archivos y texto ---------------- */
  // Cada vez que se comparte, Android abre la app de nuevo. Por eso lo compartido NO se borra al leerlo: se acumula
  // (el service worker suma lo nuevo) hasta que se guarda el movimiento o se toca "Limpiar todo". Lo que se escribió
  // en Notas entre un compartido y otro se guarda aparte para no perderlo.
  const LS_NOTAS_COMP = 'cc-notas-compartido';
  async function borrarCompartido() {
    estado.hayCompartido = false; localStorage.removeItem(LS_NOTAS_COMP);
    try { if ('caches' in window) await caches.delete('cc-compartido'); } catch (e) { /* nada */ }
  }
  $('notas').addEventListener('input', () => {
    if (estado.hayCompartido) localStorage.setItem(LS_NOTAS_COMP, JSON.stringify({ notas: $('notas').value, texto: estado.textoCompartido }));
  });
  async function tomarCompartido() {
    if (!/[?&]compartido=1/.test(location.search) || !('caches' in window)) return;
    try {
      const c = await caches.open('cc-compartido');
      const llegaron = [];
      for (let i = 0; i < 6; i++) {
        const r = await c.match('compartido-' + i);
        if (!r) continue;
        const blob = await r.blob();
        const nombre = decodeURIComponent(r.headers.get('X-Nombre') || 'compartido');
        llegaron.push(new File([blob], nombre, { type: blob.type || r.headers.get('Content-Type') || '' }));
      }
      const rt = await c.match('compartido-texto');
      const texto = rt ? (await rt.text()).trim() : '';
      limpiarFormulario(true);
      mostrar('nuevo');
      const puestos = agregarArchivos(llegaron);
      estado.hayCompartido = !!(llegaron.length || texto);
      if (texto) {
        estado.textoCompartido = texto;
        let previo = null; try { previo = JSON.parse(localStorage.getItem(LS_NOTAS_COMP) || 'null'); } catch (e) { /* nada */ }
        // Si ya había notas escritas, se conservan y se les agrega solo el texto nuevo
        $('notas').value = previo && previo.texto && texto.startsWith(previo.texto)
          ? [previo.notas.trim(), texto.slice(previo.texto.length).trim()].filter(Boolean).join('\n\n') : texto;
      }
      if (estado.hayCompartido) {
        const partes = [];
        if (llegaron.length) partes.push(llegaron.length === 1 ? '1 archivo' : llegaron.length + ' archivos');
        if (texto) partes.push('texto (quedó en Notas)');
        $('aviso').textContent = 'Llegó desde Compartir: ' + partes.join(' y ') + '. Si compartes algo más, se suma aquí.' +
          (llegaron.length > puestos ? ' Ojo: solo caben 2 soportes, quedaron los primeros ' + puestos + '.' : '') +
          (llegaron.length ? ' Toca "Leer con IA" para llenar los campos, o llénalos tú.' : '');
        $('aviso').hidden = false;
      }
    } catch (e) { /* sin archivo */ }
    history.replaceState(null, '', location.pathname);
  }

  /* ---------------- arranque ---------------- */
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  $('fecha').value = hoy();
  elegirSegmento('seg-movimiento', 'movimiento', PD);
  pintarAdjuntos(); pintarSync();
  if (!localStorage.getItem(LS.pin)) mostrar('ajustes');
  else config.poner('pin', localStorage.getItem(LS.pin)).catch(() => {});
  cargarListas().then(() => { tomarCompartido(); if (localStorage.getItem(LS.pin)) { actualizarGlobo(); enviarCola(); } });
})();
