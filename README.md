# Bodegas Carniceros

App web instalable (PWA) para gestionar las bodegas de congeladores de Carniceros en **Natabuela** e **Ibarra**.

- Congeladores independientes con inventario por corte (chuletero, brazos/piernas, nucas, costillas y los que se agreguen).
- Insumos por bodega con aviso cuando quedan 2 o menos.
- Pedidos y recordatorios con aviso 2 días antes.
- **Pesos del día** (solo administradores, botón de balanza arriba junto al chat): ventas del grupo de WhatsApp por cliente, editables, con lista de precios, historial por día e informe en PDF. Colecciones `ventas/AAAA-MM-DD` y `ventasPrecios/lista`.
- Roles: **Bodeguero** (usuario y contraseña, puede editar) e **Invitado** (solo ver).
- Datos en tiempo real con Firebase Firestore; funciona sin conexión con la última copia.

## Cómo está hecha

Página estática (sin compilación) publicada con GitHub Pages.

| Archivo | Para qué |
|---|---|
| `index.html` | Toda la app (diseño y lógica) |
| `config.js` | Configuración pública del proyecto de Firebase |
| `sw.js` | Service worker: instala la app y la actualiza sola. **Sube `VERSION` en cada cambio.** |
| `manifest.webmanifest`, `icons/` | Ícono y nombre al instalar en el teléfono |
| `firestore.rules` | Reglas de seguridad (se publican pegándolas en la consola de Firebase) |
| `.github/vigilante/` | Avisos push y respaldo diario cifrado (`respaldo.mjs`, se abre con `abrir-respaldo.mjs` y la llave privada que NO está aquí) |
| `vendor/` | SDK de Firebase 10.12.2 (compat) |

Los usuarios son cuentas de Firebase Authentication con correo `nombre@carniceros.app`.

## Seguridad

- Este repositorio es público: **nunca** subir contraseñas, cédulas, llaves privadas ni la cuenta de servicio de Firebase.
- La `apiKey` de `config.js` es pública por diseño; lo que protege los datos son las reglas de `firestore.rules`.
- Los registros de GitHub Actions también son públicos: el vigilante no escribe textos de avisos ni nombres.

## Instalar en el teléfono

- **iPhone (Safari):** abrir el enlace → botón Compartir → *Añadir a pantalla de inicio*.
- **Android (Chrome):** abrir el enlace → menú ⋮ → *Instalar app*.
