import type { ArgumentsHost } from '@nestjs/common';
import {
  BLOQUEO_MS,
  DemasiadosIntentosException,
  DemasiadosIntentosFilter,
  LimiteLoginService,
  MAX_CLAVES,
  VENTANA_MS,
  ipCliente,
} from './limite-login';

const IP = '200.1.2.3';

describe('LimiteLoginService', () => {
  let limite: LimiteLoginService;
  const fallar = (clave: string, veces: number) =>
    Array.from({ length: veces }, () => limite.registrarFallido(clave));

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z') });
    limite = new LimiteLoginService();
  });
  afterEach(() => jest.useRealTimers());

  it('4 fallidos no bloquean; el 5º sí', () => {
    const k = limite.clave('ana@prueba.test', IP);
    expect(fallar(k, 4)).toEqual([false, false, false, false]);
    expect(() => limite.exigirLibre(k)).not.toThrow();
    expect(limite.registrarFallido(k)).toBe(true);
    expect(() => limite.exigirLibre(k)).toThrow(DemasiadosIntentosException);
  });

  it('el bloqueo vence a los 15 minutos y arranca de cero', () => {
    const k = limite.clave('ana@prueba.test', IP);
    fallar(k, 5);
    jest.advanceTimersByTime(BLOQUEO_MS - 1);
    expect(() => limite.exigirLibre(k)).toThrow('1 minuto.');
    jest.advanceTimersByTime(1);
    expect(() => limite.exigirLibre(k)).not.toThrow();
    expect(fallar(k, 4)).not.toContain(true);
  });

  it('solo cuentan los fallidos de los últimos 15 minutos', () => {
    const k = limite.clave('ana@prueba.test', IP);
    fallar(k, 4);
    jest.advanceTimersByTime(VENTANA_MS);
    expect(limite.registrarFallido(k)).toBe(false);
  });

  it('reiniciar borra el contador', () => {
    const k = limite.clave('ana@prueba.test', IP);
    fallar(k, 4);
    limite.reiniciar(k);
    expect(limite.registrarFallido(k)).toBe(false);
  });

  it('otro email desde la misma IP, o el mismo desde otra, no se bloquean', () => {
    fallar(limite.clave('ana@prueba.test', IP), 5);
    for (const k of [
      limite.clave('beto@prueba.test', IP),
      limite.clave('ana@prueba.test', '200.9.9.9'),
    ])
      expect(() => limite.exigirLibre(k)).not.toThrow();
  });

  it('el email con mayúsculas o espacios es la misma clave', () => {
    expect(limite.clave('  Ana@Prueba.Test ', IP)).toBe(
      limite.clave('ana@prueba.test', IP),
    );
  });

  it('saca los vencidos y no pasa del tope de claves', () => {
    for (let i = 0; i < MAX_CLAVES + 50; i++)
      limite.registrarFallido(`x${i}@prueba.test|`);
    expect(limite.cantidad).toBe(MAX_CLAVES);
    jest.advanceTimersByTime(VENTANA_MS);
    limite.registrarFallido('otro@prueba.test|');
    expect(limite.cantidad).toBe(1);
  });
});

describe('respuesta 429', () => {
  it.each([
    [900, '15 minutos'],
    [61, '2 minutos'],
    [60, '1 minuto'],
    [1, '1 minuto'],
  ])('%i segundos → %s, con Retry-After', (segundos, texto) => {
    const res = {
      status: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    new DemasiadosIntentosFilter().catch(
      new DemasiadosIntentosException(segundos),
      {
        switchToHttp: () => ({ getResponse: () => res }),
      } as unknown as ArgumentsHost,
    );
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', String(segundos));
    expect(res.json).toHaveBeenCalledWith({
      statusCode: 429,
      message: `Demasiados intentos fallidos. Probá de nuevo en ${texto}.`,
      reintentarEn: segundos,
    });
  });
});

describe('ipCliente', () => {
  it('toma X-Real-IP; sin header o con algo que no es una IP, null', () => {
    expect(ipCliente({ headers: { 'x-real-ip': ' 200.1.2.3 ' } })).toBe(IP);
    expect(ipCliente({ headers: { 'x-real-ip': '2800:810::1' } })).toBe(
      '2800:810::1',
    );
    expect(ipCliente({ headers: {} })).toBeNull();
    expect(ipCliente({ headers: { 'x-real-ip': 'cualquiera' } })).toBeNull();
    expect(
      ipCliente({ headers: { 'x-forwarded-for': '200.1.2.3' } }),
    ).toBeNull();
  });
});
