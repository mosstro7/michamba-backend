# Scripts de la Tanda J (demo del 21/12)

No forman parte del build (`tsconfig.build.json` excluye `scripts/`). Los tests: `npm run test:scripts`.

Archivos que quedan **fuera del repo**:

- `C:\Users\Nieves\Documents\michamba-backups\`: dumps (`michamba-prod-AAAAMMDD-HHMM.dump`) y copia de Cloudinary.
- `..\demo-assets\`: avatares y documentos (los genera `generar-assets.py`) y fotos de pedidos (`pedidos\`, ver `LEEME.txt`).
- `..\demo-juegos\<juego>.json`: ids y emails de lo cargado (sin contraseñas).
- `.env.demo.local` (ignorado por git): `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` y una `DEMO_PASS_<JUEGO>` por juego, que genera la carga.

## Limpieza

```powershell
npm run limpieza-j                                   # dry run del modo total (ROLLBACK)
npm run limpieza-j -- --aplicar --esperados <n>      # n = usuarios que mostró el dry run
npm run limpieza-j -- --modo filtrado --patron "%@prueba.test" --purgar-auditoria --notif-admin
npm run limpieza-j -- --modo filtrado --juego-archivo ..\demo-juegos\ensayo-1.json
npm run limpieza-j -- --modo filtrado --patron "%@prueba.test" --purgar-auditoria-de-borrados   # purga del 20/12: conserva @demo.test y su auditoría
npm run limpieza-j -- --modo auditoria
npm run limpieza-j -- --modo huerfanos               # auditoría y avisos de usuarios que ya no existen
```

El modo `filtrado` también borra los avisos que los borrados generaron a otros (propuesta nueva, solicitud, plan): el autor se deduce del registro de auditoría creado justo antes. Por eso conviene correrlo **antes** de purgar la auditoría. En `huerfanos`, `--esperados` es registros + notificaciones.

`--aplicar` exige un dump de menos de 2 horas en `--backups` (por defecto la carpeta de arriba).

## Carga y verificación

```powershell
python scripts/demo/generar-assets.py
node scripts/demo/cargar-juego.mjs --escenografia --dry-run
node scripts/demo/cargar-juego.mjs --escenografia
node scripts/demo/verificar-juego.mjs --escenografia
node scripts/demo/cargar-juego.mjs --juego ensayo-1 --dry-run
node scripts/demo/cargar-juego.mjs --juego ensayo-1
node scripts/demo/verificar-juego.mjs --juego ensayo-1
```

Juegos: `demo` (`@demo.test`), `ensayo-1`, `ensayo-2`, `video` (`@prueba.test`), `reserva` (`@demo.test`, solo si hace falta). El contenido (personajes, pedidos, mensajes, puntajes) está en `scripts/demo/datos.mjs`.
