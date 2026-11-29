/* Cuentas Claras · app del celular
 * Habla con el Apps Script de la hoja (window.CC_SERVIDOR). Todo pedido lleva el PIN guardado en este celular.
 * Vistas: Registro (crear y editar) · Por definir · Movimientos (buscar y filtrar) · Resumen · Ajustes.
 * Sin internet, lo nuevo queda en una cola en el celular (IndexedDB) y se envía solo al volver la conexión.
 * Si la app se abre desde "Compartir" (WhatsApp), el service worker deja el archivo en caché y aquí se adjunta solo.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LS = { pin: 'cc_pin', listas: 'cc_listas' };
  const estado = { movimiento: 'Salida', moneda: 'COP', archivos: [], listas: null, editando: null, resumen: null, mesPedido: null };
  const MAX_SOPORTES = 3;

  /* ---------------- servidor ---------------- */
  async function api(accion, extra) {
    const pin = localStorage.getItem(LS.pin) || '';
    const r = await fetch(window.CC_SERVIDOR, {
      method: 'POST',
      body: JSON.stringify(Object.assign({ pin: pin, accion: accion }, extra || {})),   // text/plain: sin "preflight"
      redirect: 'follow',
    });
    if (!r.ok) throw new Error('El servidor respondió ' + r.status);
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Error desconocido');
    return j;
  }
  function textoError(e) {
    if (!navigator.onLine) return 'No hay internet. Revisa la conexión e intenta otra vez; lo que escribiste sigue aquí.';
    if (e instanceof TypeError) return 'No pude hablar con el servidor. Intenta otra vez en un momento.';
    return e.message || String(e);
  }
  function ocupado(si, texto) { $('ocupado').hidden = !si; if (texto) $('ocupado-texto').textContent = texto; }

  /* ---------------- vistas ---------------- */
  function mostrar(vista) {
    document.querySelectorAll('.pestanas button').forEach(b => b.classList.toggle('activa', b.dataset.vista === vista));
    document.querySelectorAll('.vista').forEach(s => { s.hidden = s.id !== 'vista-' + vista; });
    if (vista === 'pendientes') cargarPendientes();
    if (vista === 'recientes') cargarRecientes();
    if (vista === 'resumen') cargarResumen();
    if (vista !== 'nuevo') visor.cerrar();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.pestanas button').forEach(b => b.addEventListener('click', () => mostrar(b.dataset.vista)));

  /* ---------------- listas ---------------- */
  function llenar(sel, opciones, porDefecto) {
    const s = $(sel); const actual = s.value;
    s.innerHTML = '';
    opciones.forEach(o => { const op = document.createElement('option'); op.value = op.textContent = o; s.appendChild(op); });
    s.value = opciones.includes(actual) ? actual : (opciones.includes(porDefecto) ? porDefecto : opciones[0] || '');
  }
  function aplicarListas(L) {
    estado.listas = L;
    llenar('tipo', L.tipo, 'Servicios');
    llenar('cuenta', L.cuenta, 'Por definir');
    llenar('estado', L.estado, 'Pagado');
    llenar('casa', L.casa, L.casa[0]);
    llenar('apartamento', L.apartamento, 'Por definir');
    actualizarDetalles();
  }
  async function cargarListas() {
    const guardadas = localStorage.getItem(LS.listas);
    if (guardadas) { try { aplicarListas(JSON.parse(guardadas)); } catch (e) { /* se recargan abajo */ } }
    if (!localStorage.getItem(LS.pin)) return;
    try {
      const L = await api('listas');
      delete L.ok;
      localStorage.setItem(LS.listas, JSON.stringify(L));
      aplicarListas(L);
    } catch (e) { if (!guardadas) mostrarError('error-nuevo', 'No pude traer las listas: ' + textoError(e)); }
  }
  function actualizarDetalles() {
    if (!estado.listas) return;
    const tipo = $('tipo').value;
    const dl = $('lista-detalles'); dl.innerHTML = '';
    estado.listas.conceptos.filter(c => !tipo || c.tipo === tipo).forEach(c => {
      const o = document.createElement('option'); o.value = c.detalle; dl.appendChild(o);
    });
    mostrarSugerido();
  }
  function mostrarSugerido() {
    const caja = $('valor-sugerido'); caja.innerHTML = ''; caja.hidden = true;
    if (!estado.listas) return;
    const d = $('detalle').value.trim().toLowerCase();
    const c = estado.listas.conceptos.find(x => x.detalle.toLowerCase() === d && x.valor);
    if (!c) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = 'Valor de siempre: ' + pesos(c.valor) + ' · usar';
    b.addEventListener('click', () => { $('valor').value = String(c.valor); leerValor(); });
    caja.appendChild(b); caja.hidden = false;
  }
  $('tipo').addEventListener('change', actualizarDetalles);
  $('detalle').addEventListener('input', mostrarSugerido);

  /* ---------------- valores ---------------- */
  function aNumero(x) {
    let s = String(x || '').replace(/[^\d.,-]/g, '');
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    return Number(s);
  }
  function pesos(n) { return '$' + Number(n).toLocaleString('es-CO', { maximumFractionDigits: 2 }); }
  function leerValor() {
    const n = aNumero($('valor').value);
    $('valor-leido').textContent = n > 0 ? (estado.moneda === 'USD' ? 'US' : '') + pesos(n) : '';
    pintarAyudaValor();
  }
  $('valor').addEventListener('input', leerValor);

  function segmentos(id, clave, alCambiar) {
    $(id).querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      $(id).querySelectorAll('button').forEach(x => x.classList.toggle('activo', x === b));
      estado[clave] = b.dataset.valor;
      if (alCambiar) alCambiar(b.dataset.valor);
    }));
  }
  function elegirSegmento(id, clave, valor) {
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('activo', x.dataset.valor === valor));
    estado[clave] = valor;
  }
  segmentos('seg-movimiento', 'movimiento', v => {
    if (v === 'Control' && estado.listas && estado.listas.tipo.includes('Saldo extracto')) { $('tipo').value = 'Saldo extracto'; actualizarDetalles(); }
    if (v === 'Entrada' && $('tipo').value !== 'Ingreso' && estado.listas && estado.listas.tipo.includes('Ingreso')) { $('tipo').value = 'Ingreso'; actualizarDetalles(); }
    pintarAyudaValor();
  });
  segmentos('seg-moneda', 'moneda', leerValor);

  /* ---------------- archivo adjunto ---------------- */
  function pintarAdjuntos() {
    const n = estado.archivos.length;
    $('caja-adjunto').classList.toggle('con-archivo', n > 0);
    const cupo = cupoSoportes();
    $('texto-adjunto').textContent = cupo <= 0 ? 'Ya tiene 3 soportes' : (n === 0 ? (estado.editando ? 'Agregar soporte' : 'Foto o PDF del recibo') : (n < cupo ? 'Agregar otro soporte' : 'Ya completaste los 3 soportes'));
    const cont = $('lista-adjuntos'); cont.innerHTML = '';
    estado.archivos.forEach((f, i) => {
      const d = document.createElement('div'); d.className = 'adj';
      d.innerHTML = /^image\//.test(f.type) ? '<img alt="Soporte ' + (i + 1) + '">' : '<div class="pdf">📄</div>';
      if (/^image\//.test(f.type)) d.querySelector('img').src = URL.createObjectURL(f);
      d.firstChild.addEventListener('click', () => verBlob(f, f.type, f.name || 'Soporte ' + (i + 1)));
      const nom = document.createElement('div'); nom.textContent = (i + 1) + '. ' + (f.name || 'archivo'); d.appendChild(nom);
      const q = document.createElement('button'); q.type = 'button'; q.textContent = '×'; q.title = 'Quitar';
      q.addEventListener('click', () => { estado.archivos.splice(i, 1); pintarAdjuntos(); });
      d.appendChild(q); cont.appendChild(d);
    });
  }
  function cupoSoportes() { return MAX_SOPORTES - (estado.editando ? estado.editando.soportes.length : 0); }
  function agregarArchivos(lista) {
    const nuevos = [];
    for (const f of Array.from(lista || [])) {
      if (f.type && !/^image\/|pdf$/.test(f.type)) continue;   // solo fotos y PDF
      if (estado.archivos.length >= cupoSoportes()) break;
      estado.archivos.push(f); nuevos.push(f);
    }
    pintarAdjuntos();
    if (nuevos.length && pantallaAncha()) verBlob(nuevos[0], nuevos[0].type, nuevos[0].name || 'Soporte');   // en el PC: al lado del formulario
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

  /* ---------------- guardar ---------------- */
  function mostrarError(id, t) { const p = $(id); p.textContent = t; p.hidden = !t; }
  function hoy() {
    const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }
  function limpiarFormulario() {
    estado.editando = null;
    $('modo-edicion').hidden = true; $('soportes-existentes').hidden = true; $('boton-guardar').textContent = 'Guardar';
    $('repetir').hidden = true; $('aviso-repetir').hidden = true; visor.cerrar();
    $('form-nuevo').reset();
    $('fecha').value = hoy();
    elegirSegmento('seg-movimiento', 'movimiento', 'Salida');
    elegirSegmento('seg-moneda', 'moneda', 'COP');
    estado.archivos = []; pintarAdjuntos();
    if (estado.listas) aplicarListas(estado.listas);
    leerValor(); mostrarError('error-nuevo', '');
  }

  $('form-nuevo').addEventListener('submit', async e => {
    e.preventDefault();
    mostrarError('error-nuevo', '');
    if (!localStorage.getItem(LS.pin)) { mostrar('ajustes'); return; }
    const valor = aNumero($('valor').value);
    const faltan = [];
    if (!$('fecha').value) faltan.push('la fecha');
    if (!$('tipo').value) faltan.push('el tipo');
    if (!(valor > 0)) faltan.push('el valor');
    if (faltan.length) { mostrarError('error-nuevo', 'Falta ' + faltan.join(', ') + '.'); return; }

    const datos = {
      fecha: $('fecha').value, movimiento: estado.movimiento, tipo: $('tipo').value, detalle: $('detalle').value.trim(),
      valor: valor, moneda: estado.moneda, cuenta: $('cuenta').value, estado: $('estado').value,
      casa: $('casa').value, apartamento: $('apartamento').value, notas: $('notas').value.trim(),
    };
    $('boton-guardar').disabled = true;
    const editando = estado.editando;
    if (!editando) datos.idCliente = idNuevo();   // si se reenvía (cola sin internet), el servidor no lo duplica
    const archivos = [];
    try {
      for (const [i, f] of estado.archivos.entries()) {
        ocupado(true, 'Preparando el soporte ' + (i + 1) + '…');
        const p = await prepararArchivo(f);
        archivos.push({ nombre: p.nombre, tipo: p.tipo, base64: await aBase64(p.blob) });
      }
      ocupado(true, 'Guardando…');
      const r = editando ? await api('editar', { id: editando.id, datos: datos, archivos: archivos })
                         : await api('guardar', { datos: datos, archivos: archivos });
      estado.resumen = null;
      $('form-nuevo').hidden = true; $('resultado').hidden = false;
      $('resultado-texto').textContent = (editando ? 'Cambios guardados en el movimiento ' : 'Quedó como el movimiento ') +
        String(r.id).padStart(3, '0') + ': ' + (datos.detalle || datos.tipo) + ' · ' + (datos.moneda === 'USD' ? 'US' : '') + pesos(valor) + '.';
      $('resultado-soporte').textContent = r.soportes && r.soportes.length ? 'Soportes: ' + r.soportes.join(' · ') : 'Sin soporte adjunto.';
      actualizarGlobo();
    } catch (err) {
      if (!editando && (err instanceof TypeError || !navigator.onLine) && archivos.length === estado.archivos.length) {
        try {
          await cola.poner({ idCliente: datos.idCliente, datos: datos, archivos: archivos, cuando: Date.now() });
          pintarCola();
          $('form-nuevo').hidden = true; $('resultado').hidden = false;
          $('resultado-texto').textContent = 'Sin internet: quedó guardado en este celular (' + (datos.detalle || datos.tipo) + ' · ' +
            (datos.moneda === 'USD' ? 'US' : '') + pesos(valor) + '). Se envía solo apenas vuelva la conexión; arriba ves cuántos faltan por enviar.';
          $('resultado-soporte').textContent = archivos.length ? archivos.length + ' soporte(s) esperando con él.' : '';
          return;
        } catch (e2) { /* sin espacio en el celular: se muestra el error normal */ }
      }
      mostrarError('error-nuevo', textoError(err));
    } finally {
      ocupado(false); $('boton-guardar').disabled = false;
    }
  });
  $('otro').addEventListener('click', () => { $('resultado').hidden = true; $('form-nuevo').hidden = false; limpiarFormulario(); window.scrollTo(0, 0); });

  /* ---------------- por definir ---------------- */
  async function actualizarGlobo() {
    try { const r = await api('pendientes'); pintarGlobo(r.filas.length); return r.filas; } catch (e) { return null; }
  }
  function pintarGlobo(n) { $('cuenta-pendientes').textContent = n; $('cuenta-pendientes').hidden = !n; }

  async function cargarPendientes() {
    mostrarError('error-pendientes', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-pendientes', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-pendientes').hidden = false;
    try {
      const r = await api('pendientes');
      pintarGlobo(r.filas.length);
      pintarPendientes(r.filas);
    } catch (e) {
      mostrarError('error-pendientes', textoError(e));
    } finally { $('cargando-pendientes').hidden = true; }
  }
  function pintarPendientes(filas) {
    const cont = $('lista-pendientes'); cont.innerHTML = '';
    $('sin-pendientes').hidden = filas.length > 0;
    const L = estado.listas || { cuenta: ['Por definir'], apartamento: ['Por definir'] };
    filas.forEach(f => {
      const t = document.createElement('div'); t.className = 'tarjeta pendiente tocable';
      t.addEventListener('click', ev => { if (!ev.target.closest('select, button, a, label')) abrirEdicion(f.id); });
      const fecha = f.fecha ? f.fecha.split('-').reverse().join('/') : '';
      t.innerHTML =
        '<div class="linea1"><span>' + String(f.id).padStart(3, '0') + ' · ' + esc(f.detalle || f.tipo) + '</span>' +
        '<span class="valor ' + esc(f.movimiento) + '">' + (f.moneda === 'USD' ? 'US' : '') + pesos(f.valor) + '</span></div>' +
        '<div class="pequeno">' + fecha + ' · ' + esc(f.tipo) + ' · ' + esc(f.movimiento) +
        (f.soporte ? ' · <a href="' + esc(f.soporte) + '" target="_blank" rel="noopener">ver soporte</a>' : '') + '</div>' +
        (f.faltaCuenta ? '<span class="falta">Falta la cuenta</span>' : '') + (f.faltaApto ? '<span class="falta">Falta el apartamento</span>' : '') +
        (f.porConfirmar ? '<span class="leido">Leído automáticamente: revisa</span><div class="notas-leido">' + esc(f.notas) + '</div>' : '') +
        '<div class="ver">Toca aquí para ver y editar todo ›</div>';
      const acc = document.createElement('div'); acc.className = 'acciones';
      const sels = {};
      [['cuenta', 'Cuenta', f.cuenta], ['apartamento', 'Apartamento', f.apartamento]].forEach(([k, et, val]) => {
        const lab = document.createElement('label'); lab.textContent = et; lab.style.flex = '1';
        const s = document.createElement('select');
        (L[k] || []).forEach(o => { const op = document.createElement('option'); op.value = op.textContent = o; s.appendChild(op); });
        s.value = val; lab.appendChild(s); acc.appendChild(lab); sels[k] = s;
      });
      const b = document.createElement('button'); b.type = 'button'; b.className = 'principal'; b.textContent = f.porConfirmar ? 'Confirmar' : 'Guardar';
      b.addEventListener('click', async () => {
        const cambios = {};
        if (sels.cuenta.value !== f.cuenta) cambios.cuenta = sels.cuenta.value;
        if (sels.apartamento.value !== f.apartamento) cambios.apartamento = sels.apartamento.value;
        if (f.porConfirmar) cambios.confirmar = true;   // al guardar, la lectura automática queda confirmada
        if (!Object.keys(cambios).length) return;
        b.disabled = true; b.textContent = '…';
        try {
          await api('completar', { id: f.id, cambios: cambios });
          if (cambios.confirmar) f.porConfirmar = false;
          const sigue = (cambios.cuenta || f.cuenta) === 'Por definir' || (cambios.apartamento || f.apartamento) === 'Por definir';
          if (sigue) { f.cuenta = sels.cuenta.value; f.apartamento = sels.apartamento.value; b.textContent = '✔'; setTimeout(() => { b.textContent = 'Guardar'; b.disabled = false; }, 1200); }
          else { t.remove(); const n = cont.children.length; pintarGlobo(n); $('sin-pendientes').hidden = n > 0; }
        } catch (e) { b.disabled = false; b.textContent = 'Guardar'; alert(textoError(e)); }
      });
      acc.appendChild(b); t.appendChild(acc); cont.appendChild(t);
    });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

  /* ---------------- recientes: agregar soporte a un movimiento existente ---------------- */
  let paraSoporte = null, todos = null, cuantosVer = 40;
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function nombreMes(m) { const p = String(m).split('-'); return MESES[Number(p[1]) - 1] + ' ' + p[0]; }
  function fechaCorta(iso) { return iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''; }
  function sinTildes(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function opciones(id, primera, valores, texto) {
    const s = $(id), antes = s.value; s.innerHTML = '';
    [['', primera]].concat(valores.map(v => [v, texto ? texto(v) : v])).forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); });
    if (valores.includes(antes)) s.value = antes;
  }
  const distintos = (fs, k) => [...new Set(fs.map(k).filter(Boolean))];

  async function cargarRecientes() {
    mostrarError('error-recientes', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-recientes', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-recientes').hidden = false;
    try {
      todos = (await api('lista')).filas;
      opciones('f-mes', 'Todos los meses', distintos(todos, f => (f.fecha || '').slice(0, 7)).sort().reverse(), nombreMes);
      opciones('f-tipo', 'Todos los tipos', distintos(todos, f => f.tipo).sort());
      opciones('f-cuenta', 'Todas las cuentas', distintos(todos, f => f.cuenta).sort());
      if (estado.mesPedido) {   // viene de "Mes por mes" en Resumen
        ['f-texto', 'f-tipo', 'f-cuenta', 'f-mov'].forEach(id => { $(id).value = ''; });
        $('f-mes').value = estado.mesPedido; estado.mesPedido = null;
      }
      cuantosVer = 40; pintarLista();
    } catch (e) { mostrarError('error-recientes', textoError(e)); }
    finally { $('cargando-recientes').hidden = true; }
  }
  function filtrados() {
    const tx = sinTildes($('f-texto').value.trim()), mes = $('f-mes').value, tipo = $('f-tipo').value,
          cta = $('f-cuenta').value, mov = $('f-mov').value;
    return (todos || []).filter(f => (!mes || (f.fecha || '').startsWith(mes)) && (!tipo || f.tipo === tipo) &&
      (!cta || f.cuenta === cta) && (mov ? f.movimiento === mov : f.movimiento !== 'Control') &&
      (!tx || sinTildes([String(f.id).padStart(3, '0'), f.detalle, f.tipo, f.cuenta, f.apartamento, fechaCorta(f.fecha), f.valor, f.estado].join(' ')).includes(tx)));
  }
  function pintarLista() {
    const fs = filtrados(), cont = $('lista-recientes'); cont.innerHTML = '';
    let ent = 0, sal = 0, usd = 0;
    fs.forEach(f => {
      if (f.movimiento === 'Control') return;
      if (f.moneda === 'USD') { usd++; return; }
      if (f.movimiento === 'Entrada') ent += Number(f.valor) || 0; else sal += Number(f.valor) || 0;
    });
    $('f-totales').innerHTML = '<b>' + fs.length + '</b> movimiento' + (fs.length === 1 ? '' : 's') +
      (ent ? ' · Entró <b class="ok">' + pesos(ent) + '</b>' : '') + (sal ? ' · Salió <b class="mal">' + pesos(sal) + '</b>' : '') +
      (usd ? ' · ' + usd + ' en dólares (no sumados)' : '');
    fs.slice(0, cuantosVer).forEach(f => cont.appendChild(tarjetaMov(f)));
    $('mas-recientes').hidden = fs.length <= cuantosVer;
    $('sin-resultados').hidden = fs.length > 0;
  }
  ['f-texto', 'f-mes', 'f-tipo', 'f-cuenta', 'f-mov'].forEach(id => $(id).addEventListener(id === 'f-texto' ? 'input' : 'change', () => { cuantosVer = 40; pintarLista(); }));
  $('mas-recientes').addEventListener('click', () => { cuantosVer += 40; pintarLista(); });

  function tarjetaMov(f) {
    const t = document.createElement('div'); t.className = 'tarjeta reciente tocable';
    t.addEventListener('click', ev => { if (!ev.target.closest('button, a')) abrirEdicion(f.id); });
    t.innerHTML = '<div class="linea1"><span>' + String(f.id).padStart(3, '0') + ' · ' + esc(f.detalle || f.tipo) + '</span>' +
      '<span class="valor ' + esc(f.movimiento) + '">' + (f.moneda === 'USD' ? 'US' : '') + pesos(f.valor || 0) + '</span></div>' +
      '<div class="pequeno">' + fechaCorta(f.fecha) + ' · ' + esc(f.tipo) + ' · ' + esc(f.cuenta) +
      (f.apartamento && f.apartamento !== 'General' ? ' · Apto ' + esc(f.apartamento) : '') + '</div>' +
      (f.porConfirmar ? '<span class="leido">Leído automáticamente: revisa en Por definir</span>' : '');
    const acc = document.createElement('div'); acc.className = 'acciones';
    const n = document.createElement('span'); n.className = 'pequeno'; n.textContent = f.soportes + ' de 3 soportes';
    const botones = document.createElement('div'); botones.className = 'botones';
    if (f.movimiento !== 'Control') {
      const rp = document.createElement('button'); rp.type = 'button'; rp.className = 'secundario'; rp.textContent = '↻ Repetir';
      rp.addEventListener('click', () => repetir(f)); botones.appendChild(rp);
    }
    const b = document.createElement('button'); b.type = 'button'; b.className = 'secundario'; b.textContent = '+ Soporte';
    b.disabled = f.soportes >= 3;
    b.addEventListener('click', () => { paraSoporte = { f: f, n: n, b: b }; $('archivo-extra').click(); });
    botones.appendChild(b); acc.appendChild(n); acc.appendChild(botones); t.appendChild(acc);
    return t;
  }
  $('archivo-extra').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file || !paraSoporte) return;
    const { f, n, b } = paraSoporte;
    try {
      ocupado(true, 'Subiendo el soporte…');
      const p = await prepararArchivo(file);
      const r = await api('agregarSoporte', { id: f.id, archivo: { nombre: p.nombre, tipo: p.tipo, base64: await aBase64(p.blob) } });
      f.soportes = r.soportes.length; n.textContent = f.soportes + ' de 3 soportes ✔'; b.disabled = f.soportes >= 3;
    } catch (err) { alert(textoError(err)); }
    finally { ocupado(false); }
  });

  /* ---------------- editar un movimiento completo ---------------- */
  function ponerEnLista(sel, valor) {
    const s = $(sel); const v = valor == null ? '' : String(valor);
    if (v && ![...s.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = o.textContent = v; s.appendChild(o); }
    s.value = v;
  }
  async function abrirEdicion(id) {
    try {
      ocupado(true, 'Abriendo el movimiento…');
      const r = await api('obtener', { id: id });
      const m = r.mov;
      limpiarFormulario();
      estado.editando = m;
      $('resultado').hidden = true; $('form-nuevo').hidden = false;
      $('edicion-id').textContent = String(m.id).padStart(3, '0');
      $('modo-edicion').hidden = false;
      $('fecha').value = m.fecha;
      elegirSegmento('seg-movimiento', 'movimiento', m.movimiento || 'Salida');
      ponerEnLista('tipo', m.tipo); actualizarDetalles();
      $('detalle').value = m.detalle || ''; mostrarSugerido();
      $('valor').value = m.valor === '' || m.valor == null ? '' : String(m.valor);
      elegirSegmento('seg-moneda', 'moneda', m.moneda || 'COP'); leerValor();
      ponerEnLista('cuenta', m.cuenta); ponerEnLista('estado', m.estado || 'Pagado');
      ponerEnLista('casa', m.casa); ponerEnLista('apartamento', m.apartamento);
      $('notas').value = m.notas || '';
      pintarExistentes();
      pintarAdjuntos();
      $('repetir').hidden = m.movimiento === 'Control';
      $('boton-guardar').textContent = m.porConfirmar ? 'Confirmar y guardar' : 'Guardar cambios';
      mostrar('nuevo');
      if (m.soportes.length && pantallaAncha()) verSoporte(m.id, 0, m.soportes[0]);
    } catch (e) { alert(textoError(e)); }
    finally { ocupado(false); }
  }
  $('cancelar-edicion').addEventListener('click', () => { limpiarFormulario(); window.scrollTo(0, 0); });

  /* ---------------- resumen (hojas Bancos y Tasas) ---------------- */
  async function cargarResumen() {
    mostrarError('error-resumen', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-resumen', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-resumen').hidden = false;
    try {
      const [r, l] = await Promise.all([api('resumen'), api('lista')]);
      estado.resumen = r; todos = l.filas;
      const c = $('contenido-resumen'); c.innerHTML = '';
      const tarjeta = (html, clase) => { const d = document.createElement('div'); d.className = 'tarjeta resumen ' + (clase || ''); d.innerHTML = html; c.appendChild(d); return d; };
      const fila = (et, num, cl) => '<span class="et">' + esc(et) + '</span><span class="num ' + (cl || '') + '">' + esc(num || '-') + '</span>';
      const boton = (texto, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'secundario'; b.textContent = texto; b.addEventListener('click', fn); return b; };

      // Pagos que se repiten cada mes y todavía no están este mes
      const faltan = pagosQueFaltan(todos);
      const tf = tarjeta('<h2>Pagos de cada mes · ' + nombreMes(hoy().slice(0, 7)) + '</h2>' + (faltan.length
        ? '<p class="pequeno">Se pagaron en los meses pasados y todavía no están registrados este mes. "Registrar" lo copia con la fecha de hoy.</p>'
        : '<p class="pequeno">✔ Ya están registrados todos los pagos que se repiten cada mes.</p>'));
      faltan.forEach(f => {
        const d = document.createElement('div'); d.className = 'fijo';
        d.innerHTML = '<span>' + esc(f.detalle || f.tipo) + (f.apartamento && !/General|Por definir/.test(f.apartamento) ? ' · Apto ' + esc(f.apartamento) : '') +
          '<br><span class="pequeno">la última vez: ' + pesos(f.valor || 0) + ' el ' + fechaCorta(f.fecha) + '</span></span>';
        d.appendChild(boton('Registrar', () => repetir(f))); tf.appendChild(d);
      });

      r.bancos.forEach(b => {
        const esTotal = /total/i.test(b.banco);
        const dif = String(b.diferencia || '').trim();
        const d = tarjeta('<h2>' + esc(b.banco) + '</h2><div class="grande">' + esc(b.actual) + '</div><div class="pequeno">saldo según tus registros</div>' +
          '<div class="cifras">' + fila('Saldo inicial', b.inicial) + fila('Entradas', b.entradas, 'ok') + fila('Salidas', b.salidas, 'mal') +
          (esTotal ? '' : fila('Último saldo del banco' + (b.fechaSaldoBanco ? ' (' + b.fechaSaldoBanco + ')' : ''), b.saldoBanco) +
            fila('Diferencia con el banco', dif || '-', dif && !/^\$?\s*-?0([.,]0+)?$|^-$/.test(dif) ? 'mal' : 'ok')) + '</div>',
          'banco-' + (b.banco || '').split(' ')[0]);
        if (!esTotal) d.appendChild(boton('Anotar el saldo de hoy', () => anotarSaldo(b.banco)));
      });
      if (r.mes) tarjeta('<h2>Este mes · ' + esc(r.mes.nombre) + '</h2><div class="cifras">' + fila('Entró', r.mes.total[0], 'ok') +
        fila('Salió', r.mes.total[1], 'mal') + fila('Neto', r.mes.total[2]) + '</div>');
      if (r.meses && r.meses.length) {
        const tm = tarjeta('<h2>Mes por mes</h2><p class="pequeno">Toca un mes para ver sus movimientos.</p><div class="meses">' +
          '<div class="mes-fila cab"><span></span><span class="num">Entró</span><span class="num">Salió</span><span class="num">Neto</span></div></div>');
        const cont = tm.querySelector('.meses');
        r.meses.forEach(m => {
          const d = document.createElement('div'); d.className = 'mes-fila';
          d.innerHTML = '<span>' + esc(m.nombre) + ' ›</span><span class="num ok">' + esc(m.total[0]) + '</span><span class="num mal">' +
            esc(m.total[1]) + '</span><span class="num">' + esc(m.total[2]) + '</span>';
          d.addEventListener('click', () => { estado.mesPedido = m.clave; mostrar('recientes'); });
          cont.appendChild(d);
        });
      }
      tarjeta('<h2>Por definir</h2><div class="cifras">' + fila('Movimientos sin cuenta', r.porDefinir.cantidad) +
        fila('Plata que entró sin cuenta', r.porDefinir.entradas, 'ok') + fila('Plata que salió sin cuenta', r.porDefinir.salidas, 'mal') +
        fila('Pendientes de revisar', String(r.pendientes)) + '</div>');
      tarjeta('<h2>Dólar</h2><div class="cifras">' + fila('Promedio del ' + r.dolar.fecha, '$' + r.dolar.promedio) +
        fila('Fuentes', r.dolar.fuentes) + '</div>');
    } catch (e) { mostrarError('error-resumen', textoError(e)); }
    finally { $('cargando-resumen').hidden = true; }
  }

  /** Salidas que aparecen en al menos 2 de los 3 meses anteriores (mismo tipo, detalle y apartamento) y no están este mes. */
  function pagosQueFaltan(filas) {
    const mesAct = hoy().slice(0, 7);
    const atras = n => { const d = new Date(Number(mesAct.slice(0, 4)), Number(mesAct.slice(5, 7)) - 1 - n, 1);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
    const previos = [atras(1), atras(2), atras(3)];
    const clave = f => [f.tipo, sinTildes(f.detalle).trim(), f.apartamento].join('|');
    const vistos = new Map(), esteMes = new Set();
    filas.forEach(f => {
      if (f.movimiento !== 'Salida' || !f.fecha) return;
      const m = f.fecha.slice(0, 7), k = clave(f);
      if (m === mesAct) { esteMes.add(k); return; }
      if (!previos.includes(m)) return;
      const e = vistos.get(k) || { meses: new Set(), ultimo: null };
      e.meses.add(m); if (!e.ultimo || f.fecha > e.ultimo.fecha) e.ultimo = f;
      vistos.set(k, e);
    });
    return [...vistos.entries()].filter(([k, e]) => e.meses.size >= 2 && !esteMes.has(k)).map(([, e]) => e.ultimo)
      .sort((x, y) => String(x.detalle || x.tipo).localeCompare(String(y.detalle || y.tipo)));
  }

  /* ---------------- repetir, saldo rápido, ayudas del valor ---------------- */
  /** Llena Registro con una copia de un movimiento (sin soportes, fecha de hoy) para guardarlo como nuevo. */
  function repetir(m) {
    limpiarFormulario();
    $('resultado').hidden = true; $('form-nuevo').hidden = false;
    mostrar('nuevo');
    elegirSegmento('seg-movimiento', 'movimiento', m.movimiento || 'Salida');
    ponerEnLista('tipo', m.tipo); actualizarDetalles();
    $('detalle').value = m.detalle || '';
    $('valor').value = m.valor === '' || m.valor == null ? '' : String(m.valor);
    elegirSegmento('seg-moneda', 'moneda', m.moneda || 'COP');
    ponerEnLista('cuenta', m.cuenta || 'Por definir'); ponerEnLista('estado', 'Pagado');
    if (m.casa) ponerEnLista('casa', m.casa);
    ponerEnLista('apartamento', m.apartamento || 'Por definir');
    mostrarSugerido(); leerValor();
    $('aviso-repetir').textContent = '↻ Copia del movimiento ' + String(m.id).padStart(3, '0') + ' (' + fechaCorta(m.fecha) +
      '). Revisa la fecha y el valor, adjunta el recibo nuevo y guarda: queda como un movimiento nuevo.';
    $('aviso-repetir').hidden = false;
  }
  /** Registro listo para anotar el saldo que muestra la app del banco hoy. */
  function anotarSaldo(banco) {
    limpiarFormulario();
    $('resultado').hidden = true; $('form-nuevo').hidden = false;
    mostrar('nuevo');
    elegirSegmento('seg-movimiento', 'movimiento', 'Control');
    if (estado.listas && estado.listas.tipo.includes('Saldo extracto')) { $('tipo').value = 'Saldo extracto'; actualizarDetalles(); }
    ponerEnLista('cuenta', banco); $('detalle').value = banco;
    $('aviso-repetir').textContent = 'Escribe el saldo que ves hoy en la app de ' + banco + '. Abajo te digo si cuadra con tus registros.';
    $('aviso-repetir').hidden = false;
    pintarAyudaValor(); $('valor').focus();
  }
  $('repetir').addEventListener('click', () => { if (estado.editando) repetir(estado.editando); });
  $('cuenta').addEventListener('change', pintarAyudaValor);

  /** Debajo del valor: en USD, cuánto es en pesos; en "Saldo del banco", si cuadra con lo registrado. */
  function pintarAyudaValor() {
    const p = $('valor-extra'); let t = '';
    const n = aNumero($('valor').value), L = estado.listas;
    if (estado.moneda === 'USD' && L && L.dolar && L.dolar.promedio) {
      t = (n > 0 ? '≈ ' + pesos(Math.round(n * L.dolar.promedio)) + ' en pesos, con el ' : 'En pesos se calcula con el ') +
          'dólar del ' + fechaCorta(L.dolar.fecha) + ' (' + pesos(L.dolar.promedio) + ').';
    } else if (estado.movimiento === 'Control') {
      if (!estado.resumen) { if (localStorage.getItem(LS.pin)) api('resumen').then(r => { estado.resumen = r; pintarAyudaValor(); }).catch(() => {}); }
      else {
        const b = estado.resumen.bancos.find(x => x.banco === $('cuenta').value);
        if (b) {
          const reg = aNumero(b.actual) || 0;
          t = 'Según tus registros, ' + b.banco + ' debería tener ' + pesos(reg) + '.';
          if (n > 0) t += Math.round(n - reg) === 0 ? ' ✔ Cuadra.' : ' Diferencia: ' + pesos(n - reg) + ' (revisa si falta registrar algo).';
        }
      }
    }
    p.textContent = t; p.hidden = !t;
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
  function pintarExistentes() {
    const m = estado.editando, se = $('soportes-existentes');
    if (!m) { se.hidden = true; return; }
    se.innerHTML = m.soportes.length ? '<b>Soportes guardados (' + m.soportes.length + ' de 3):</b>' : '<b>Sin soportes todavía.</b>';
    m.soportes.forEach((s, k) => {
      const d = document.createElement('div'); d.className = 'sop-fila';
      const v = document.createElement('button'); v.type = 'button'; v.className = 'enlace-azul'; v.textContent = '📎 ' + s.nombre;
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

  /* ---------------- cola sin internet ---------------- */
  function idNuevo() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2); }
  function abrirDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('cuentas-claras', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('cola', { keyPath: 'idCliente' });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function enCola(modo, fn) {
    const db = await abrirDB();
    return new Promise((res, rej) => {
      const tx = db.transaction('cola', modo); let q = fn(tx.objectStore('cola'));
      tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error);
    });
  }
  const cola = {
    poner: x => enCola('readwrite', s => s.put(x)),
    todos: () => enCola('readonly', s => s.getAll()),
    quitar: k => enCola('readwrite', s => s.delete(k)),
  };
  async function pintarCola() {
    try {
      const items = await cola.todos(), n = items.length;
      $('cola').hidden = !n; $('cola').textContent = n + ' por enviar';
      const err = items.find(x => x.error);
      $('cola').title = err ? 'El servidor no lo aceptó: ' + err.error : 'Se envían solos cuando hay internet';
    } catch (e) { /* sin IndexedDB */ }
  }
  let enviando = false;
  async function enviarCola() {
    if (enviando || !navigator.onLine || !localStorage.getItem(LS.pin)) { pintarCola(); return; }
    enviando = true;
    try {
      for (const it of await cola.todos()) {
        try { await api('guardar', { datos: it.datos, archivos: it.archivos }); await cola.quitar(it.idCliente); }
        catch (e) { if (e instanceof TypeError) break; it.error = textoError(e); await cola.poner(it); }
      }
    } catch (e) { /* se intenta otra vez después */ }
    finally { enviando = false; pintarCola(); actualizarGlobo(); }
  }
  window.addEventListener('online', enviarCola);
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
      $('mensaje-ajustes').textContent = '✔ Listo, el PIN funciona.';
      await cargarListas(); actualizarGlobo();
      setTimeout(() => mostrar('nuevo'), 700);
    } catch (err) {
      if (anterior) localStorage.setItem(LS.pin, anterior); else localStorage.removeItem(LS.pin);
      $('mensaje-ajustes').textContent = textoError(err);
    }
  });
  let avisoInstalar = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); avisoInstalar = e; $('boton-instalar').hidden = false; });
  $('boton-instalar').addEventListener('click', async () => { if (avisoInstalar) { avisoInstalar.prompt(); avisoInstalar = null; $('boton-instalar').hidden = true; } });
  $('version').textContent = window.CC_VERSION;

  /* ---------------- internet ---------------- */
  function red() { $('estado-red').hidden = navigator.onLine; }
  window.addEventListener('online', red); window.addEventListener('offline', red); red();

  /* ---------------- archivo compartido (WhatsApp → Compartir → Cuentas Claras) ---------------- */
  async function tomarCompartido() {
    if (!/[?&]compartido=1/.test(location.search) || !('caches' in window)) return;
    try {
      const c = await caches.open('cc-compartido');
      const llegaron = [];
      for (let i = 0; i < MAX_SOPORTES; i++) {
        const r = await c.match('compartido-' + i);
        if (!r) continue;
        const blob = await r.blob();
        const nombre = decodeURIComponent(r.headers.get('X-Nombre') || 'compartido');
        llegaron.push(new File([blob], nombre, { type: blob.type || r.headers.get('Content-Type') || '' }));
        await c.delete('compartido-' + i);
      }
      agregarArchivos(llegaron);
    } catch (e) { /* sin archivo */ }
    history.replaceState(null, '', location.pathname);
  }

  /* ---------------- arranque ---------------- */
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  $('fecha').value = hoy();
  if (!localStorage.getItem(LS.pin)) mostrar('ajustes');
  cargarListas().then(() => { tomarCompartido(); if (localStorage.getItem(LS.pin)) { actualizarGlobo(); enviarCola(); } });
})();
