/* Cuentas Claras · app del celular
 * Habla con el Apps Script de la hoja (window.CC_SERVIDOR). Todo pedido lleva el PIN guardado en este celular.
 * Vistas: Nuevo movimiento · Por definir · Ajustes.
 * Si la app se abre desde "Compartir" (WhatsApp), el service worker deja el archivo en caché y aquí se adjunta solo.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LS = { pin: 'cc_pin', listas: 'cc_listas' };
  const estado = { movimiento: 'Salida', moneda: 'COP', archivos: [], listas: null, editando: null };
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
      const nom = document.createElement('div'); nom.textContent = (i + 1) + '. ' + (f.name || 'archivo'); d.appendChild(nom);
      const q = document.createElement('button'); q.type = 'button'; q.textContent = '×'; q.title = 'Quitar';
      q.addEventListener('click', () => { estado.archivos.splice(i, 1); pintarAdjuntos(); });
      d.appendChild(q); cont.appendChild(d);
    });
  }
  function cupoSoportes() { return MAX_SOPORTES - (estado.editando ? estado.editando.soportes.length : 0); }
  function agregarArchivos(lista) {
    for (const f of Array.from(lista || [])) {
      if (estado.archivos.length >= cupoSoportes()) break;
      estado.archivos.push(f);
    }
    pintarAdjuntos();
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
    try {
      const archivos = [];
      for (const [i, f] of estado.archivos.entries()) {
        ocupado(true, 'Preparando el soporte ' + (i + 1) + '…');
        const p = await prepararArchivo(f);
        archivos.push({ nombre: p.nombre, tipo: p.tipo, base64: await aBase64(p.blob) });
      }
      ocupado(true, 'Guardando…');
      const editando = estado.editando;
      const r = editando ? await api('editar', { id: editando.id, datos: datos, archivos: archivos })
                         : await api('guardar', { datos: datos, archivos: archivos });
      $('form-nuevo').hidden = true; $('resultado').hidden = false;
      $('resultado-texto').textContent = (editando ? 'Cambios guardados en el movimiento ' : 'Quedó como el movimiento ') +
        String(r.id).padStart(3, '0') + ': ' + (datos.detalle || datos.tipo) + ' · ' + (datos.moneda === 'USD' ? 'US' : '') + pesos(valor) + '.';
      $('resultado-soporte').textContent = r.soportes && r.soportes.length ? 'Soportes: ' + r.soportes.join(' · ') : 'Sin soporte adjunto.';
      actualizarGlobo();
    } catch (err) {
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
  let paraSoporte = null;
  async function cargarRecientes() {
    mostrarError('error-recientes', '');
    if (!localStorage.getItem(LS.pin)) { mostrarError('error-recientes', 'Primero escribe el PIN en Ajustes.'); return; }
    $('cargando-recientes').hidden = false;
    try {
      const r = await api('recientes', { cuantos: 30 });
      const cont = $('lista-recientes'); cont.innerHTML = '';
      r.filas.forEach(f => {
        const t = document.createElement('div'); t.className = 'tarjeta reciente tocable';
        t.addEventListener('click', ev => { if (!ev.target.closest('button, a')) abrirEdicion(f.id); });
        const fecha = f.fecha ? f.fecha.split('-').reverse().join('/') : '';
        t.innerHTML = '<div class="linea1"><span>' + String(f.id).padStart(3, '0') + ' · ' + esc(f.detalle || f.tipo) + '</span>' +
          '<span class="valor ' + esc(f.movimiento) + '">' + (f.moneda === 'USD' ? 'US' : '') + pesos(f.valor || 0) + '</span></div>' +
          '<div class="pequeno">' + fecha + ' · ' + esc(f.tipo) + ' · ' + esc(f.cuenta) + '</div>' +
          (f.porConfirmar ? '<span class="leido">Leído automáticamente: revisa en Por definir</span>' : '');
        const acc = document.createElement('div'); acc.className = 'acciones';
        const n = document.createElement('span'); n.className = 'pequeno'; n.textContent = f.soportes + ' de 3 soportes';
        const b = document.createElement('button'); b.type = 'button'; b.className = 'secundario'; b.textContent = '+ Soporte';
        b.disabled = f.soportes >= 3;
        b.addEventListener('click', () => { paraSoporte = { f: f, n: n, b: b }; $('archivo-extra').click(); });
        acc.appendChild(n); acc.appendChild(b); t.appendChild(acc); cont.appendChild(t);
      });
    } catch (e) { mostrarError('error-recientes', textoError(e)); }
    finally { $('cargando-recientes').hidden = true; }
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
      const se = $('soportes-existentes');
      se.innerHTML = m.soportes.length ? '<b>Soportes guardados (' + m.soportes.length + ' de 3):</b>' : '<b>Sin soportes todavía.</b>';
      m.soportes.forEach(s => { const a = document.createElement('a'); a.href = s.enlace; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '📎 ' + s.nombre; se.appendChild(a); });
      se.hidden = false;
      pintarAdjuntos();
      $('boton-guardar').textContent = m.porConfirmar ? 'Confirmar y guardar' : 'Guardar cambios';
      mostrar('nuevo');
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
      const r = await api('resumen');
      const c = $('contenido-resumen'); c.innerHTML = '';
      const tarjeta = (html, clase) => { const d = document.createElement('div'); d.className = 'tarjeta resumen ' + (clase || ''); d.innerHTML = html; c.appendChild(d); };
      const fila = (et, num, cl) => '<span class="et">' + esc(et) + '</span><span class="num ' + (cl || '') + '">' + esc(num || '-') + '</span>';
      r.bancos.forEach(b => {
        const esTotal = /total/i.test(b.banco);
        const dif = String(b.diferencia || '').trim();
        tarjeta('<h2>' + esc(b.banco) + '</h2><div class="grande">' + esc(b.actual) + '</div><div class="pequeno">saldo según tus registros</div>' +
          '<div class="cifras">' + fila('Saldo inicial', b.inicial) + fila('Entradas', b.entradas, 'ok') + fila('Salidas', b.salidas, 'mal') +
          (esTotal ? '' : fila('Último saldo del banco' + (b.fechaSaldoBanco ? ' (' + b.fechaSaldoBanco + ')' : ''), b.saldoBanco) +
            fila('Diferencia con el banco', dif || '-', dif && !/^\$?\s*-?0([.,]0+)?$|^-$/.test(dif) ? 'mal' : 'ok')) + '</div>',
          'banco-' + (b.banco || '').split(' ')[0]);
      });
      if (r.mes) tarjeta('<h2>Este mes · ' + esc(r.mes.nombre) + '</h2><div class="cifras">' + fila('Entró', r.mes.total[0], 'ok') +
        fila('Salió', r.mes.total[1], 'mal') + fila('Neto', r.mes.total[2]) + '</div>');
      tarjeta('<h2>Por definir</h2><div class="cifras">' + fila('Movimientos sin cuenta', r.porDefinir.cantidad) +
        fila('Plata que entró sin cuenta', r.porDefinir.entradas, 'ok') + fila('Plata que salió sin cuenta', r.porDefinir.salidas, 'mal') +
        fila('Pendientes de revisar', String(r.pendientes)) + '</div>');
      tarjeta('<h2>Dólar</h2><div class="cifras">' + fila('Promedio del ' + r.dolar.fecha, '$' + r.dolar.promedio) +
        fila('Fuentes', r.dolar.fuentes) + '</div>');
    } catch (e) { mostrarError('error-resumen', textoError(e)); }
    finally { $('cargando-resumen').hidden = true; }
  }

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
  cargarListas().then(() => { tomarCompartido(); if (localStorage.getItem(LS.pin)) actualizarGlobo(); });
})();
