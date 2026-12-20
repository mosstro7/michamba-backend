/**
 * Recorre TODAS las acciones auditadas contra un Prisma falso y comprueba, para
 * el conjunto completo:
 *  1. que cada acción de ACCIONES_AUDITORIA se registra al menos una vez;
 *  2. que cada registro va dentro de la transacción de la acción (interactiva
 *     o $transaction([...])), salvo las cuatro que no tienen otra escritura;
 *  3. que ninguna metadata trae claves prohibidas (texto libre, datos sensibles).
 */
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  EstadoPedido,
  EstadoPropuesta,
  EstadoSolicitud,
  EstadoVerificacion,
  Plan,
  Rol,
  TipoAdjunto,
  TipoSolicitud,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { v2 as cloudinarySdk } from 'cloudinary';
import { RealtimeService } from '../realtime/realtime.service';
import { AdminService } from '../admin/admin.service';
import { AdminPedidosService } from '../admin/admin-pedidos.service';
import { AdminCalificacionesService } from '../admin/admin-calificaciones.service';
import { FotosService } from '../fotos/fotos.service';
import { AuthService } from '../auth/auth.service';
import { LimiteLoginService } from '../auth/limite-login';
import { CalificacionesService } from '../calificaciones/calificaciones.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProposalsService } from '../proposals/proposals.service';
import { ReportsService } from '../reports/reports.service';
import { SolicitudesService } from '../solicitudes/solicitudes.service';
import { UsersService } from '../users/users.service';
import { VerificacionesService } from '../verificaciones/verificaciones.service';
import { asentarSiVencio } from '../planes/plan-efectivo';
import { PremiumService } from '../planes/premium.service';
import { ACCIONES_AUDITORIA, CLAVES_PROHIBIDAS } from './acciones';
import { clavesProhibidasEn } from './auditoria';

// Las fotos arman su URL con el SDK (sin credenciales).
cloudinarySdk.config({ cloud_name: 'demo', secure: true });

jest.mock('../proposals/cupo', () => ({
  ...jest.requireActual('../proposals/cupo'),
  calcularCupo: jest.fn().mockResolvedValue({
    plan: 'PREMIUM',
    usadas: 0,
    limite: null,
    proximaLiberacion: null,
  }),
}));

interface Registro {
  data: {
    accion: string;
    actorId: string | null;
    actorRol: Rol | null;
    metadata: unknown;
  };
  enTx: boolean;
  enArray: boolean;
}

const registros: Registro[] = [];

/**
 * Prisma falso: `modelo.metodo` devuelve lo que diga `config` (valor o función
 * de los args). registroAuditoria.create anota si se llamó dentro de una
 * transacción interactiva; en modo array, $transaction marca los que recibe.
 */
function prismaFalso(config: Record<string, unknown>) {
  let enTx = false;
  const fns = new Map<string, jest.Mock>();
  const modelo = (nombre: string) =>
    new Proxy(
      {},
      {
        get: (_t, metodo: string) => {
          const clave = `${nombre}.${metodo}`;
          if (!fns.has(clave)) {
            fns.set(
              clave,
              jest.fn((args: { data: Registro['data'] }) => {
                if (clave === 'registroAuditoria.create') {
                  const r: Registro = { data: args.data, enTx, enArray: false };
                  registros.push(r);
                  // Lazy como un PrismaPromise: el token lleva el registro.
                  return Object.assign(Promise.resolve({ id: 'reg' }), {
                    __registro: r,
                  });
                }
                const v = config[clave];
                return Promise.resolve(
                  typeof v === 'function'
                    ? (v as (a: unknown) => unknown)(args)
                    : v,
                );
              }),
            );
          }
          return fns.get(clave);
        },
      },
    );
  const db: Record<string, unknown> = {
    // bloquearPedidoAbierto (Tanda P): el pedido está ABIERTO.
    $queryRaw: () => Promise.resolve([{ id: 'ped1' }]),
    $transaction: async (arg: unknown) => {
      if (typeof arg === 'function') {
        enTx = true;
        try {
          return await (arg as (tx: unknown) => Promise<unknown>)(proxy);
        } finally {
          enTx = false;
        }
      }
      for (const op of arg as { __registro?: Registro }[]) {
        if (op.__registro) op.__registro.enArray = true;
      }
      return Promise.all(arg as unknown[]);
    },
  };
  const proxy = new Proxy(db, {
    get: (t, p: string) => (p in t ? t[p] : modelo(p)),
  });
  return proxy as unknown as PrismaService;
}

const notifications = {
  notify: jest.fn(),
} as unknown as NotificationsService;
const cloudinary = {
  uploadBuffer: jest.fn().mockResolvedValue({
    public_id: 'michamba/verificaciones/esp1/x',
    resource_type: 'image',
    format: 'pdf',
    bytes: 9,
  }),
  destroy: jest.fn().mockResolvedValue(undefined),
  urlFirmada: jest
    .fn()
    .mockReturnValue({ url: 'https://firmada', expiraEn: 'x' }),
} as unknown as CloudinaryService;

const PEDIDO_EN_PROGRESO = {
  id: 'ped1',
  titulo: 'Mesa',
  clienteId: 'cli1',
  estado: EstadoPedido.EN_PROGRESO,
};
const PROPUESTA = {
  id: 'prop1',
  pedidoId: 'ped1',
  especialistaId: 'esp1',
  descripcion: 'Hola',
  precioOferta: 1000,
  estado: EstadoPropuesta.PENDIENTE,
  version: 1,
  desenlace: null,
  pedido: {
    clienteId: 'cli1',
    titulo: 'Mesa',
    estado: EstadoPedido.ABIERTO,
  },
  especialista: { activo: true },
};
const SOLICITUD_VISTA = {
  id: 'sol1',
  tipo: TipoSolicitud.CAMBIO_RUBRO_PEDIDO,
  solicitanteId: 'cli1',
  pedidoId: 'ped1',
  categoriasActuales: ['c1'],
  categoriasPropuestas: ['c2'],
  estado: EstadoSolicitud.PENDIENTE,
  pedido: { id: 'ped1', titulo: 'Mesa' },
};
const PASSWORD = 'Correcta1!';
const realtimeFalso = {
  disconnectUser: jest.fn(),
} as unknown as RealtimeService;

const auth = (config: Record<string, unknown>) =>
  new AuthService(
    prismaFalso(config),
    { sign: () => 'token' } as unknown as JwtService,
    {
      getOrThrow: () => 'secreto',
      get: (_k: string, d: string) => d,
    } as unknown as ConfigService,
    new LimiteLoginService(),
  );

// Cada escenario dispara una acción (o dos, en finalizar).
const escenarios: [string, () => Promise<unknown>][] = [
  [
    'registro de cuenta',
    () =>
      auth({
        'usuario.findUnique': null,
        'usuario.create': {
          id: 'u9',
          nombre: 'Ana',
          email: 'a@prueba.test',
          rol: Rol.CLIENTE,
        },
      }).register({
        nombre: 'Ana',
        email: 'a@prueba.test',
        password: PASSWORD,
        rol: Rol.CLIENTE,
      } as never),
  ],
  [
    'login ok, fallido y bloqueado',
    async () => {
      const usuario = {
        id: 'cli1',
        rol: Rol.CLIENTE,
        activo: true,
        email: 'a@prueba.test',
        passwordHash: await bcrypt.hash(PASSWORD, 4),
      };
      const s = auth({ 'usuario.findUnique': usuario });
      await s.login({ email: usuario.email, password: PASSWORD });
      for (let i = 0; i < 5; i++)
        await s
          .login({ email: usuario.email, password: 'mala' })
          .catch(() => undefined);
    },
  ],
  [
    'primera carga de oficios',
    () => {
      const s = new UsersService(
        prismaFalso({
          'categoria.findMany': [{ id: 'c1' }],
          'especialistaCategoria.findMany': [],
          'perfilEspecialista.upsert': { id: 'perf1' },
        }),
        cloudinary,
      );
      jest.spyOn(s, 'getMe').mockResolvedValue({} as never);
      return s.updateMe('esp1', Rol.ESPECIALISTA, { categoriaIds: ['c1'] });
    },
  ],
  [
    'crear pedido',
    () =>
      new OrdersService(
        prismaFalso({
          'categoria.findUnique': { id: 'c1' },
          'pedido.create': { id: 'ped1', categoriaId: 'c1', barrio: 'Palermo' },
        }),
        notifications,
      ).create(
        {
          categoriaId: 'c1',
          titulo: 'Mesa',
          descripcion: 'x',
          barrio: 'Palermo',
        },
        'cli1',
      ),
  ],
  [
    'editar pedido',
    () =>
      new OrdersService(
        prismaFalso({
          'pedido.findUnique': {
            clienteId: 'cli1',
            estado: EstadoPedido.ABIERTO,
          },
          'propuesta.count': 0,
          'pedido.findUniqueOrThrow': {
            titulo: 'Mesa',
            descripcion: 'x',
            barrio: 'Palermo',
            costoAproximado: null,
          },
          'pedido.update': { id: 'ped1', costoAproximado: 5000 },
        }),
        notifications,
      ).editar('ped1', 'cli1', {
        titulo: 'Mesa nueva de roble',
        costoAproximado: 5000,
      }),
  ],
  [
    'admin manda un aviso',
    () =>
      new AdminService(
        prismaFalso({
          'usuario.findUnique': { rol: Rol.CLIENTE, activo: true },
          'notificacion.create': { id: 'not1' },
        }),
        {
          ...realtimeFalso,
          emitToUser: jest.fn(),
        } as unknown as RealtimeService,
      ).enviarAviso('adm1', 'cli1', 'Aviso privado del admin'),
  ],
  [
    'admin da de baja un pedido',
    () =>
      new AdminPedidosService(
        prismaFalso({
          'pedido.findUnique': {
            ...PEDIDO_EN_PROGRESO,
            estado: EstadoPedido.ABIERTO,
          },
          'pedido.updateMany': { count: 1 },
          'propuesta.updateManyAndReturn': [
            { id: 'prop1', especialistaId: 'esp1' },
          ],
          'solicitudCambio.updateManyAndReturn': [],
        }),
        notifications,
      ).darDeBaja('adm1', 'ped1', 'Baja por moderación'),
  ],
  [
    'cliente cancela',
    () =>
      new OrdersService(
        prismaFalso({
          'pedido.findUnique': PEDIDO_EN_PROGRESO,
          'pedido.updateMany': { count: 1 },
          'propuesta.updateManyAndReturn': [
            { id: 'prop1', especialistaId: 'esp1' },
          ],
        }),
        notifications,
      ).cancel('ped1', 'cli1', Rol.CLIENTE, 'un motivo'),
  ],
  [
    'especialista se retira',
    () =>
      new OrdersService(
        prismaFalso({
          'pedido.findUnique': PEDIDO_EN_PROGRESO,
          'propuesta.findFirst': { id: 'prop1' },
          'pedido.updateMany': { count: 1 },
          'propuesta.updateMany': { count: 1 },
          'propuesta.updateManyAndReturn': [
            { id: 'prop2', especialistaId: 'esp2' },
          ],
          'chat.findMany': [],
        }),
        notifications,
      ).cancel('ped1', 'esp1', Rol.ESPECIALISTA, 'un motivo'),
  ],
  [
    'cliente desiste de la aceptada (Tanda N)',
    () =>
      new OrdersService(
        prismaFalso({
          'pedido.findUnique': PEDIDO_EN_PROGRESO,
          'pedido.updateMany': { count: 1 },
          'propuesta.updateManyAndReturn': [
            { id: 'prop1', especialistaId: 'esp1' },
          ],
          'chat.findMany': [],
        }),
        notifications,
      ).reabrir('ped1', 'cli1', 'un motivo'),
  ],
  [
    'finalizar con reseña',
    () =>
      new OrdersService(
        prismaFalso({
          'pedido.findUnique': PEDIDO_EN_PROGRESO,
          'propuesta.findFirst': { id: 'prop1', especialistaId: 'esp1' },
          'pedido.updateMany': { count: 1 },
          'propuesta.updateMany': { count: 1 },
          'calificacion.create': { id: 'cal1' },
        }),
        notifications,
      ).finalizar('ped1', 'cli1', { puntuacion: 5, comentario: 'Muy bien' }),
  ],
  [
    'enviar propuesta',
    () =>
      new ProposalsService(
        prismaFalso({
          'pedido.findUnique': {
            ...PEDIDO_EN_PROGRESO,
            estado: EstadoPedido.ABIERTO,
            categoriaId: 'c1',
            categoria: { id: 'c1', nombre: 'Carpintería' },
            cliente: { activo: true },
          },
          'propuesta.findFirst': null,
          'especialistaCategoria.findMany': [{ categoriaId: 'c1' }],
          'propuesta.create': PROPUESTA,
          'propuesta.count': 0,
        }),
        notifications,
      ).create({ orderId: 'ped1', precio: 1000, mensaje: 'Hola' }, 'esp1'),
  ],
  [
    'editar propuesta',
    () =>
      new ProposalsService(
        prismaFalso({
          'propuesta.findUnique': PROPUESTA,
          'propuesta.updateMany': { count: 1 },
        }),
        notifications,
      ).update('prop1', 'esp1', Rol.ESPECIALISTA, {
        precio: 1500,
        mensaje: 'Otro texto',
      }),
  ],
  [
    'retirar propuesta',
    () =>
      new ProposalsService(
        prismaFalso({
          'propuesta.findUnique': PROPUESTA,
          'propuesta.updateMany': { count: 1 },
        }),
        notifications,
      ).update('prop1', 'esp1', Rol.ESPECIALISTA, {
        estado: EstadoPropuesta.RETIRADA,
      }),
  ],
  [
    'rechazar propuesta',
    () =>
      new ProposalsService(
        prismaFalso({
          'propuesta.findUnique': PROPUESTA,
          'propuesta.updateMany': { count: 1 },
        }),
        notifications,
      ).update('prop1', 'cli1', Rol.CLIENTE, {
        estado: EstadoPropuesta.RECHAZADA,
      }),
  ],
  [
    'reactivar propuesta',
    () =>
      new ProposalsService(
        prismaFalso({
          'propuesta.updateManyAndReturn': [{ pedidoId: 'ped1' }],
          'propuesta.findUnique': PROPUESTA,
        }),
        notifications,
      ).reactivar('prop1', 'esp1'),
  ],
  [
    'aceptar propuesta',
    () =>
      new ProposalsService(
        prismaFalso({
          'propuesta.findUnique': PROPUESTA,
          'pedido.updateMany': { count: 1 },
          'propuesta.updateMany': { count: 1 },
          'propuesta.updateManyAndReturn': [
            { id: 'prop2', especialistaId: 'esp2' },
          ],
          'solicitudCambio.updateManyAndReturn': [{ id: 'sol1' }],
        }),
        notifications,
      ).accept('prop1', 'cli1'),
  ],
  [
    'reseña del especialista al cliente',
    () =>
      new CalificacionesService(
        prismaFalso({
          'propuesta.findUnique': { ...PROPUESTA, desenlace: 'FINALIZADO' },
          'calificacion.findFirst': null,
          'calificacion.create': {
            id: 'cal2',
            pedidoId: 'ped1',
            propuestaId: 'prop1',
            clienteId: 'cli1',
            especialistaId: 'esp1',
            puntuacion: 4,
          },
        }),
        notifications,
      ).crear('esp1', Rol.ESPECIALISTA, {
        propuestaId: 'prop1',
        puntuacion: 4,
        comentario: 'Privado',
      }),
  ],
  [
    'crear solicitud de rubro',
    () =>
      new SolicitudesService(
        prismaFalso({
          'pedido.findUnique': {
            id: 'ped1',
            clienteId: 'cli1',
            estado: EstadoPedido.ABIERTO,
            categoriaId: 'c1',
          },
          'categoria.findUnique': { id: 'c2' },
          'solicitudCambio.findFirst': null,
          'solicitudCambio.create': SOLICITUD_VISTA,
          'categoria.findMany': [],
          'usuario.findUnique': { nombre: 'Ana', apellido: 'Paz' },
          'usuario.findMany': [],
        }),
        notifications,
      ).crear('cli1', Rol.CLIENTE, {
        tipo: TipoSolicitud.CAMBIO_RUBRO_PEDIDO,
        pedidoId: 'ped1',
        categoriaId: 'c2',
        motivo: 'Me equivoqué',
      }),
  ],
  [
    'cancelar solicitud',
    () =>
      new SolicitudesService(
        prismaFalso({
          'solicitudCambio.updateManyAndReturn': [
            { tipo: TipoSolicitud.CAMBIO_RUBRO_PEDIDO, pedidoId: 'ped1' },
          ],
          'solicitudCambio.findUnique': SOLICITUD_VISTA,
          'categoria.findMany': [],
        }),
        notifications,
      ).cancelar('cli1', 'sol1'),
  ],
  [
    'aprobar solicitud',
    () =>
      new SolicitudesService(
        prismaFalso({
          'solicitudCambio.findUnique': SOLICITUD_VISTA,
          'solicitudCambio.updateMany': { count: 1 },
          'pedido.updateMany': { count: 1 },
          'solicitudCambio.findUniqueOrThrow': SOLICITUD_VISTA,
          'categoria.findMany': [],
        }),
        notifications,
      ).aprobar('adm1', 'sol1'),
  ],
  [
    'rechazar solicitud',
    () =>
      new SolicitudesService(
        prismaFalso({
          'solicitudCambio.updateManyAndReturn': [
            {
              tipo: TipoSolicitud.CAMBIO_RUBRO_PEDIDO,
              pedidoId: 'ped1',
              solicitanteId: 'cli1',
            },
          ],
          'solicitudCambio.findUniqueOrThrow': SOLICITUD_VISTA,
          'categoria.findMany': [],
        }),
        notifications,
      ).rechazar('adm1', 'sol1', 'No corresponde'),
  ],
  [
    'subir documento',
    () => {
      const pdf = Buffer.from('%PDF-1.7\n');
      return new VerificacionesService(
        prismaFalso({
          'adjuntoVerificacion.count': 0,
          'adjuntoVerificacion.create': {
            id: 'a1',
            tipo: TipoAdjunto.DNI,
            formato: 'pdf',
            bytes: 9,
          },
        }),
        cloudinary,
        notifications,
      ).subir(
        'esp1',
        {
          buffer: pdf,
          mimetype: 'application/pdf',
          size: pdf.length,
          originalname: 'dni-ana.pdf',
        },
        TipoAdjunto.DNI,
      );
    },
  ],
  [
    'borrar documento',
    () =>
      new VerificacionesService(
        prismaFalso({
          'adjuntoVerificacion.findFirst': {
            id: 'a1',
            publicId: 'secreto/x',
            estado: EstadoVerificacion.PENDIENTE,
            tipo: TipoAdjunto.DNI,
          },
        }),
        cloudinary,
        notifications,
      ).borrarPropio('esp1', 'a1'),
  ],
  [
    'revisar documento',
    () =>
      new VerificacionesService(
        prismaFalso({
          'adjuntoVerificacion.findUnique': { id: 'a1' },
          'adjuntoVerificacion.findUniqueOrThrow': {
            estado: EstadoVerificacion.PENDIENTE,
            usuario: { perfil: null },
          },
          'adjuntoVerificacion.update': {
            id: 'a1',
            tipo: TipoAdjunto.DNI,
            usuarioId: 'esp1',
            usuario: { nombre: 'Beto', apellido: 'Gil' },
          },
          'adjuntoVerificacion.count': 1,
        }),
        cloudinary,
        notifications,
      ).revisar('adm1', 'a1', {
        estado: EstadoVerificacion.RECHAZADO,
        motivo: 'Ilegible',
      }),
  ],
  [
    'admin abre un documento',
    () =>
      new VerificacionesService(
        prismaFalso({
          'adjuntoVerificacion.findUnique': {
            publicId: 'secreto/x',
            formato: 'pdf',
            usuarioId: 'esp1',
            tipo: TipoAdjunto.DNI,
          },
        }),
        cloudinary,
        notifications,
      ).urlAdmin('adm1', 'a1'),
  ],
  [
    'crear reporte',
    () =>
      new ReportsService(
        prismaFalso({
          'chat.findUnique': {
            id: 'chat1',
            clienteId: 'cli1',
            especialistaId: 'esp1',
            pedido: { id: 'ped1', titulo: 'Mesa' },
            cliente: { nombre: 'Ana', apellido: 'Paz', email: 'a@prueba.test' },
            especialista: {
              nombre: 'Beto',
              apellido: 'Gil',
              email: 'b@prueba.test',
            },
          },
          'reporte.create': { id: 'rep1', creadoEn: new Date() },
          'usuario.findMany': [],
        }),
        notifications,
      ).create({ chatId: 'chat1', motivo: 'Me insultó' }, 'cli1'),
  ],
  [
    'revisar reporte',
    () =>
      new ReportsService(
        prismaFalso({
          'reporte.findUnique': { revisado: false, chat: { pedidoId: 'ped1' } },
          'reporte.updateMany': { count: 1 },
        }),
        notifications,
      ).toggleRevisado('rep1', 'adm1'),
  ],
  [
    'cambiar plan',
    () =>
      new AdminService(
        prismaFalso({
          'usuario.findUnique': { rol: Rol.ESPECIALISTA },
          'perfilEspecialista.findUnique': null,
          'perfilEspecialista.updateManyAndReturn': [],
          'perfilEspecialista.upsert': {
            usuarioId: 'esp1',
            plan: Plan.PREMIUM,
          },
          'solicitudCambio.updateManyAndReturn': [{ id: 'sol2' }],
        }),
        realtimeFalso,
      ).updatePlan('adm1', 'esp1', Plan.PREMIUM),
  ],
  [
    'aprobar solicitud de plan (Tanda Q)',
    () => {
      const vista = {
        ...SOLICITUD_VISTA,
        tipo: TipoSolicitud.CAMBIO_PLAN,
        solicitanteId: 'esp1',
        pedidoId: null,
        pedido: null,
        categoriasActuales: [],
        categoriasPropuestas: [],
        planPropuesto: Plan.PREMIUM,
      };
      return new SolicitudesService(
        prismaFalso({
          'solicitudCambio.findUnique': vista,
          'solicitudCambio.updateMany': { count: 1 },
          'perfilEspecialista.findUnique': null,
          'perfilEspecialista.updateManyAndReturn': [],
          'perfilEspecialista.upsert': {
            usuarioId: 'esp1',
            plan: Plan.PREMIUM,
          },
          'solicitudCambio.findUniqueOrThrow': vista,
          'categoria.findMany': [],
        }),
        notifications,
      ).aprobar('adm1', 'sol3');
    },
  ],
  [
    'subir, borrar y quitar fotos de un pedido (Tanda Q)',
    async () => {
      const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
      const subida = {
        public_id: 'michamba/pedidos/ped1/foto-secreta',
        version: 1,
        format: 'jpg',
        bytes: 4,
        width: 10,
        height: 10,
      };
      const s = new FotosService(
        prismaFalso({
          'pedido.findUnique': { clienteId: 'cli1', estado: 'ABIERTO' },
          'propuesta.count': 0,
          'foto.count': 0,
          'foto.create': {
            id: 'foto1',
            publicId: subida.public_id,
            version: 1,
            formato: 'jpg',
            bytes: 4,
            ancho: 10,
            alto: 10,
            createdAt: new Date(),
          },
          'foto.findFirst': {
            id: 'foto1',
            publicId: subida.public_id,
            formato: 'jpg',
            bytes: 4,
          },
          'foto.delete': {},
          'foto.findUnique': {
            id: 'foto2',
            estado: 'VISIBLE',
            publicId: subida.public_id,
            formato: 'jpg',
            pedidoId: 'ped1',
            pedido: { titulo: 'Mesa', clienteId: 'cli1' },
          },
          'foto.updateMany': { count: 1 },
        }),
        {
          uploadBuffer: jest.fn().mockResolvedValue(subida),
          destroy: jest.fn().mockResolvedValue(true),
        } as unknown as CloudinaryService,
        notifications,
      );
      await s.subir('ped1', 'cli1', {
        buffer: jpg,
        mimetype: 'image/jpeg',
        size: jpg.length,
        originalname: 'casa.jpg',
      });
      await s.borrar('ped1', 'foto1', 'cli1');
      await s.quitar('adm1', 'foto2', 'Foto con datos personales');
    },
  ],
  [
    'ocultar y mostrar una reseña (Tanda Q)',
    async () => {
      const s = new AdminCalificacionesService(
        prismaFalso({
          'calificacion.updateManyAndReturn': [
            {
              pedidoId: 'ped1',
              propuestaId: 'prop1',
              direccion: 'CLIENTE_A_ESPECIALISTA',
              clienteId: 'cli1',
              especialistaId: 'esp1',
            },
          ],
          'calificacion.findUniqueOrThrow': {
            id: 'cal1',
            ocultaEn: null,
            pedido: { id: 'ped1', titulo: 'Mesa' },
          },
        }),
        notifications,
      );
      await s.ocultar('adm1', 'cal1', 'Reseña con insultos');
      await s.mostrar('adm1', 'cal1');
    },
  ],
  [
    'vence un Premium cancelado (Tanda K)',
    () =>
      asentarSiVencio(
        prismaFalso({
          'perfilEspecialista.findUnique': {
            plan: Plan.PREMIUM,
            premiumDesde: new Date('2026-11-13T12:00:00Z'),
            premiumCanceladoEn: new Date('2026-11-20T12:00:00Z'),
            premiumHasta: new Date('2026-12-13T12:00:00Z'),
          },
          'perfilEspecialista.updateManyAndReturn': [
            { premiumHasta: new Date('2026-12-13T12:00:00Z') },
          ],
        }),
        'esp1',
      ),
  ],
  [
    'cancelar y reanudar Premium (Tanda K)',
    async () => {
      const desde = new Date(Date.now() - 10 * 86400000);
      const hasta = new Date(Date.now() + 20 * 86400000);
      const activo = {
        plan: Plan.PREMIUM,
        premiumDesde: desde,
        premiumCanceladoEn: null,
        premiumHasta: null,
      };
      const cancelado = {
        ...activo,
        premiumCanceladoEn: new Date(),
        premiumHasta: hasta,
      };
      const otros = {
        'usuario.findUnique': { nombre: 'Beto', apellido: 'Gil' },
        'usuario.findMany': [],
      };
      await new PremiumService(
        prismaFalso({
          ...otros,
          'perfilEspecialista.findUnique': activo,
          'perfilEspecialista.updateManyAndReturn': [cancelado],
        }),
        notifications,
      ).cancelar('esp1');
      await new PremiumService(
        prismaFalso({
          ...otros,
          'perfilEspecialista.findUnique': cancelado,
          'perfilEspecialista.updateManyAndReturn': [activo],
        }),
        notifications,
      ).reanudar('esp1');
    },
  ],
  [
    'desactivar y reactivar',
    async () => {
      const s = new AdminService(
        prismaFalso({
          'usuario.findUnique': {
            rol: Rol.ESPECIALISTA,
            email: 'b@prueba.test',
          },
          'usuario.updateMany': { count: 1 },
        }),
        realtimeFalso,
      );
      await s.setActivo('adm1', 'esp1', false);
      await s.setActivo('adm1', 'esp1', true);
    },
  ],
];

// Sin otra escritura con la cual compartir transacción: el login es
// best-effort (decisión 2) y DOCUMENTO_VISTO es un INSERT suelto previo a
// entregar la URL.
const FUERA_DE_TRANSACCION = new Set([
  'LOGIN',
  'LOGIN_FALLIDO',
  'LOGIN_BLOQUEADO',
  'DOCUMENTO_VISTO',
]);

// Tanda K: la única acción del sistema (actor null) es el vencimiento de Premium.
const ACCIONES_DE_SISTEMA = new Set(['PLAN_VENCIDO']);

describe('Auditoría: todas las acciones', () => {
  beforeAll(async () => {
    for (const [nombre, correr] of escenarios) {
      try {
        await correr();
      } catch (e) {
        throw new Error(
          `El escenario "${nombre}" falló: ${(e as Error).message}`,
        );
      }
    }
  });

  it('cada acción de ACCIONES_AUDITORIA queda registrada', () => {
    const registradas = new Set(registros.map((r) => r.data.accion));
    const faltan = ACCIONES_AUDITORIA.filter((a) => !registradas.has(a));
    expect(faltan).toEqual([]);
  });

  it('cada registro va en la transacción de su acción', () => {
    const sueltos = registros
      .filter((r) => !r.enTx && !r.enArray)
      .map((r) => r.data.accion)
      .filter((a) => !FUERA_DE_TRANSACCION.has(a));
    expect(sueltos).toEqual([]);
  });

  it('ninguna metadata trae claves prohibidas', () => {
    const conProhibidas = registros
      .map((r) => [r.data.accion, clavesProhibidasEn(r.data.metadata)] as const)
      .filter(([, claves]) => claves.length > 0);
    expect(conProhibidas).toEqual([]);
    // Y ninguna trae el texto libre que se escribió en los escenarios.
    const textos = JSON.stringify(registros.map((r) => r.data.metadata));
    for (const libre of [
      'un motivo',
      'Muy bien',
      'Privado',
      'Me equivoqué',
      'No corresponde',
      'Ilegible',
      'Me insultó',
      'Otro texto',
      'Mesa nueva de roble',
      'Baja por moderación',
      'Aviso privado del admin',
      'Reseña con insultos',
      'Foto con datos personales',
      'foto-secreta',
      'casa.jpg',
      'secreto/x',
      'dni-ana.pdf',
      'https://firmada',
      'a@prueba.test',
    ]) {
      expect(textos).not.toContain(libre);
    }
    expect(CLAVES_PROHIBIDAS.length).toBeGreaterThan(0);
  });

  it('todo registro tiene actor con rol, salvo las acciones de sistema', () => {
    const sinActor = registros
      .filter((r) => !r.data.actorId || !r.data.actorRol)
      .map((r) => r.data.accion);
    expect([...new Set(sinActor)]).toEqual([...ACCIONES_DE_SISTEMA]);
    // Y una acción de sistema nunca lleva actor.
    const sistemaConActor = registros.filter(
      (r) =>
        ACCIONES_DE_SISTEMA.has(r.data.accion) &&
        (r.data.actorId !== null || r.data.actorRol !== null),
    );
    expect(sistemaConActor).toEqual([]);
  });
});
