import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { isIP } from 'node:net';

/** Decisión de Juan (16/12): 5 fallidos en 15 minutos bloquean 15 minutos. */
export const MAX_FALLIDOS = 5;
export const VENTANA_MS = 15 * 60_000;
export const BLOQUEO_MS = 15 * 60_000;
/** Tope de claves en memoria: un ataque con emails al azar no la agota. */
export const MAX_CLAVES = 10_000;

export class DemasiadosIntentosException extends HttpException {
  constructor(readonly reintentarEn: number) {
    const minutos = Math.max(1, Math.ceil(reintentarEn / 60));
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: `Demasiados intentos fallidos. Probá de nuevo en ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}.`,
        reintentarEn,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/** Responde el 429 del login con su header Retry-After. */
@Catch(DemasiadosIntentosException)
export class DemasiadosIntentosFilter implements ExceptionFilter {
  catch(e: DemasiadosIntentosException, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(e.getStatus())
      .setHeader('Retry-After', String(e.reintentarEn))
      .json(e.getResponse());
  }
}

/**
 * IP del cliente según el proxy de Railway, o null si no se sabe. Se usa
 * X-Real-IP y no req.ip con `trust proxy`: Railway no garantiza cuántos saltos
 * hay, y con un número equivocado req.ip sería la IP de un proxy. Sin el header
 * (local) no se usa la del socket: podría ser compartida.
 */
export function ipCliente(req: Pick<Request, 'headers'>): string | null {
  const valor = req.headers['x-real-ip'];
  const ip = typeof valor === 'string' ? valor.trim() : '';
  return isIP(ip) ? ip : null;
}

interface Estado {
  /** Momentos de los fallidos dentro de la ventana. */
  fallidos: number[];
  bloqueadoHasta: number | null;
}

/**
 * Intentos fallidos de login por email + IP. En memoria: se pierde si el
 * backend reinicia y no se comparte entre réplicas (hoy corre una sola).
 */
@Injectable()
export class LimiteLoginService {
  private readonly estados = new Map<string, Estado>();

  clave(email: string, ip: string | null): string {
    return `${email.trim().toLowerCase()}|${ip ?? ''}`;
  }

  /** Lanza el 429 si la clave está bloqueada. */
  exigirLibre(clave: string): void {
    const hasta = this.estados.get(clave)?.bloqueadoHasta;
    if (!hasta) return;
    const faltan = hasta - Date.now();
    if (faltan <= 0) {
      this.estados.delete(clave);
      return;
    }
    throw new DemasiadosIntentosException(Math.ceil(faltan / 1000));
  }

  /** Suma un fallido. Devuelve true si con este se activó el bloqueo. */
  registrarFallido(clave: string): boolean {
    const ahora = Date.now();
    const fallidos = [
      ...(this.estados.get(clave)?.fallidos ?? []).filter(
        (t) => ahora - t < VENTANA_MS,
      ),
      ahora,
    ];
    const bloquea = fallidos.length >= MAX_FALLIDOS;
    // Se reinserta al final: el Map queda ordenado por último fallido.
    this.estados.delete(clave);
    this.estados.set(clave, {
      fallidos,
      bloqueadoHasta: bloquea ? ahora + BLOQUEO_MS : null,
    });
    this.limpiar(ahora);
    return bloquea;
  }

  /** Login correcto: la clave arranca de cero. */
  reiniciar(clave: string): void {
    this.estados.delete(clave);
  }

  get cantidad(): number {
    return this.estados.size;
  }

  /** Saca los vencidos (están al principio) y respeta el tope. */
  private limpiar(ahora: number): void {
    for (const [clave, e] of this.estados) {
      const vence =
        e.bloqueadoHasta ?? e.fallidos[e.fallidos.length - 1] + VENTANA_MS;
      if (vence > ahora && this.estados.size <= MAX_CLAVES) break;
      this.estados.delete(clave);
    }
  }
}
