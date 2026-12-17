import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import {
  BLOQUEO_MS,
  LimiteLoginService,
  MAX_FALLIDOS,
} from './limite-login';
import { JwtPayload } from './strategies/jwt.strategy';
import {
  ActorAuditoria,
  registrarSinFallar,
  registroAuditoria,
} from '../auditoria/auditoria';

/** Decisión 11 de Juan (Tanda P): texto exacto; el mail es ficticio. */
export const MENSAJE_CUENTA_DESACTIVADA =
  'Tu cuenta está desactivada. Si creés que es un error, escribinos a admin@michamba.com.';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly limite: LimiteLoginService,
  ) {}

  async register(dto: RegisterDto) {
    const exists = await this.prisma.usuario.findUnique({
      where: { email: dto.email },
    });
    if (exists) throw new ConflictException('El email ya está registrado');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.usuario.create({
        data: {
          nombre: dto.nombre,
          apellido: dto.apellido,
          email: dto.email,
          passwordHash,
          rol: dto.rol,
        },
        select: { id: true, nombre: true, email: true, rol: true },
      });
      // Sin nombre ni email (Ley 25.326): solo el rol.
      await registroAuditoria(tx, {
        actor: { id: user.id, rol: user.rol },
        accion: 'USUARIO_REGISTRADO',
        entidad: 'USUARIO',
        entidadId: user.id,
        metadata: { rol: user.rol },
      });
      return user;
    });
  }

  async login(dto: LoginDto, ip: string | null = null) {
    // Límite de fallidos por email + IP: bloqueado no se mira ni la contraseña.
    const clave = this.limite.clave(dto.email, ip);
    this.limite.exigirLibre(clave);

    const user = await this.prisma.usuario.findUnique({
      where: { email: dto.email },
    });
    // Email inexistente: no se registra (no hay a quién atribuirlo y guardar
    // el email tipeado sería guardar un dato personal de un no usuario).
    if (!user) {
      this.limite.exigirLibre(clave);
      this.limite.registrarFallido(clave);
      throw new UnauthorizedException('Credenciales inválidas');
    }

    // Tanda P: primero la contraseña, después activo. Con contraseña mala el
    // 401 es el mismo con la cuenta activa o desactivada (no revela nada a
    // quien no sabe la contraseña, y las dos pasan por bcrypt: mismo tiempo).
    // Desde la Tanda P, causa INACTIVO implica que la contraseña era correcta
    // (los registros anteriores con INACTIVO pueden tener cualquiera).
    const actor = { id: user.id, rol: user.rol };
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    // Otra vez después de bcrypt: de una ráfaga en paralelo, los que terminan
    // con la clave ya bloqueada no se enteran de si la contraseña era correcta.
    this.limite.exigirLibre(clave);
    if (!valid) {
      const bloqueado = this.limite.registrarFallido(clave);
      await this.registrarLoginFallido(actor, 'PASSWORD');
      if (bloqueado) await this.registrarLoginBloqueado(actor);
      throw new UnauthorizedException('Credenciales inválidas');
    }

    // Solo quien sabe la contraseña se entera de que está desactivada.
    if (!user.activo) {
      await this.registrarLoginFallido(actor, 'INACTIVO');
      throw new ForbiddenException({
        statusCode: 403,
        code: 'CUENTA_DESACTIVADA',
        message: MENSAJE_CUENTA_DESACTIVADA,
      });
    }

    this.limite.reiniciar(clave);

    // Best-effort (decisión 2): si el registro falla, el login sigue.
    await registrarSinFallar(this.prisma, {
      actor,
      accion: 'LOGIN',
      entidad: 'USUARIO',
      entidadId: user.id,
    });

    return {
      ...this.signTokens(user),
      user: {
        id: user.id,
        nombre: user.nombre,
        apellido: user.apellido,
        email: user.email,
        rol: user.rol,
        verificado: user.verificado,
      },
    };
  }

  // Refresh stateless: no se persiste nada. La revocación se logra
  // desactivando el usuario (se chequea activo acá y en JwtStrategy).
  async refresh(refreshToken: string) {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Refresh token inválido o vencido');
    }

    const user = await this.prisma.usuario.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, rol: true, activo: true },
    });
    if (!user || !user.activo) {
      throw new UnauthorizedException('Refresh token inválido o vencido');
    }

    return this.signTokens(user);
  }

  /** El actor es la cuenta atacada: para el admin es la señal útil. */
  private registrarLoginFallido(
    actor: ActorAuditoria,
    motivo: 'PASSWORD' | 'INACTIVO',
  ) {
    return registrarSinFallar(this.prisma, {
      actor,
      accion: 'LOGIN_FALLIDO',
      entidad: 'USUARIO',
      entidadId: actor.id,
      metadata: { causa: motivo },
    });
  }

  /**
   * Una vez por bloqueo. Sin email ni IP: el registro es append-only y no
   * guarda datos personales (CLAVES_PROHIBIDAS); la cuenta es el actor.
   */
  private registrarLoginBloqueado(actor: ActorAuditoria) {
    return registrarSinFallar(this.prisma, {
      actor,
      accion: 'LOGIN_BLOQUEADO',
      entidad: 'USUARIO',
      entidadId: actor.id,
      metadata: { intentos: MAX_FALLIDOS, minutos: BLOQUEO_MS / 60_000 },
    });
  }

  private signTokens(user: { id: string; email: string; rol: Rol }) {
    const payload: JwtPayload = { sub: user.id, email: user.email, rol: user.rol };

    const accessToken = this.jwt.sign(payload, {
      secret: this.config.getOrThrow('JWT_SECRET'),
      expiresIn: this.config.get('JWT_EXPIRES_IN', '15m'),
    });
    const refreshToken = this.jwt.sign(payload, {
      secret: this.config.getOrThrow('JWT_REFRESH_SECRET'),
      expiresIn: this.config.get('JWT_REFRESH_EXPIRES_IN', '7d'),
    });

    return { accessToken, refreshToken };
  }
}
