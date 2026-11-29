# Cuentas Claras

App web instalable (PWA) para registrar desde el celular la plata que entra y sale de una casa en arriendo, con la foto o el PDF del recibo.

- **Nuevo**: fecha, tipo, detalle (con los conceptos de siempre), valor en COP o USD, cuenta, casa, apartamento y el soporte. La foto se achica antes de subir.
- **Por definir**: movimientos a los que les falta la cuenta o el apartamento, para completarlos después.
- **Compartir**: una vez instalada en Android, aparece en el menú *Compartir* (por ejemplo, de WhatsApp) y abre "Nuevo" con el archivo ya adjunto.

Los datos **no** están en este repositorio. La app le habla a un Google Apps Script ligado a una hoja de cálculo privada (`config.js`). Ese script pide un PIN en cada pedido, y el PIN solo se guarda en el celular y en las propiedades del script.

Archivos: `index.html`, `estilos.css`, `app.js`, `config.js`, `sw.js` (service worker: caché y *share target*), `manifest.webmanifest`, `iconos/`.
