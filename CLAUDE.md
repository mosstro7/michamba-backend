# Mi Chamba — Contexto del Proyecto

## Qué es esto

Mi Chamba es un marketplace de servicios que conecta clientes con especialistas (plomeros, electricistas, tutores, etc.) en Buenos Aires, Argentina. Es el proyecto final de "Diseño y Planificación de Sistemas" (Seminario Final).

**Roles:** Cliente, Especialista, Administrador  
**Modelo de negocio:** Freemium

---

## Stack tecnológico

| Capa | Tecnología | Deploy |
|------|-----------|--------|
| Backend | NestJS + TypeScript | Railway |
| Base de datos | PostgreSQL + Prisma ORM | Railway (US East) |
| Frontend | React + Vite + Tailwind + Zustand (PWA) | Vercel |
| Real-time | Socket.IO (pendiente) | — |
| Auth | JWT (access 15min + refresh 7d) + bcrypt | — |
| Storage | Cloudinary / S3 (pendiente) | — |

---

## Repositorios

- **Backend:** `github.com/mosstro7/michamba-backend`
- **Frontend:** `github.com/mosstro7/michambaWebApp`
- **Docs:** `titowanobacoa.github.io/michamba-docs`

> ⚠️ El repo `michambaMobileApp` es un prototipo viejo. No usarlo.

---

## Estructura del backend

```
src/
  auth/
  admin/
  orders/
  proposals/
  categories/
  chat/
  notifications/
  reports/
  users/
  prisma/
```

**Swagger** disponible en `/api/docs`  
**Backend en producción:** `michamba-backend-production.up.railway.app`  
**Frontend en producción:** `michamba-web-app.vercel.app`  
**Admin seed:** `admin@michamba.com` / `Admin1234!`

---

## Schema de base de datos (14 modelos Prisma)

```
Usuario, PerfilEspecialista, Categoria, EspecialistaCategoria,
Pedido, Propuesta, PropuestaVersion, Chat, Mensaje, Resena,
Notificacion, Reclamo, Reporte, Calificacion
```

`EstadoPedido`: ABIERTO, EN_PROGRESO, FINALIZADO, CANCELADO.  
`EstadoPropuesta`: PENDIENTE, ACEPTADA, RECHAZADA, RETIRADA.  
`Calificacion` (tabla `calificaciones`, migración `20260622120301_add_calificacion`): una por pedido (`pedidoId` único), con `clienteId`, `especialistaId`, `puntuacion`, `comentario`.

---

## Reglas de negocio clave

- Al aceptar una propuesta: propuesta → ACEPTADA, pedido → EN_PROGRESO, otras propuestas → RECHAZADA (transacción atómica)
- Una propuesta PENDIENTE puede pasar a RECHAZADA (la rechaza el CLIENTE dueño del pedido) o RETIRADA (la retira el ESPECIALISTA autor), vía `PATCH /proposals/:id` con `{ estado: ... }`. No incrementa version ni crea PropuestaVersion.
- Solo CLIENTE puede crear pedidos
- La cuenta admin se crea por seed, no por registro público
- Solo una reseña por pedido por usuario
- Cualquier participante de un chat puede reportarlo (`POST /reports`); se crea una `Notificacion` para todos los usuarios ADMIN
- Finalizar pedido (`PATCH /orders/:id/finalizar`, solo CLIENTE dueño, pedido EN_PROGRESO): en una transacción pasa el pedido a FINALIZADO y crea la `Calificacion` del especialista de la propuesta ACEPTADA (`{ puntuacion, comentario }`)
- Cancelar pedido (`PATCH /orders/:id/cancel`, pedido EN_PROGRESO, con `motivo`):
  - CLIENTE dueño → pedido CANCELADO, notifica al especialista asignado
  - ESPECIALISTA asignado → pedido vuelve a ABIERTO y su propuesta pasa a RETIRADA (transacción), notifica al cliente
  - Ambas notificaciones son tipo `PEDIDO_CANCELADO` e incluyen el motivo
- Al aceptar una propuesta se notifica a los especialistas rechazados; en chats cerrados no se pueden enviar mensajes
- Admin no puede borrar usuarios con rol ADMIN ni su propia cuenta (`DELETE /admin/usuarios/:id` → 403)

---

## Estado actual del MVP (todo deployado y funcional)

### ✅ Backend completado
- AuthModule (register, login, refresh, guards):
  - El login devuelve access + refresh. Duraciones desde `JWT_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` (defaults `15m` / `7d`)
  - `POST /auth/refresh` (público) recibe `{ refreshToken }` y devuelve `{ accessToken, refreshToken }` nuevos. Verifica con `JWT_REFRESH_SECRET` y reconstruye el payload `{ sub, email, rol }` desde la base, así un cambio de rol se refleja. Devuelve 401 si el token es inválido o vencido, o si el usuario no existe o está inactivo
  - **Decisión: refresh stateless**, no se persiste nada en la base. La revocación real se logra desactivando el usuario (`activo = false`), porque tanto `JwtStrategy.validate` como `/auth/refresh` chequean `activo` en cada uso
- AdminModule (panel, gestión de usuarios, con protección contra borrar ADMIN y auto-borrado)
- OrdersModule (CRUD, filtros por categoría y barrio, `GET /orders/mine`, `PATCH /orders/:id/finalizar` con calificación, `PATCH /orders/:id/cancel`). `GET /orders/:id` expone `especialistaId` en cada propuesta (desde `bd78953`)
- UsersModule:
  - `GET /usuarios/me` → perfil propio completo, incluye `telefono`
  - `PATCH /usuarios/me` → edita `telefono`, `barrio`, `descripcion`, `especialidad`, `experiencia`
  - `GET /especialistas/:id/perfil` → perfil público con campos de perfil y calificaciones (cada una con `cliente` como objeto)
- CategoriesModule (público)
- ProposalsModule (crear, aceptar con lógica atómica, `GET /proposals/mine`, propuestas por pedido extendidas para ESPECIALISTA, `PATCH /proposals/:id` para editar o cambiar estado a RECHAZADA/RETIRADA)
- ChatModule: chat en tiempo real con Socket.IO, soporta múltiples chats por pedido (uno por especialista), `POST /chats`, `GET /chats`, `GET /chats/order/:orderId`, `GET /chats/:id`, `GET /chats/:id/messages`
- ReportsModule: `POST /reports` (cualquier usuario autenticado participante de un chat), `GET /reports` (solo ADMIN, con datos de chat/pedido/usuario y campos explícitos `reportante`/`reportado`), `PATCH /reports/:id/revisado` (solo ADMIN, togglea `revisado`); notifica a todos los ADMIN al crear un reporte
- CORS configurado:
  - HTTP (`main.ts`): Vercel + `localhost:5173` + `localhost:3000`
  - WebSocket (`chat.gateway.ts`): Vercel + `localhost:5173` (falta `localhost:3000`)
- Prisma seed: admin + 8 categorías

### ✅ Frontend completado
- Register, Login, Dashboard por rol
- NewOrder (multi-step con categorías reales)
- OrderDetail (propuestas + aceptar)
- Panel Admin
- Feed especialista con filtro de ubicación y scroll de categorías
- PWA configurada (manifest, theme_color #0F766E, standalone)
- Navbar persistente por rol, avatares con iniciales hash-coloreadas

> Nota: el bug de `POST /chats` (frontend mandaba un `especialistaId` incorrecto) se da por resuelto del lado backend: desde `bd78953`, `GET /orders/:id` expone `especialistaId` plano en cada propuesta, que es el `Usuario.id` que valida `chat.service.ts` → `createChat`.

### 🔄 Pendiente
1. Perfil completo de especialista (especialidades, foto, adjuntos verificación)
2. Refresh token automático en frontend (el backend ya expone `POST /auth/refresh`)
3. Notificaciones en tiempo real (hoy solo se persisten en `Notificacion`)
4. Migración de Vercel a Cloudflare Pages

---

## Variables de entorno

**Backend (.env):**
```env
DATABASE_URL=postgresql://...@yamabiko.proxy.rlwy.net:5432/railway
JWT_SECRET=...
JWT_REFRESH_SECRET=...
PORT=3001
```

**Frontend (.env):**
```env
VITE_API_URL=https://michamba-backend-production.up.railway.app
```

---

## Comandos útiles

```bash
# Desarrollo
npm run start:dev          # backend
npm run dev                # frontend (puerto 3000)

# Prisma
npx prisma migrate dev --name nombre
npx prisma db push
npx prisma studio
npx prisma db seed
```

---

## Convenciones

- TypeScript estricto
- DTOs con `class-validator` y `class-transformer`
- `PrismaService` disponible globalmente desde `src/prisma/prisma.service`
- Endpoints protegidos: `@UseGuards(JwtAuthGuard)` + `@Roles(...)` con `RolesGuard`
- No modificar schema de Prisma sin crear la migración correspondiente
- Nunca hardcodear secrets

---

## Comando especial: "dar estado del proyecto"

Cuando el usuario escriba exactamente **"dar estado del proyecto"**:

1. Analizá el estado actual revisando los archivos clave del proyecto
2. Generá UNA SOLA LÍNEA de texto plano (sin markdown, sin saltos de línea) con:
   - Qué está implementado y funcionando
   - Qué se trabajó en esta sesión
   - Qué queda pendiente como próximo paso
3. Guardá esa línea en `C:\Users\Nieves\Desktop\DaVinci\MiChamba\estado.txt` (sobreescribir si existe)
4. Confirmá al usuario que el estado fue guardado

**Formato:**
`[módulos completados]. Última sesión: [qué se hizo hoy]. Pendiente: [próximo paso concreto].`

**Ejemplo:**
`Auth, pedidos, propuestas, categorias, panel admin, feed especialistas deployados. Última sesión: implementado chat Socket.IO backend + frontend básico. Pendiente: notificaciones en tiempo real y perfil completo de especialista.`
